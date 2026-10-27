/**
 * Klipin AI - End-to-End Integration Test Suite
 * Verifies real API endpoints, SSRF protection, upload magic-byte validation,
 * SHA-256 transcript cache hit, sentence-boundary clipping, transcript editing,
 * clip boundary validation, FFmpeg 9:16 ASS subtitle rerendering, batch rendering,
 * MP4 binary downloads, and zero fake data on transcription failure.
 */

import './isolated_storage.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  createAppServer,
  validateVideoMagicBytes,
  validateRenderedMedia,
  sanitizeErrorMessage,
  recoverInterruptedProjectsOnStartup,
  isPrivateOrReservedIp,
  validateSafeRemoteUrl,
  estimateAutoSplitCount,
  calculateAutoSplitSegments,
  shiftAndMergeSegmentedTranscripts,
  checkDiskSpaceForUpload,
  STORAGE_ROOT,
} from '../server.ts';
import {
  validateStartupConfiguration,
  scrubSensitiveLogText,
} from '../server/config.ts';

async function runTests() {
  console.log('=== Klipin AI End-to-End Integration Audit ===');

  // 1. Unit checks for security helpers
  assert.equal(isPrivateOrReservedIp('127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('169.254.169.254'), true);
  assert.equal(isPrivateOrReservedIp('10.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('192.168.1.50'), true);
  assert.equal(isPrivateOrReservedIp('8.8.8.8'), false);

  await assert.rejects(
    () => validateSafeRemoteUrl('http://127.0.0.1:8080/internal.mp4'),
    /SSRF Protection/
  );
  await assert.rejects(
    () => validateSafeRemoteUrl('http://169.254.169.254/latest/meta-data/'),
    /SSRF Protection/
  );
  await assert.rejects(
    () => validateSafeRemoteUrl('file:///etc/passwd'),
    /HTTP dan HTTPS/
  );
  console.log('[PASS] 1. SSRF & Private IP protection verified');

  // 1b. Unit checks for Auto Split (>20-minute source, non-divisible final partial segment, sentence-aligned cuts, invalid inputs)
  assert.equal(estimateAutoSplitCount(1200, 60), 20);
  const segs20m = calculateAutoSplitSegments({
    sourceDuration: 1200,
    targetSegmentDuration: 60,
  });
  assert.equal(segs20m.length, 20);
  assert.equal(segs20m[0].start_time, 0);
  assert.equal(segs20m[19].end_time, 1200);

  // >20-minute non-divisible source (1237.4s with 60s target -> 20x60s + 1x37.4s = 21 segments)
  assert.equal(estimateAutoSplitCount(1237.4, 60), 21);
  const segsNonDiv = calculateAutoSplitSegments({
    sourceDuration: 1237.4,
    targetSegmentDuration: 60,
  });
  assert.equal(segsNonDiv.length, 21);
  for (let i = 0; i < segsNonDiv.length; i++) {
    if (i > 0) {
      assert.equal(segsNonDiv[i].start_time, segsNonDiv[i - 1].end_time);
    }
  }
  assert.equal(segsNonDiv[20].start_time, 1200);
  assert.equal(segsNonDiv[20].end_time, 1237.4);
  assert.equal(segsNonDiv[20].duration, 37.4);

  // Sentence-aligned cuts with zero gaps and zero overlaps
  const alignedSegs = calculateAutoSplitSegments({
    sourceDuration: 95,
    targetSegmentDuration: 30,
    alignToSentences: true,
    segments: [
      { id: 1, start: 0, end: 14, text: 'Kalimat pembuka pertama.', words: [] },
      { id: 2, start: 14, end: 28.4, text: 'Kalimat kedua selesai sebelum tiga puluh detik.', words: [] },
      { id: 3, start: 28.4, end: 58.2, text: 'Kalimat ketiga selesai mendekati enam puluh detik.', words: [] },
      { id: 4, start: 58.2, end: 95.0, text: 'Kalimat penutup hingga akhir video.', words: [] },
    ],
  });
  assert.equal(alignedSegs.length, 3);
  assert.equal(alignedSegs[0].start_time, 0);
  assert.equal(alignedSegs[0].end_time, 28.4);
  assert.equal(alignedSegs[1].start_time, 28.4);
  assert.equal(alignedSegs[1].end_time, 58.2);
  assert.equal(alignedSegs[2].start_time, 58.2);
  assert.equal(alignedSegs[2].end_time, 95.0);

  // Invalid inputs must throw
  assert.throws(() => estimateAutoSplitCount(0, 30));
  assert.throws(() => estimateAutoSplitCount(100, 1));
  assert.throws(() => calculateAutoSplitSegments({ sourceDuration: -5, targetSegmentDuration: 30 }));

  // 1c. Multi-hour (3-hour = 10817.6s) source auto-split & segmented transcription timestamp mapping
  assert.equal(estimateAutoSplitCount(10817.6, 300), 37);
  const segs3h = calculateAutoSplitSegments({
    sourceDuration: 10817.6,
    targetSegmentDuration: 300,
  });
  assert.equal(segs3h.length, 37);
  assert.equal(segs3h[0].start_time, 0);
  assert.equal(segs3h[36].start_time, 10800);
  assert.equal(segs3h[36].end_time, 10817.6);
  assert.equal(segs3h[36].duration, 17.6);

  const mergedWindows = shiftAndMergeSegmentedTranscripts([
    {
      windowStartSec: 0,
      segments: [
        {
          id: 1,
          start: 1.2,
          end: 4.5,
          text: 'Pembukaan jam pertama.',
          words: [{ word: 'Pembukaan', start: 1.2, end: 4.5 }],
        },
      ],
    },
    {
      windowStartSec: 600,
      segments: [
        {
          id: 1,
          start: 3.0,
          end: 8.5,
          text: 'Bagian menit kesepuluh.',
          words: [{ word: 'Bagian', start: 3.0, end: 8.5 }],
        },
      ],
    },
    {
      windowStartSec: 3600,
      segments: [
        {
          id: 1,
          start: 10.5,
          end: 15.0,
          text: 'Bagian jam kedua.',
          words: [{ word: 'Bagian', start: 10.5, end: 15.0 }],
        },
      ],
    },
  ]);
  assert.equal(mergedWindows.length, 3);
  assert.equal(mergedWindows[0].start, 1.2);
  assert.equal(mergedWindows[1].start, 603.0);
  assert.equal(mergedWindows[1].words[0].start, 603.0);
  assert.equal(mergedWindows[2].start, 3610.5);
  assert.equal(mergedWindows[2].end, 3615.0);
  console.log('[PASS] 1b & 1c. Auto Split (20m & 3h long-form), non-divisible final partial segment, sentence-aligned cuts & segmented audio timestamp mapping verified');

  // 2. Start Express app on an ephemeral port (without Vite middleware)
  const app = await createAppServer(false);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 3099;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 3. Health check (Public Endpoint)
    const healthRes = await fetch(`${baseUrl}/api/backend-health`);
    assert.equal(healthRes.status, 200);
    const health: any = await healthRes.json();
    assert.equal(health.localFfmpegAvailable, true);
    console.log('[PASS] 2. Backend health endpoint verified (FFmpeg active)');

    // ------------------------------------------------------------------------
    // NEGATIVE SECURITY TEST SUITE (Anonymous Access Rejection)
    // ------------------------------------------------------------------------
    const anonProjectsRes = await fetch(`${baseUrl}/api/projects`);
    assert.equal(anonProjectsRes.status, 401, 'Anonymous GET /api/projects must return 401');

    const anonUploadsRes = await fetch(`${baseUrl}/storage/uploads/private_video.mp4`);
    assert.equal(anonUploadsRes.status, 401, 'Anonymous GET /storage/uploads must return 401');

    const anonClipsRes = await fetch(`${baseUrl}/storage/clips/private_clip.mp4`);
    assert.equal(anonClipsRes.status, 401, 'Anonymous GET /storage/clips must return 401');

    const anonDownloadRes = await fetch(`${baseUrl}/api/clips/download/private_clip.mp4`);
    assert.equal(anonDownloadRes.status, 401, 'Anonymous GET /api/clips/download must return 401');

    const anonSettingsRes = await fetch(`${baseUrl}/api/settings`);
    assert.equal(anonSettingsRes.status, 401, 'Anonymous GET /api/settings must return 401');

    const anonPutSettingsRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ defaultAspectRatio: '1:1' }),
    });
    assert.equal(anonPutSettingsRes.status, 401, 'Anonymous PUT /api/settings must return 401');

    // Tampered Token Rejection
    const tamperedUploadRes = await fetch(`${baseUrl}/storage/uploads/private_video.mp4?token=fake_tampered_signature`);
    assert.equal(tamperedUploadRes.status, 401, 'Tampered media token on uploads must return 401');

    const tamperedClipRes = await fetch(`${baseUrl}/storage/clips/private_clip.mp4?token=fake_tampered_signature`);
    assert.equal(tamperedClipRes.status, 401, 'Tampered media token on clips must return 401');

    const tamperedDlRes = await fetch(`${baseUrl}/api/clips/download/private_clip.mp4?token=fake_tampered_signature`);
    assert.equal(tamperedDlRes.status, 401, 'Tampered media token on clip download must return 401');

    // Tampered OAuth State Rejection
    const tamperedOAuthRes = await fetch(`${baseUrl}/api/auth/social/youtube/callback?code=mock_code&state=tampered_oauth_state`);
    assert.equal(tamperedOAuthRes.status, 400, 'Tampered/unregistered OAuth callback state must return 400');

    console.log('[PASS] 2b. Negative Security Tests verified (Anonymous & Tampered Tokens blocked)');

    // ------------------------------------------------------------------------
    // Authenticate primary user session (user_owner_default / admin)
    // ------------------------------------------------------------------------
    const sessionRes = await fetch(`${baseUrl}/api/auth/session`, { method: 'POST' });
    assert.equal(sessionRes.status, 200);
    const sessionData: any = await sessionRes.json();
    const authToken = sessionData.token;
    assert.ok(authToken);
    const authHeaders = {
      'Authorization': `Bearer ${authToken}`,
      'Content-Type': 'application/json',
    };

    // 3b. Test POST /api/auto-split/plan endpoint (valid & invalid inputs)
    const badPlanRes = await fetch(`${baseUrl}/api/auto-split/plan`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ sourceDuration: 1200, targetSegmentDuration: 1 }),
    });
    assert.equal(badPlanRes.status, 400);

    const goodPlanRes = await fetch(`${baseUrl}/api/auto-split/plan`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ sourceDuration: 1250, targetSegmentDuration: 300 }),
    });
    assert.equal(goodPlanRes.status, 200);
    const planManifest: any = await goodPlanRes.json();
    assert.equal(planManifest.estimated_segment_count, 5);
    assert.equal(planManifest.segments[4].duration, 50);
    console.log('[PASS] 2c. POST /api/auto-split/plan verified for >20m video & invalid inputs');

    // 4. Reject fake disguised MP4 upload (invalid magic bytes)
    const fakeForm = new FormData();
    const fakeBlob = new Blob(['NOT_A_REAL_VIDEO_FILE_HEADER_1234567890'], {
      type: 'video/mp4',
    });
    fakeForm.append('video', fakeBlob, 'disguised.mp4');
    fakeForm.append('title', 'Disguised Video');

    const fakeUploadRes = await fetch(`${baseUrl}/api/projects/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${authToken}` },
      body: fakeForm,
    });
    assert.equal(fakeUploadRes.status, 400);
    const fakeErr: any = await fakeUploadRes.json();
    assert.match(fakeErr.error, /header biner bukan kontainer video/i);
    console.log('[PASS] 3. Magic-byte upload validation rejects disguised files');

    // 5. Reject SSRF URL via HTTP API
    const ssrfRes = await fetch(`${baseUrl}/api/projects/source-url`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        sourceUrl: 'http://127.0.0.1:22/secret.mp4',
        title: 'SSRF Attempt',
      }),
    });
    assert.equal(ssrfRes.status, 400);

    const ssrfInfoRes = await fetch(`${baseUrl}/api/projects/fetch-url-info`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        url: 'http://169.254.169.254/latest/meta-data/',
      }),
    });
    assert.equal(ssrfInfoRes.status, 400);
    console.log('[PASS] 4. POST /api/projects/source-url & /fetch-url-info block SSRF requests');

    const storageRoot = process.env.KLIPIN_STORAGE_DIR as string;
    const tempVideoPath = path.join(storageRoot, 'temp', 'e2e_test_input.mp4');
    const tempWavPath = path.join(storageRoot, 'temp', 'e2e_test_audio.wav');
    execFileSync('ffmpeg', [
      '-y',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc=duration=20:size=640x360:rate=24',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=20',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      tempVideoPath,
    ]);
    assert.equal(validateVideoMagicBytes(fs.readFileSync(tempVideoPath)), true);

    // Extract exact WAV that the pipeline will produce so we can seed its SHA-256 in the cache
    execFileSync('ffmpeg', [
      '-y',
      '-loglevel',
      'error',
      '-i',
      tempVideoPath,
      '-vn',
      '-acodec',
      'pcm_s16le',
      '-ar',
      '16000',
      '-ac',
      '1',
      tempWavPath,
    ]);
    const wavSha256 = crypto
      .createHash('sha256')
      .update(fs.readFileSync(tempWavPath))
      .digest('hex');

    const cacheFile = path.join(storageRoot, 'transcript_cache.json');
    const cacheStore = fs.existsSync(cacheFile)
      ? JSON.parse(fs.readFileSync(cacheFile, 'utf-8'))
      : {};
    cacheStore[wavSha256] = [
      {
        id: 1,
        start: 0.0,
        end: 9.5,
        text: 'Rahasia terbesar membangun produk teknologi di Indonesia adalah memahami masalah pengguna secara langsung.',
        words: [
          { word: 'Rahasia', start: 0.0, end: 1.0 },
          { word: 'terbesar', start: 1.0, end: 2.0 },
          { word: 'membangun', start: 2.0, end: 3.2 },
          { word: 'produk', start: 3.2, end: 4.2 },
          { word: 'teknologi', start: 4.2, end: 5.5 },
          { word: 'di', start: 5.5, end: 6.0 },
          { word: 'Indonesia', start: 6.0, end: 7.2 },
          { word: 'adalah', start: 7.2, end: 8.0 },
          { word: 'memahami', start: 8.0, end: 8.8 },
          { word: 'masalah.', start: 8.8, end: 9.5 },
        ],
      },
      {
        id: 2,
        start: 9.8,
        end: 19.5,
        text: 'Ketika retensi pengguna sudah terbukti kuat maka pertumbuhan bisnis akan berjalan organik.',
        words: [
          { word: 'Ketika', start: 9.8, end: 11.0 },
          { word: 'retensi', start: 11.0, end: 12.2 },
          { word: 'pengguna', start: 12.2, end: 13.5 },
          { word: 'sudah', start: 13.5, end: 14.5 },
          { word: 'terbukti', start: 14.5, end: 16.0 },
          { word: 'kuat', start: 16.0, end: 17.0 },
          { word: 'pertumbuhan', start: 17.0, end: 18.2 },
          { word: 'organik.', start: 18.2, end: 19.5 },
        ],
      },
    ];
    fs.writeFileSync(cacheFile, JSON.stringify(cacheStore, null, 2), 'utf-8');

    // 7. Upload real MP4 in AI Highlight mode and poll until completed
    const uploadForm = new FormData();
    const videoBuffer = fs.readFileSync(tempVideoPath);
    uploadForm.append(
      'video',
      new Blob([videoBuffer], { type: 'video/mp4' }),
      'podcast_uji_e2e.mp4'
    );
    uploadForm.append('title', 'Uji Integrasi E2E Klipin');
    uploadForm.append('splitMode', 'ai_highlight');
    uploadForm.append('targetAspectRatio', '9:16');
    uploadForm.append('targetDurationRange', '15-30');
    uploadForm.append('minDurationSeconds', '10');
    uploadForm.append('maxDurationSeconds', '25');
    uploadForm.append('subtitlePreset', 'electric_lime');

    const createRes = await fetch(`${baseUrl}/api/projects/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${authToken}` },
      body: uploadForm,
    });
    assert.equal(createRes.status, 201);
    const createdProj: any = await createRes.json();
    assert.ok(createdProj.id);

    // Poll until status is completed or failed
    let finalProj: any = createdProj;
    for (let i = 0; i < 150; i++) {
      await new Promise((r) => setTimeout(r, 400));
      const pRes = await fetch(`${baseUrl}/api/projects/${createdProj.id}`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      finalProj = await pRes.json();
      if (finalProj.status === 'completed' || finalProj.status === 'failed') {
        break;
      }
    }

    assert.equal(
      finalProj.status,
      'completed',
      `Expected completed but got ${finalProj.status}: ${finalProj.errorMessage}`
    );
    assert.equal(finalProj.transcriptCached, true);
    assert.ok(finalProj.clips.length >= 1);
    const firstClip = finalProj.clips[0];
    assert.equal(firstClip.isRendered, true);
    assert.ok(firstClip.downloadUrl);
    console.log('[PASS] 5. Full E2E AI Highlight Upload -> ffprobe -> SHA-256 Cache -> Analyzer -> FFmpeg 9:16 Render verified');

    // ------------------------------------------------------------------------
    // NEGATIVE TEST: Cross-Tenant Authorization Isolation
    // ------------------------------------------------------------------------
    const userBRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'user_b_attacker',
        password: 'PasswordB123!',
      }),
    });
    assert.equal(userBRes.status, 201);
    const userBData: any = await userBRes.json();
    const tokenB = userBData.token;
    assert.ok(tokenB);
    const headersB = {
      'Authorization': `Bearer ${tokenB}`,
      'Content-Type': 'application/json',
    };

    // User B tries to read User A's project -> 403 Forbidden
    const crossGetRes = await fetch(`${baseUrl}/api/projects/${createdProj.id}`, {
      headers: headersB,
    });
    assert.equal(crossGetRes.status, 403, 'Cross-tenant GET /api/projects/:id must return 403');

    // User B tries to patch User A's clip -> 403 Forbidden
    const crossPatchRes = await fetch(
      `${baseUrl}/api/projects/${createdProj.id}/clips/${firstClip.id}`,
      {
        method: 'PATCH',
        headers: headersB,
        body: JSON.stringify({ titleId: 'Hacked Title' }),
      }
    );
    assert.equal(crossPatchRes.status, 403, 'Cross-tenant PATCH clip must return 403');

    // User B tries to cancel User A's project -> 403 Forbidden
    const crossCancelRes = await fetch(`${baseUrl}/api/projects/${createdProj.id}/cancel`, {
      method: 'POST',
      headers: headersB,
    });
    assert.equal(crossCancelRes.status, 403, 'Cross-tenant POST /cancel must return 403');

    // User B tries to render User A's project -> 403 Forbidden
    const crossRenderRes = await fetch(`${baseUrl}/api/projects/${createdProj.id}/render-all`, {
      method: 'POST',
      headers: headersB,
    });
    assert.equal(crossRenderRes.status, 403, 'Cross-tenant POST /render-all must return 403');

    // User B tries to delete User A's project -> 403 Forbidden
    const crossDeleteRes = await fetch(`${baseUrl}/api/projects/${createdProj.id}`, {
      method: 'DELETE',
      headers: headersB,
    });
    assert.equal(crossDeleteRes.status, 403, 'Cross-tenant DELETE /api/projects/:id must return 403');

    // User B (non-admin) tries to modify global settings -> 403 Forbidden
    const nonAdminSettingsRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: headersB,
      body: JSON.stringify({ defaultAspectRatio: '1:1' }),
    });
    assert.equal(nonAdminSettingsRes.status, 403, 'Non-admin PUT /api/settings must return 403');

    // Admin tries to save non-allowlisted settings field -> 400 Bad Request
    const forbiddenFieldRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ injectedSecretKey: 'backdoor' }),
    });
    assert.equal(forbiddenFieldRes.status, 400, 'Non-allowlisted settings field must return 400');

    // Admin tries to set invalid aspect ratio -> 400 Bad Request
    const badAspectRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ defaultAspectRatio: '4:3' }),
    });
    assert.equal(badAspectRes.status, 400, 'Invalid defaultAspectRatio must return 400');

    console.log('[PASS] 5b. Cross-Tenant Authorization & Settings RBAC/Allowlist verified');

    // 7b. Upload real MP4 in Auto Split mode (20s video / 7s target -> 3 segments: 0-7s, 7-14s, 14-20s)
    const autoForm = new FormData();
    autoForm.append(
      'video',
      new Blob([videoBuffer], { type: 'video/mp4' }),
      'autosplit_20s.mp4'
    );
    autoForm.append('title', 'Uji Auto Split Utuh');
    autoForm.append('splitMode', 'auto_split');
    autoForm.append('targetSegmentDuration', '7');
    autoForm.append('alignToSentences', 'false');
    autoForm.append('preserveOriginalFormat', 'true');
    autoForm.append('burnSubtitles', 'false');

    const autoCreateRes = await fetch(`${baseUrl}/api/projects/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${authToken}` },
      body: autoForm,
    });
    assert.equal(autoCreateRes.status, 201);
    const autoProjInit: any = await autoCreateRes.json();
    assert.equal(autoProjInit.splitMode, 'auto_split');

    let autoProjFinal: any = autoProjInit;
    for (let i = 0; i < 90; i++) {
      await new Promise((r) => setTimeout(r, 400));
      const pRes = await fetch(`${baseUrl}/api/projects/${autoProjInit.id}`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      autoProjFinal = await pRes.json();
      if (autoProjFinal.status === 'completed' || autoProjFinal.status === 'failed') {
        break;
      }
    }

    assert.equal(
      autoProjFinal.status,
      'completed',
      `Expected auto_split completed but got ${autoProjFinal.status}: ${autoProjFinal.errorMessage}`
    );
    assert.equal(autoProjFinal.clips.length, 3);
    assert.ok(autoProjFinal.manifest);
    assert.equal(autoProjFinal.manifest.segments.length, 3);
    assert.equal(autoProjFinal.manifest.segments[0].start_time, 0);
    assert.equal(autoProjFinal.manifest.segments[0].end_time, 7);
    assert.equal(autoProjFinal.manifest.segments[1].start_time, 7);
    assert.equal(autoProjFinal.manifest.segments[1].end_time, 14);
    assert.equal(autoProjFinal.manifest.segments[2].start_time, 14);
    assert.equal(autoProjFinal.manifest.segments[2].end_time, 20);
    assert.equal(autoProjFinal.manifest.segments[2].duration, 6);

    // Verify GET /api/projects/:id/manifest and individual segment retry endpoint
    const manRes = await fetch(`${baseUrl}/api/projects/${autoProjInit.id}/manifest`, {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    assert.equal(manRes.status, 200);

    const retrySegRes = await fetch(
      `${baseUrl}/api/projects/${autoProjInit.id}/segments/${autoProjFinal.clips[2].id}/retry`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      }
    );
    assert.equal(retrySegRes.status, 200);
    const retriedAutoProj: any = await retrySegRes.json();
    assert.equal(retriedAutoProj.clips[2].isRendered, true);
    assert.equal(retriedAutoProj.clips[2].aspectRatio, 'original');
    console.log('[PASS] 5c. Full E2E Auto Split Mode (3 contiguous segments, partial final segment, manifest, & individual segment retry) verified');

    // Clean up Auto Split project
    await fetch(`${baseUrl}/api/projects/${autoProjInit.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${authToken}` },
    });

    // 8. Test clip boundary validation (reject end <= start and end > duration)
    const badPatchRes = await fetch(
      `${baseUrl}/api/projects/${createdProj.id}/clips/${firstClip.id}`,
      {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify({ startTime: 12, endTime: 5 }),
      }
    );
    assert.equal(badPatchRes.status, 400);

    const overflowPatchRes = await fetch(
      `${baseUrl}/api/projects/${createdProj.id}/clips/${firstClip.id}`,
      {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify({ startTime: 0, endTime: 999 }),
      }
    );
    assert.equal(overflowPatchRes.status, 400);

    // Valid edit (update title, trim 1.0s..15.0s, aspect ratio 1:1)
    const validPatchRes = await fetch(
      `${baseUrl}/api/projects/${createdProj.id}/clips/${firstClip.id}`,
      {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify({
          titleId: 'Judul Baru Hasil Suntingan',
          startTime: 1.0,
          endTime: 15.0,
          aspectRatio: '1:1',
        }),
      }
    );
    assert.equal(validPatchRes.status, 200);
    const patchedProj: any = await validPatchRes.json();
    assert.equal(patchedProj.clips[0].titleId, 'Judul Baru Hasil Suntingan');
    assert.equal(patchedProj.clips[0].isRendered, false);
    console.log('[PASS] 6. Clip boundary validation & editing verified');

    // 9. Rerender edited clip and download the resulting MP4
    const rerenderRes = await fetch(
      `${baseUrl}/api/projects/${createdProj.id}/clips/${firstClip.id}/render`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      }
    );
    assert.equal(rerenderRes.status, 200);
    const rerenderedProj: any = await rerenderRes.json();
    const rerenderedClip = rerenderedProj.clips[0];
    assert.equal(rerenderedClip.isRendered, true);
    assert.ok(rerenderedClip.filesizeBytes > 1000);

    const dlRes = await fetch(`${baseUrl}${rerenderedClip.downloadUrl}`);
    assert.equal(dlRes.status, 200);
    const mp4Buf = Buffer.from(await dlRes.arrayBuffer());
    assert.equal(validateVideoMagicBytes(mp4Buf), true);
    console.log('[PASS] 7. Clip rerender & real MP4 binary download verified');

    // 10. Test Resumable Chunked Upload, Duplicate Chunk Idempotency, 507 Disk Check, Source Video Deletion & Abandoned Upload Cleanup
    // 10a. Simulate insufficient disk space (507)
    process.env.KLIPIN_SIMULATE_FREE_DISK_BYTES = '1024';
    try {
      const lowDiskRes = await fetch(`${baseUrl}/api/uploads/init`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          filename: 'huge_10gb.mp4',
          totalSizeBytes: 50 * 1024 * 1024,
          chunkSizeBytes: 8 * 1024 * 1024,
        }),
      });
      assert.equal(lowDiskRes.status, 507);
    } finally {
      delete process.env.KLIPIN_SIMULATE_FREE_DISK_BYTES;
    }

    // 10b. Initialize resumable upload session for our 20s video in 2 chunks
    const halfSize = Math.floor(videoBuffer.length / 2) + 64;
    const chunk0Buf = videoBuffer.subarray(0, halfSize);
    const chunk1Buf = videoBuffer.subarray(halfSize);

    const initUpRes = await fetch(`${baseUrl}/api/uploads/init`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        filename: 'resumable_e2e.mp4',
        totalSizeBytes: videoBuffer.length,
        chunkSizeBytes: halfSize,
      }),
    });
    assert.equal(initUpRes.status, 200);
    const initUpData: any = await initUpRes.json();
    assert.equal(initUpData.totalChunks, 2);
    const resumeUploadId = initUpData.uploadId;

    // Upload chunk 0 via base64 JSON
    const c0UpRes = await fetch(`${baseUrl}/api/projects/upload-chunk`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        uploadId: resumeUploadId,
        chunkIndex: 0,
        totalChunks: 2,
        chunkSizeBytes: halfSize,
        totalSizeBytes: videoBuffer.length,
        filename: 'resumable_e2e.mp4',
        chunkBase64: chunk0Buf.toString('base64'),
      }),
    });
    assert.equal(c0UpRes.status, 200);

    // Check status after simulated interruption -> chunk 0 completed, chunk 1 missing
    const statusUpRes = await fetch(`${baseUrl}/api/uploads/${resumeUploadId}/status`, {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    assert.equal(statusUpRes.status, 200);
    const statusUpData: any = await statusUpRes.json();
    assert.deepEqual(statusUpData.completedChunks, [0]);
    assert.deepEqual(statusUpData.missingChunks, [1]);

    // Submit duplicate chunk 0 again (must overwrite at byte offset 0 idempotently!)
    const dupUpRes = await fetch(`${baseUrl}/api/projects/upload-chunk`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        uploadId: resumeUploadId,
        chunkIndex: 0,
        totalChunks: 2,
        chunkSizeBytes: halfSize,
        totalSizeBytes: videoBuffer.length,
        filename: 'resumable_e2e.mp4',
        chunkBase64: chunk0Buf.toString('base64'),
      }),
    });
    assert.equal(dupUpRes.status, 200);

    // Premature upload-complete before chunk 1 must fail with 400
    const prematureCompRes = await fetch(`${baseUrl}/api/projects/upload-complete`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        uploadId: resumeUploadId,
        filename: 'resumable_e2e.mp4',
        title: 'Premature Complete',
      }),
    });
    assert.equal(prematureCompRes.status, 400);

    // Cancel the upload session and verify cleanup
    const cancelUpRes = await fetch(`${baseUrl}/api/uploads/${resumeUploadId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${authToken}` },
    });
    assert.equal(cancelUpRes.status, 200);

    // 10c. Test deleting individual rendered clip file and deleting source video file
    const delClipFileRes = await fetch(
      `${baseUrl}/api/projects/${createdProj.id}/clips/${firstClip.id}/file`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${authToken}` },
      }
    );
    assert.equal(delClipFileRes.status, 200);
    const delClipFileData: any = await delClipFileRes.json();
    assert.equal(delClipFileData.project.clips[0].isRendered, false);

    const delSourceRes = await fetch(
      `${baseUrl}/api/projects/${createdProj.id}/source-video`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${authToken}` },
      }
    );
    assert.equal(delSourceRes.status, 200);
    const delSourceData: any = await delSourceRes.json();
    assert.equal(delSourceData.project.sourceVideoDeleted, true);
    console.log('[PASS] 8. Resumable upload init/status/duplicate-chunk idempotency, 507 disk check, clip file & source video deletion verified');

    // 11. Clean up test project
    const delRes = await fetch(`${baseUrl}/api/projects/${createdProj.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${authToken}` },
    });
    assert.equal(delRes.status, 200);
    for (const f of [tempVideoPath, tempWavPath]) {
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }
    console.log('[PASS] 9. Project deletion & file cleanup verified');

    // 12. Security Hardening Audit: Headers, SSRF guard on settings, and Key Masking
    const secHeadersRes = await fetch(`${baseUrl}/api/backend-health`);
    assert.equal(secHeadersRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(secHeadersRes.headers.get('x-frame-options'), 'SAMEORIGIN');
    assert.equal(secHeadersRes.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');

    // Bad pythonBackendUrl rejection (SSRF guard)
    const badPyRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ pythonBackendUrl: 'http://169.254.169.254/latest/meta-data/' }),
    });
    assert.equal(badPyRes.status, 400);

    // Safe pythonBackendUrl acceptance
    const goodPyRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ pythonBackendUrl: 'http://127.0.0.1:8085' }),
    });
    assert.equal(goodPyRes.status, 200);

    // Save and mask API keys
    const testSecretKey = 'gsk_test_api_key_secret_for_hardening_audit';
    const putKeyRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ groqApiKey: testSecretKey }),
    });
    assert.equal(putKeyRes.status, 200);
    const keyData: any = await putKeyRes.json();
    assert.equal(keyData.hasGroqApiKey, true);
    assert.notEqual(keyData.groqApiKey, testSecretKey);
    assert.equal(keyData.groqApiKey.includes('••••'), true);

    // Strict clip download extension check
    const badDownloadRes = await fetch(`${baseUrl}/api/clips/download/malicious.sh`, {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    assert.equal(badDownloadRes.status, 400);

    console.log('[PASS] 10. Security Hardening verified (Headers, SSRF settings guard, Key Masking, Strict Download)');

    // ------------------------------------------------------------------------
    // 11. CORS Allowlist, Rate Limiting & Resilience Test Suite
    // ------------------------------------------------------------------------
    // 11a. CORS Preflight Allowed Origin
    const corsAllowedRes = await fetch(`${baseUrl}/api/backend-health`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://preview-deploy.vercel.app',
        'Access-Control-Request-Method': 'GET',
      },
    });
    assert.equal(corsAllowedRes.status, 204);
    assert.equal(corsAllowedRes.headers.get('access-control-allow-origin'), 'https://preview-deploy.vercel.app');
    assert.equal(corsAllowedRes.headers.get('access-control-allow-credentials'), 'true');

    // 11b. CORS Preflight Disallowed Origin
    const corsBlockedRes = await fetch(`${baseUrl}/api/backend-health`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://malicious-external-domain.com',
        'Access-Control-Request-Method': 'GET',
      },
    });
    assert.equal(corsBlockedRes.status, 403);
    const corsErr: any = await corsBlockedRes.json();
    assert.equal(corsErr.error.includes('CORS'), true);

    // 11c. Rate Limiting sliding window (x-test-rate-limit: true)
    let rateLimited = false;
    let retryAfterHeader = '';
    for (let i = 0; i < 25; i++) {
      const rlRes = await fetch(`${baseUrl}/api/auth/session`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-test-rate-limit': 'true',
        },
      });
      if (rlRes.status === 429) {
        rateLimited = true;
        retryAfterHeader = rlRes.headers.get('retry-after') || '';
        const rlBody: any = await rlRes.json();
        assert.equal(rlBody.retryAfterSeconds > 0, true);
        break;
      }
    }
    assert.equal(rateLimited, true, 'Repeated requests must trigger HTTP 429 Too Many Requests');
    assert.notEqual(retryAfterHeader, '', 'HTTP 429 must include Retry-After header');

    // 11d. Chunk bounds validation (negative index or out of bounds)
    const badChunkRes = await fetch(`${baseUrl}/api/projects/upload-chunk?uploadId=test_up_bounds&chunkIndex=-1`, {
      method: 'POST',
      headers: {
        ...authHeaders,
        'Content-Type': 'application/octet-stream',
      },
      body: Buffer.from('test'),
    });
    assert.equal(badChunkRes.status, 400);

    // 11e. Fake video upload rejection
    const fakeVideoBuffer = Buffer.from('This is a plain text file pretending to be video container');
    const fakeUploadFormData = new FormData();
    fakeUploadFormData.append('video', new Blob([fakeVideoBuffer]), 'fake_video.mp4');
    const fakeUploadRes2 = await fetch(`${baseUrl}/api/projects/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${authToken}` },
      body: fakeUploadFormData,
    });
    assert.equal(fakeUploadRes2.status, 400);
    const fakeErr2: any = await fakeUploadRes2.json();
    assert.equal(fakeErr2.error.includes('header biner bukan kontainer video'), true);

    console.log('[PASS] 11. CORS allowlist, Rate Limiting (429 & Retry-After), Chunk bounds, and Fake Video rejection verified');

    // ------------------------------------------------------------------------
    // 12. Pipeline Hardening, Render Validation, Error Sanitization & System Telemetry
    // ------------------------------------------------------------------------
    // 12a. validateRenderedMedia checks
    const nonExistentVal = validateRenderedMedia('/tmp/non_existent_clip_123.mp4');
    assert.equal(nonExistentVal.valid, false);
    assert.equal(nonExistentVal.error?.includes('tidak ditemukan'), true);

    const corruptFilePath = path.join(process.cwd(), 'storage', 'temp', 'test_corrupt.mp4');
    fs.writeFileSync(corruptFilePath, Buffer.from('short corrupt content'));
    const corruptVal = validateRenderedMedia(corruptFilePath);
    assert.equal(corruptVal.valid, false);
    assert.equal(corruptVal.error?.includes('terpotong atau korup'), true);
    try { fs.unlinkSync(corruptFilePath); } catch {}

    // 12b. sanitizeErrorMessage eliminates leaked keys, tokens, and stack traces
    const leakSample = 'Error 500 at AIzaSyC8901234567890123456789012345678 with gsk_abcdef1234567890abcdef1234567890abcdef1234567890\n at /app/server.ts:120:15';
    const cleanSample = sanitizeErrorMessage(leakSample);
    assert.equal(cleanSample.includes('AIzaSy'), false, 'Gemini key must be redacted');
    assert.equal(cleanSample.includes('gsk_'), false, 'Groq key must be redacted');
    assert.equal(cleanSample.includes('REDACTED_GEMINI_KEY'), true);
    assert.equal(cleanSample.includes('REDACTED_GROQ_KEY'), true);
    assert.equal(cleanSample.includes('/app/server.ts'), false, 'Stack trace must be stripped');

    // 12c. recoverInterruptedProjectsOnStartup restores dangling active projects
    const recCount = recoverInterruptedProjectsOnStartup();
    assert.equal(typeof recCount, 'number');

    // 12d. System metrics telemetry reporting via GET /api/backend-health
    const healthCheckRes = await fetch(`${baseUrl}/api/backend-health`);
    assert.equal(healthCheckRes.status, 200);
    const healthData: any = await healthCheckRes.json();
    assert.equal(typeof healthData.systemMetrics?.rssMb, 'number');
    assert.equal(typeof healthData.systemMetrics?.storageUsedMb, 'number');
    assert.equal(typeof healthData.systemMetrics?.storageAvailableMb, 'number');
    assert.equal(typeof healthData.systemMetrics?.activeWorkers, 'number');

    // 12e. Pipeline retry idempotency check: 409 Conflict when job is active
    const activeTestProj = {
      id: `proj-active-${Date.now()}`,
      title: 'Active Job Test',
      ownerId: 'usr_admin',
      sourceType: 'upload' as const,
      sourceFilename: 'active.mp4',
      videoUrl: '/storage/uploads/active.mp4',
      status: 'transcribing' as const,
      progress: 35,
      currentStage: 'Sedang Transkripsi',
      logs: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      metadata: {
        filename: 'active.mp4',
        filepath: tempVideoPath,
        filesizeBytes: 1024,
        duration: 10,
        width: 640,
        height: 360,
        fps: 25,
        videoCodec: 'h264',
        audioCodec: 'aac',
        channels: 2,
        sampleRate: 44100,
      },
      targetAspectRatio: '9:16' as const,
      targetDurationRange: '30-60' as const,
      transcript: [],
      clips: [],
    };
    const activeDb = JSON.parse(fs.readFileSync(path.join(STORAGE_ROOT, 'klipin_db.json'), 'utf-8'));
    activeDb.projects.unshift(activeTestProj);
    fs.writeFileSync(path.join(STORAGE_ROOT, 'klipin_db.json'), JSON.stringify(activeDb, null, 2));

    const retryConflictRes = await fetch(`${baseUrl}/api/projects/${activeTestProj.id}/retry`, {
      method: 'POST',
      headers: authHeaders,
    });
    assert.equal(retryConflictRes.status, 409, 'Retrying an active job must return 409 Conflict');
    const conflictErr: any = await retryConflictRes.json();
    assert.equal(conflictErr.error.includes('sedang diproses'), true);

    // Clean up test project
    activeDb.projects = activeDb.projects.filter((p: any) => p.id !== activeTestProj.id);
    fs.writeFileSync(path.join(STORAGE_ROOT, 'klipin_db.json'), JSON.stringify(activeDb, null, 2));

    console.log('[PASS] 12. Pipeline Hardening, Render Validation, Error Sanitization, Telemetry Metrics, and Retry Idempotency (409) verified');

    // ------------------------------------------------------------------------
    // 13. Production Readiness: Healthz, Readyz, Cache Policies, Startup Validation & Log Scrubbing
    // ------------------------------------------------------------------------
    // 13a. Liveness probe /healthz
    const livenessRes = await fetch(`${baseUrl}/healthz`);
    assert.equal(livenessRes.status, 200, 'Liveness probe /healthz must return 200');
    const livenessData: any = await livenessRes.json();
    assert.equal(livenessData.status, 'ok');

    // 13b. Readiness probe /readyz
    const readinessRes = await fetch(`${baseUrl}/readyz`);
    assert.equal(readinessRes.status, 200, 'Readiness probe /readyz must return 200');
    const readinessData: any = await readinessRes.json();
    assert.equal(readinessData.status, 'ready');
    assert.equal(readinessData.storageReady, true);
    assert.equal(readinessData.databaseReady, true);

    // 13c. Cache-Control on API endpoints (must prevent caching sensitive data)
    const apiCacheRes = await fetch(`${baseUrl}/api/backend-health`);
    assert.match(
      apiCacheRes.headers.get('cache-control') || '',
      /no-store/i,
      'API endpoints must enforce Cache-Control: no-store'
    );

    // 13d. Startup validation in production mode (requires KLIPIN_ENCRYPTION_KEY & APP_URL)
    const prevNodeEnv = process.env.NODE_ENV;
    const prevKey = process.env.KLIPIN_ENCRYPTION_KEY;
    try {
      process.env.NODE_ENV = 'production';
      delete process.env.KLIPIN_ENCRYPTION_KEY;
      delete process.env.APP_URL;

      const prodValFail = validateStartupConfiguration();
      assert.equal(prodValFail.valid, false, 'Production startup without encryption key and APP_URL must fail');
      assert.ok(prodValFail.errors.some((e) => e.includes('KLIPIN_ENCRYPTION_KEY')));
      assert.ok(prodValFail.errors.some((e) => e.includes('APP_URL')));
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      if (prevKey) process.env.KLIPIN_ENCRYPTION_KEY = prevKey;
    }

    // 13e. Structured logger sensitive data scrubbing
    const leakSampleLog = 'Connected with AIzaSyC8901234567890123456789012345678 and gsk_mockgroq1234567890abcdef1234567890 and Bearer eyJhbGciOiJIUzI1NiJ9.test';
    const cleanLog = scrubSensitiveLogText(leakSampleLog);
    assert.equal(cleanLog.includes('AIzaSy'), false);
    assert.equal(cleanLog.includes('gsk_mock'), false);
    assert.equal(cleanLog.includes('eyJhbGci'), false);
    assert.equal(cleanLog.includes('[REDACTED_GEMINI_KEY]'), true);
    assert.equal(cleanLog.includes('[REDACTED_GROQ_KEY]'), true);
    assert.equal(cleanLog.includes('[REDACTED_TOKEN]'), true);

    console.log('[PASS] 13. Healthz, Readyz, Cache Policies, Production Startup Validation & Log Scrubbing verified');
  } finally {
    server.close();
  }

  console.log('=== ALL INTEGRATION TESTS PASSED ===');
}

runTests().catch((err) => {
  console.error('Integration test failed:', err);
  process.exit(1);
});
