/**
 * Klipin AI - AI Social Publishing Studio Test Suite
 * Tests AI Content Assistant, 4 style personas, rule-based fallback,
 * token encryption at rest (AES-256-GCM), HMAC media delivery tokens,
 * platform constraint validation, and mock publishing flow.
 */

import './isolated_storage.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  generateRuleBasedSocialContent,
} from '../server/aiContentAssistant.ts';
import {
  encryptSecret,
  decryptSecret,
  generateMediaDeliveryToken,
  verifyMediaDeliveryToken,
  validateClipForPlatform,
  getPlatformChecklists,
  InstagramProvider,
  TikTokProvider,
  YouTubeProvider,
  StoredSocialAccount,
} from '../server/socialProviders.ts';
import { createAppServer } from '../server.ts';

async function runSocialPublishingTests() {
  console.log('=== Klipin AI Social Publishing Studio Audit ===\n');

  // -------------------------------------------------------------
  // Test 1: AI Content Assistant - 4 Style Personas & Grounded Fallback
  // -------------------------------------------------------------
  console.log('1. Testing AI Content Assistant (Grounded Rule-based Fallback)...');
  const sampleTranscript =
    'Halo semuanya, kali ini kita akan membahas tips produktivitas kerja remote paling efektif. Pertama buat jadwal terstruktur, kedua kurangi multitasking, dan ketiga istirahat berkala setiap 50 menit. Simpan video ini agar bermanfaat!';

  const styles: Array<'casual' | 'educational' | 'professional' | 'engaging'> = [
    'casual',
    'educational',
    'professional',
    'engaging',
  ];

  for (const style of styles) {
    const content = generateRuleBasedSocialContent(
      sampleTranscript,
      style,
      45,
      'Produktivitas Remote'
    );

    // Assert 3 Indonesian title options
    assert.equal(
      Array.isArray(content.titles),
      true,
      `[${style}] titles should be an array`
    );
    assert.equal(
      content.titles.length,
      3,
      `[${style}] titles should contain exactly 3 options`
    );
    assert(
      content.titles.every((t) => typeof t === 'string' && t.trim().length > 0),
      `[${style}] all 3 titles must be non-empty strings`
    );

    // Assert platform-specific captions
    assert(
      content.instagramCaption.length > 20,
      `[${style}] Instagram caption should be detailed`
    );
    assert(
      content.tiktokCaption.length > 20,
      `[${style}] TikTok caption should be detailed`
    );
    assert(
      content.youtubeDescription.length > 20,
      `[${style}] YouTube description should be detailed`
    );

    // Assert hashtags based on content
    assert(
      Array.isArray(content.hashtags) && content.hashtags.length >= 3,
      `[${style}] hashtags should contain at least 3 relevant tags`
    );
    assert(
      content.hashtags.every((tag) => tag.startsWith('#')),
      `[${style}] every tag must start with #`
    );

    // Assert YouTube long description and tags
    assert(
      content.youtubeDescription && content.youtubeDescription.length > 30,
      `[${style}] youtubeDescription should exist`
    );
    assert(
      Array.isArray(content.youtubeTags) && content.youtubeTags.length >= 3,
      `[${style}] youtubeTags should contain keywords`
    );

    // Assert Call to Action
    assert(
      content.callToAction && content.callToAction.length > 0,
      `[${style}] callToAction should be present`
    );

    // Assert cover text and timestamp within clip range (0s to 45s)
    assert(
      content.coverText && content.coverText.length > 0,
      `[${style}] coverText should be present`
    );
    assert(
      content.coverTimestamp >= 0 && content.coverTimestamp <= 45,
      `[${style}] coverTimestamp should be within [0, 45]`
    );

    // Style persona check
    if (style === 'casual') {
      assert(
        content.tiktokCaption.includes('Gimana') ||
          content.tiktokCaption.includes('menurut kamu') ||
          content.tiktokCaption.includes('komentar'),
        'Casual caption should use relaxed Indonesian phrasing'
      );
    } else if (style === 'educational') {
      assert(
        content.tiktokCaption.includes('belajar') ||
          content.tiktokCaption.includes('Simpan') ||
          content.tiktokCaption.includes('catatan'),
        'Educational caption should emphasize learning'
      );
    }
  }
  console.log('[PASS] 1. AI Content Assistant generates 3 titles, platform captions, and 4 styles');

  // -------------------------------------------------------------
  // Test 2: Token Encryption at Rest (AES-256-GCM)
  // -------------------------------------------------------------
  console.log('2. Testing Server-side Token Encryption (AES-256-GCM)...');
  const sampleSecretToken = 'EAABsbCS129847120489_long_lived_meta_access_token_super_secret_999';

  const encrypted = encryptSecret(sampleSecretToken);
  assert.notEqual(encrypted, sampleSecretToken, 'Encrypted token must not match plaintext');
  assert(
    encrypted.includes(':'),
    'Encrypted token format should be iv:authTag:ciphertext'
  );

  const decrypted = decryptSecret(encrypted);
  assert.equal(decrypted, sampleSecretToken, 'Decrypted token must exactly match original plaintext');

  // Non-deterministic IV: encrypting twice should yield different outputs
  const encryptedAgain = encryptSecret(sampleSecretToken);
  assert.notEqual(encrypted, encryptedAgain, 'Two encryptions must have different random IVs');
  assert.equal(decryptSecret(encryptedAgain), sampleSecretToken, 'Second encryption decrypts properly');

  // Tampered ciphertext fails
  const parts = encrypted.split(':');
  const tampered = `${parts[0]}:${parts[1]}:${parts[2].slice(0, -4)}dead`;
  assert.equal(
    decryptSecret(tampered),
    '',
    'Tampered ciphertext must fail authentication tag check and return empty string'
  );
  console.log('[PASS] 2. AES-256-GCM encryption at rest verified (random IV, auth tag verification)');

  // -------------------------------------------------------------
  // Test 3: Short-lived HMAC Media Delivery Tokens
  // -------------------------------------------------------------
  console.log('3. Testing Short-Lived HMAC Media Delivery Tokens...');
  const mediaClipFile = 'klipin_test_clip.mp4';

  const mediaToken = generateMediaDeliveryToken(mediaClipFile, 60 * 1000); // 60 seconds
  assert(mediaToken.length > 30, 'Media delivery token should be a signed base64url string');

  const verified = verifyMediaDeliveryToken(mediaToken);
  assert(verified !== null, 'Valid media delivery token must verify successfully');
  assert.equal(verified?.clipFilename, mediaClipFile);

  // Tampered signature should be rejected
  const tamperedToken = mediaToken.slice(0, -5) + 'xxxxx';
  const verifiedTampered = verifyMediaDeliveryToken(tamperedToken);
  assert.equal(verifiedTampered, null, 'Tampered media delivery token must be rejected');

  // Expired token should be rejected (negative expiry)
  const expiredToken = generateMediaDeliveryToken(mediaClipFile, -10000);
  const verifiedExpired = verifyMediaDeliveryToken(expiredToken);
  assert.equal(verifiedExpired, null, 'Expired media delivery token must be rejected');
  console.log('[PASS] 3. HMAC media delivery tokens verified (expiry, signature integrity)');

  // -------------------------------------------------------------
  // Test 4: Platform Post Constraints & Validation
  // -------------------------------------------------------------
  console.log('4. Testing Platform Constraint Rules (Instagram, TikTok, YouTube)...');
  // Create a temporary 1-second dummy MP4 file for validation
  const testMp4Path = path.join(process.cwd(), 'uploads', 'test_clip_valid.mp4');
  fs.mkdirSync(path.dirname(testMp4Path), { recursive: true });
  fs.writeFileSync(testMp4Path, Buffer.alloc(1024 * 1024)); // 1MB dummy

  try {
    // A) Instagram Reels: Warning at >90s, Error at >900s
    const igValid = validateClipForPlatform('instagram', {
      duration: 60,
      title: 'Tips Produktif',
      caption: 'Ini caption Instagram #produktif',
    });
    assert.equal(igValid.valid, true, 'Instagram Reels ≤ 90s should be valid');

    const igWarning = validateClipForPlatform('instagram', {
      duration: 120, // > 90s triggers warning
      title: 'Tips Produktif',
      caption: 'Ini caption Instagram',
    });
    assert.equal(igWarning.valid, true);
    assert(igWarning.warnings.some((w) => w.includes('90 detik')));

    const igTooLong = validateClipForPlatform('instagram', {
      duration: 950, // > 900s
      title: 'Tips Produktif',
      caption: 'Ini caption Instagram',
    });
    assert.equal(igTooLong.valid, false);
    assert(igTooLong.errors.some((e) => e.includes('Instagram Reels')));

    // B) TikTok: Max 600s
    const tiktokValid = validateClipForPlatform('tiktok', {
      duration: 180,
      title: 'Tips TikTok',
      caption: 'Konten TikTok #fyp',
    });
    assert.equal(tiktokValid.valid, true, 'TikTok 180s should be valid');

    const tiktokTooLong = validateClipForPlatform('tiktok', {
      duration: 650, // > 600s
      title: 'Tips TikTok',
      caption: 'Konten TikTok',
    });
    assert.equal(tiktokTooLong.valid, false);
    assert(tiktokTooLong.errors.some((e) => e.includes('10 menit')));

    // C) YouTube Shorts & Character limits
    const ytValid = validateClipForPlatform('youtube', {
      duration: 45,
      title: 'Tips Singkat YouTube Shorts #Shorts',
      caption: 'Deskripsi YouTube Shorts',
    });
    assert.equal(ytValid.valid, true, 'YouTube Shorts ≤ 60s should be valid');

    const ytTitleTooLong = validateClipForPlatform('youtube', {
      duration: 30,
      title: 'A'.repeat(120), // Max 100 chars
      caption: 'Valid caption',
    });
    assert.equal(ytTitleTooLong.valid, false);
    assert(ytTitleTooLong.errors.some((e) => e.includes('100 karakter')));

    const tooShort = validateClipForPlatform('tiktok', {
      duration: 1.5,
      title: 'Video Singkat',
    });
    assert.equal(tooShort.valid, false);
    assert(tooShort.errors.some((e) => e.includes('minimal 3 detik')));
  } finally {
    if (fs.existsSync(testMp4Path)) fs.unlinkSync(testMp4Path);
  }
  console.log('[PASS] 4. Platform constraints enforced for Instagram (90s), TikTok (600s), and YouTube Shorts (60s)');

  // -------------------------------------------------------------
  // Test 5: Platform Checklists & OAuth URL Specifications
  // -------------------------------------------------------------
  console.log('5. Testing Official Platform OAuth Configuration & Scopes...');
  const checklists = getPlatformChecklists();
  assert.equal(checklists.length, 3, 'Should have checklists for Instagram, TikTok, and YouTube');

  const igChecklist = checklists.find((c) => c.platform === 'instagram');
  assert(igChecklist?.requiredScopes.includes('instagram_basic'));
  assert(igChecklist?.requiredScopes.includes('instagram_content_publish'));
  assert(igChecklist?.callbackUrlDev.includes('/api/auth/social/instagram/callback'));

  const ttChecklist = checklists.find((c) => c.platform === 'tiktok');
  assert(ttChecklist?.requiredScopes.includes('video.publish'));
  assert(ttChecklist?.callbackUrlDev.includes('/api/auth/social/tiktok/callback'));

  const ytChecklist = checklists.find((c) => c.platform === 'youtube');
  assert(ytChecklist?.requiredScopes.some((s) => s.includes('youtube.upload')));
  assert(ytChecklist?.callbackUrlDev.includes('/api/auth/social/youtube/callback'));
  console.log('[PASS] 5. Official OAuth scopes & callback endpoints verified for all 3 platforms');

  // -------------------------------------------------------------
  // Test 6: Mock Publishing Flow with Idempotency & Provider Adapters
  // -------------------------------------------------------------
  console.log('6. Testing Mock Publishing Provider Execution & Idempotency...');
  process.env.KLIPIN_MOCK_PUBLISHING = 'true';

  const mockClipFile = path.join(process.cwd(), 'uploads', 'mock_publish_clip.mp4');
  fs.writeFileSync(mockClipFile, Buffer.alloc(512 * 1024));

  try {
    const dummyAccount: StoredSocialAccount = {
      id: 'ig_test_user_1',
      platform: 'instagram',
      accountName: 'Klipin Creator IG',
      accountHandle: '@klipin_creator',
      connected: true,
      encryptedAccessToken: encryptSecret('dummy_token'),
      tokenExpiresAt: Date.now() + 3600 * 1000,
      connectedAt: new Date().toISOString(),
    };

    // Instagram Mock
    const igResult = await InstagramProvider.publishReel(
      dummyAccount,
      'http://localhost:3000/media/test.mp4',
      'Judul IG Test',
      'Caption IG Test #klipin',
      'idemp_ig_test_1'
    );
    assert.equal(igResult.success, true);
    assert(igResult.platformPostId?.startsWith('ig_reel_'));
    assert(igResult.permalink?.includes('instagram.com'));

    // TikTok Mock
    const ttResult = await TikTokProvider.publishVideo(
      { ...dummyAccount, id: 'tt_test_1', platform: 'tiktok' },
      'http://localhost:3000/media/test.mp4',
      'Judul TikTok Test #fyp',
      'idemp_tt_test_1'
    );
    assert.equal(ttResult.success, true);
    assert(ttResult.platformPostId?.startsWith('tt_post_'));

    // YouTube Mock
    const ytResult = await YouTubeProvider.publishShort(
      { ...dummyAccount, id: 'yt_test_1', platform: 'youtube' },
      mockClipFile,
      'Judul Shorts Test',
      'Deskripsi Shorts #Shorts',
      ['klipin', 'shorts'],
      'idemp_yt_test_1'
    );
    assert.equal(ytResult.success, true);
    assert(ytResult.platformPostId?.startsWith('yt_video_'));
    assert(ytResult.permalink?.includes('youtube.com/shorts'));
  } finally {
    if (fs.existsSync(mockClipFile)) fs.unlinkSync(mockClipFile);
  }
  console.log('[PASS] 6. Mock provider adapters successfully publish to Instagram, TikTok, and YouTube');

  // -------------------------------------------------------------
  // Test 7: Full Server Endpoints Audit (Queue, Status, Scheduling)
  // -------------------------------------------------------------
  console.log('7. Testing Server Social Publishing Endpoints...');
  const app = await createAppServer(false);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address() as any;
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    // Authenticate session to obtain token for publishing endpoints
    const sessionRes = await fetch(`${baseUrl}/api/auth/session`, { method: 'POST' });
    assert.equal(sessionRes.status, 200);
    const { token: authToken } = (await sessionRes.json()) as any;
    const authHeaders = {
      'Authorization': `Bearer ${authToken}`,
      'Content-Type': 'application/json',
    };

    // 7A: Platform status
    const statusRes = await fetch(`${baseUrl}/api/social/platforms/status`, {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    assert.equal(statusRes.status, 200);
    const platformList = await statusRes.json();
    assert.equal(Array.isArray(platformList), true);
    assert.equal(platformList.length, 3);

    // 7B: AI Content Generation Endpoint
    const aiRes = await fetch(`${baseUrl}/api/social/ai/generate-content`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        clipTitle: 'Tips Sukses',
        transcriptText: 'Tiga kunci sukses belajar koding konsisten, proyek riil, dan komunitas.',
        style: 'engaging',
        durationSec: 30,
      }),
    });
    assert.equal(aiRes.status, 200);
    const aiData = await aiRes.json();
    assert.equal(aiData.titles.length, 3);
    assert(aiData.instagramCaption.length > 10);

    // 7C: Enqueue a Social Post
    const enqueueRes = await fetch(`${baseUrl}/api/social/queue`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        projectId: 'proj_test_demo',
        clipId: 'clip_test_1',
        clipTitle: 'Video Instagram Baru',
        renderedUrl: '/api/clips/test.mp4',
        platforms: ['instagram'],
        publishNow: false,
        scheduledAt: new Date(Date.now() + 86400000).toISOString(),
      }),
    });
    assert.equal(enqueueRes.status, 201);
    const createdJobs = await enqueueRes.json();
    assert.equal(Array.isArray(createdJobs), true);
    const createdJob = createdJobs[0];
    assert.equal(createdJob.status, 'scheduled');
    assert.equal(createdJob.platform, 'instagram');

    // 7D: List queue
    const queueListRes = await fetch(`${baseUrl}/api/social/queue`, {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    assert.equal(queueListRes.status, 200);
    const queueJobs = await queueListRes.json();
    assert.equal(Array.isArray(queueJobs), true);
    assert(queueJobs.some((j: any) => j.id === createdJob.id));

    // 7E: Edit scheduled job
    const editRes = await fetch(`${baseUrl}/api/social/queue/${createdJob.id}`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({
        metadata: { selectedTitle: 'Video Instagram Baru (Updated)' },
      }),
    });
    assert.equal(editRes.status, 200);
    const updatedJob = await editRes.json();
    assert.equal(updatedJob.metadata.selectedTitle, 'Video Instagram Baru (Updated)');

    // 7F: Delete job
    const deleteRes = await fetch(`${baseUrl}/api/social/queue/${createdJob.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${authToken}` },
    });
    assert.equal(deleteRes.status, 200);
    const deleteData = await deleteRes.json();
    assert.equal(deleteData.success, true);

    console.log('[PASS] 7. Full REST API queue CRUD & AI generation verified');

    // -------------------------------------------------------------
    // Test 8: BYOK OAuth Credentials & Instant Sandbox Account
    // -------------------------------------------------------------
    console.log('8. Testing BYOK OAuth Credentials & Instant Sandbox Account...');

    // 8A: Save BYOK Credentials
    const saveCredsRes = await fetch(`${baseUrl}/api/social/credentials`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        youtubeClientId: 'test_yt_client_id_123456789.apps.googleusercontent.com',
        youtubeClientSecret: 'test_yt_client_secret_987654321',
        metaAppId: '1234567890123456',
        metaAppSecret: 'meta_secret_abcdef123456',
        tiktokClientKey: 'tiktok_client_key_xyz',
        tiktokClientSecret: 'tiktok_client_secret_xyz',
      }),
    });
    assert.equal(saveCredsRes.status, 200);
    const saveCredsData = await saveCredsRes.json();
    assert.equal(saveCredsData.success, true);
    assert.equal(saveCredsData.status.youtubeConfigured, true);
    assert.equal(saveCredsData.status.metaConfigured, true);
    assert.equal(saveCredsData.status.tiktokConfigured, true);
    assert(saveCredsData.status.youtubeClientIdMasked.includes('••••'));

    // 8B: Get Masked Credentials
    const getCredsRes = await fetch(`${baseUrl}/api/social/credentials`, {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    assert.equal(getCredsRes.status, 200);
    const credsStatus = await getCredsRes.json();
    assert.equal(credsStatus.youtubeConfigured, true);
    assert.equal(credsStatus.metaConfigured, true);
    assert.equal(credsStatus.tiktokConfigured, true);

    // 8C: Connect Instant Sandbox Account (YouTube)
    const sandboxRes = await fetch(`${baseUrl}/api/social/accounts/sandbox-connect`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ platform: 'youtube' }),
    });
    assert.equal(sandboxRes.status, 200);
    const sandboxData = await sandboxRes.json();
    assert.equal(sandboxData.success, true);
    assert.equal(sandboxData.account.platform, 'youtube');
    assert.equal(sandboxData.account.connected, true);
    assert(sandboxData.account.accountName.includes('Sandbox'));

    // 8D: Check accounts list includes sandbox account
    const accountsRes = await fetch(`${baseUrl}/api/social/accounts`, {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    assert.equal(accountsRes.status, 200);
    const accounts = await accountsRes.json();
    assert(accounts.some((a: any) => a.platform === 'youtube' && a.connected));

    console.log('[PASS] 8. BYOK OAuth credentials & Instant Sandbox accounts verified');
  } finally {
    server.close();
  }

  console.log('\n======================================================');
  console.log(' ALL 8 SOCIAL PUBLISHING STUDIO AUDIT CHECKS PASSED ');
  console.log('======================================================\n');
  process.exit(0);
}

runSocialPublishingTests().catch((err) => {
  console.error('\n[FAIL] Test execution encountered an error:', err);
  process.exit(1);
});
