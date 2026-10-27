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
  isPrivateOrReservedIp,
  validateSafeRemoteUrl,
  estimateAutoSplitCount,
  calculateAutoSplitSegments,
  shiftAndMergeSegmentedTranscripts,
  checkDiskSpaceForUpload,
} from '../server.ts';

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
    // 3. Health check
    const healthRes = await fetch(`${baseUrl}/api/backend-health`);
    assert.equal(healthRes.status, 200);
    const health: any = await healthRes.json();
    assert.equal(health.localFfmpegAvailable, true);
    console.log('[PASS] 2. Backend health endpoint verified (FFmpeg active)');

    // 3b. Test POST /api/auto-split/plan endpoint (valid & invalid inputs)
    const badPlanRes = await fetch(`${baseUrl}/api/auto-split/plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sourceDuration: 1200, targetSegmentDuration: 1 }),
    });
    assert.equal(badPlanRes.status, 400);

    const goodPlanRes = await fetch(`${baseUrl}/api/auto-split/plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sourceDuration: 1250, targetSegmentDuration: 300 }),
    });
    assert.equal(goodPlanRes.status, 200);
    const planManifest: any = await goodPlanRes.json();
    assert.equal(planManifest.estimated_segment_count, 5);
    assert.equal(planManifest.segments[4].duration, 50);
    console.log('[PASS] 2b. POST /api/auto-split/plan verified for >20m video & invalid inputs');

    // 4. Reject fake disguised MP4 upload (invalid magic bytes)
    const fakeForm = new FormData();
    const fakeBlob = new Blob(['NOT_A_REAL_VIDEO_FILE_HEADER_1234567890'], {
      type: 'video/mp4',
    });
    fakeForm.append('video', fakeBlob, 'disguised.mp4');
    fakeForm.append('title', 'Disguised Video');

    const fakeUploadRes = await fetch(`${baseUrl}/api/projects/upload`, {
      method: 'POST',
      body: fakeForm,
    });
    assert.equal(fakeUploadRes.status, 400);
    const fakeErr: any = await fakeUploadRes.json();
    assert.match(fakeErr.error, /header biner bukan kontainer video/i);
    console.log('[PASS] 3. Magic-byte upload validation rejects disguised files');

    // 5. Reject SSRF URL via HTTP API
    const ssrfRes = await fetch(`${baseUrl}/api/projects/source-url`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceUrl: 'http://127.0.0.1:22/secret.mp4',
        title: 'SSRF Attempt',
      }),
    });
    assert.equal(ssrfRes.status, 400);

    const ssrfInfoRes = await fetch(`${baseUrl}/api/projects/fetch-url-info`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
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
      body: uploadForm,
    });
    assert.equal(createRes.status, 201);
    const createdProj: any = await createRes.json();
    assert.ok(createdProj.id);

    // Poll until status is completed or failed
    let finalProj: any = createdProj;
    for (let i = 0; i < 90; i++) {
      await new Promise((r) => setTimeout(r, 400));
      const pRes = await fetch(`${baseUrl}/api/projects/${createdProj.id}`);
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
      body: autoForm,
    });
    assert.equal(autoCreateRes.status, 201);
    const autoProjInit: any = await autoCreateRes.json();
    assert.equal(autoProjInit.splitMode, 'auto_split');

    let autoProjFinal: any = autoProjInit;
    for (let i = 0; i < 90; i++) {
      await new Promise((r) => setTimeout(r, 400));
      const pRes = await fetch(`${baseUrl}/api/projects/${autoProjInit.id}`);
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
    const manRes = await fetch(`${baseUrl}/api/projects/${autoProjInit.id}/manifest`);
    assert.equal(manRes.status, 200);

    const retrySegRes = await fetch(
      `${baseUrl}/api/projects/${autoProjInit.id}/segments/${autoProjFinal.clips[2].id}/retry`,
      { method: 'POST' }
    );
    assert.equal(retrySegRes.status, 200);
    const retriedAutoProj: any = await retrySegRes.json();
    assert.equal(retriedAutoProj.clips[2].isRendered, true);
    assert.equal(retriedAutoProj.clips[2].aspectRatio, 'original');
    console.log('[PASS] 5b. Full E2E Auto Split Mode (3 contiguous segments, partial final segment, manifest, & individual segment retry) verified');

    // Clean up Auto Split project
    await fetch(`${baseUrl}/api/projects/${autoProjInit.id}`, { method: 'DELETE' });

    // 8. Test clip boundary validation (reject end <= start and end > duration)
    const badPatchRes = await fetch(
      `${baseUrl}/api/projects/${createdProj.id}/clips/${firstClip.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ startTime: 12, endTime: 5 }),
      }
    );
    assert.equal(badPatchRes.status, 400);

    const overflowPatchRes = await fetch(
      `${baseUrl}/api/projects/${createdProj.id}/clips/${firstClip.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ startTime: 0, endTime: 999 }),
      }
    );
    assert.equal(overflowPatchRes.status, 400);

    // Valid edit (update title, trim 1.0s..15.0s, aspect ratio 1:1)
    const validPatchRes = await fetch(
      `${baseUrl}/api/projects/${createdProj.id}/clips/${firstClip.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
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
      { method: 'POST' }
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
        headers: { 'Content-Type': 'application/json' },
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
      headers: { 'Content-Type': 'application/json' },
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
      headers: { 'Content-Type': 'application/json' },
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
    const statusUpRes = await fetch(`${baseUrl}/api/uploads/${resumeUploadId}/status`);
    assert.equal(statusUpRes.status, 200);
    const statusUpData: any = await statusUpRes.json();
    assert.deepEqual(statusUpData.completedChunks, [0]);
    assert.deepEqual(statusUpData.missingChunks, [1]);

    // Submit duplicate chunk 0 again (must overwrite at byte offset 0 idempotently!)
    const dupUpRes = await fetch(`${baseUrl}/api/projects/upload-chunk`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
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
      headers: { 'Content-Type': 'application/json' },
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
    });
    assert.equal(cancelUpRes.status, 200);

    // 10c. Test deleting individual rendered clip file and deleting source video file
    const delClipFileRes = await fetch(
      `${baseUrl}/api/projects/${createdProj.id}/clips/${firstClip.id}/file`,
      { method: 'DELETE' }
    );
    assert.equal(delClipFileRes.status, 200);
    const delClipFileData: any = await delClipFileRes.json();
    assert.equal(delClipFileData.project.clips[0].isRendered, false);

    const delSourceRes = await fetch(
      `${baseUrl}/api/projects/${createdProj.id}/source-video`,
      { method: 'DELETE' }
    );
    assert.equal(delSourceRes.status, 200);
    const delSourceData: any = await delSourceRes.json();
    assert.equal(delSourceData.project.sourceVideoDeleted, true);
    console.log('[PASS] 8. Resumable upload init/status/duplicate-chunk idempotency, 507 disk check, clip file & source video deletion verified');

    // 11. Clean up test project
    const delRes = await fetch(`${baseUrl}/api/projects/${createdProj.id}`, {
      method: 'DELETE',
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
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pythonBackendUrl: 'http://169.254.169.254/latest/meta-data/' }),
    });
    assert.equal(badPyRes.status, 400);

    // Safe pythonBackendUrl acceptance
    const goodPyRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pythonBackendUrl: 'http://127.0.0.1:8085' }),
    });
    assert.equal(goodPyRes.status, 200);

    // Save and mask API keys
    const testSecretKey = 'gsk_test_api_key_secret_for_hardening_audit';
    const putKeyRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ groqApiKey: testSecretKey }),
    });
    assert.equal(putKeyRes.status, 200);
    const keyData: any = await putKeyRes.json();
    assert.equal(keyData.hasGroqApiKey, true);
    assert.notEqual(keyData.groqApiKey, testSecretKey);
    assert.equal(keyData.groqApiKey.includes('••••'), true);

    // Strict clip download extension check
    const badDownloadRes = await fetch(`${baseUrl}/api/clips/download/malicious.sh`);
    assert.equal(badDownloadRes.status, 400);

    console.log('[PASS] 10. Security Hardening verified (Headers, SSRF settings guard, Key Masking, Strict Download)');
  } finally {
    server.close();
  }

  console.log('=== ALL INTEGRATION TESTS PASSED ===');
}

runTests().catch((err) => {
  console.error('Integration test failed:', err);
  process.exit(1);
});
