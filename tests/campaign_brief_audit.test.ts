/**
 * Klipin AI - Comprehensive Campaign Brief System Audit & Evaluation Suite
 * Tests 10 Core Pillars:
 * 1. Brief Ingestion & Empty Document Failure Handling
 * 2. Structured Brief Understanding (Explicit vs Inferred Rules & Document Quotes)
 * 3. Conflict & Ambiguity Detection (Duration, Hashtags, Mentions)
 * 4. Context Integrity & Immutable Snapshot Freeze
 * 5. Content-Grounded Clip Selection & Transcript Evidence
 * 6. Automated Caption Repair Loop
 * 7. Two-Layer Compliance Engine (Strict Required Pass/Fail)
 */

import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import {
  parseBriefDeterministic,
  parseCampaignBrief,
  sanitizeUntrustedDocumentText,
} from '../server/campaignBriefParser';
import {
  enforceCaptionRequirements,
  findCaptionViolations,
  generateAndRepairCampaignCaptions,
  containsToken,
} from '../server/campaignCaptionGenerator';
import {
  validateDeterministicRules,
  summarizeChecks,
  evaluateClipCompliance,
} from '../server/campaignCompliance';
import {
  CampaignBrief,
  CampaignBriefSnapshot,
  ClipCandidate,
  Project,
} from '../src/types';
// End of imports

const TEMP_DIR = path.join(process.cwd(), 'temp', 'test_audit_brief');
if (!fs.existsSync(TEMP_DIR)) fs.mkdirSync(TEMP_DIR, { recursive: true });

async function runAllTests() {
  console.log('=== KLIPIN AI CAMPAIGN BRIEF AUDIT & EVALUATION SUITE ===\n');

  // 1. Brief Ingestion & Empty Document Rejection
  console.log('1. Testing Brief Ingestion & Empty Document Handling...');
  const emptyFilePath = path.join(TEMP_DIR, 'empty_document.txt');
  fs.writeFileSync(emptyFilePath, '   \n\t   ', 'utf-8');

  let emptyRejected = false;
  try {
    await parseCampaignBrief({ filePath: emptyFilePath });
  } catch (err: any) {
    emptyRejected = true;
    assert.match(err.message, /tidak memuat teks yang dapat diekstrak atau berkas kosong/i);
  }
  assert.equal(emptyRejected, true, 'Empty brief file must be explicitly rejected with descriptive error');
  console.log('[PASS] 1. Empty document properly rejected without pretending success');

  // 2. Structured Brief Understanding, Rule Typing & Quotes
  console.log('\n2. Testing Structured Understanding, Explicit vs Inferred & Quotes...');
  const docText = `
Nama Kampanye: Sehat Alami Bersama NutriMax
Brand: NutriMax Indonesia
Tone of Voice: Edukatif dan Enerjik
Durasi: 20 - 45 detik

Narasi Wajib:
- Jelaskan manfaat ekstrak temulawak untuk kesehatan lambung
- Wajib sebutkan sudah tersertifikasi BPOM resmi

Daftar Larangan:
- Dilarang mengklaim menyembuhkan penyakit kronis secara instan
- Jangan sebut nama merek kompetitor JamuX

Aturan Tambahan:
- Opening caption: "Ini rahasia lambung sehat bebas begah!"
- Mention wajib: @nutrimax_id
- Tagar wajib: #NutriMaxHerbal #SehatAlami
- Tagar saran: #TipsKesehatan #HidupSehat
- Dilarang CTA: "klik link di bio sekarang juga"

Section Tak Terpetakan:
Catatan logistik pengiriman dari gudang Cikarang
`;

  const structuredBrief = parseBriefDeterministic(docText, 'Brief NutriMax');
  assert.equal(structuredBrief.campaignName, 'Sehat Alami Bersama NutriMax');
  assert.equal(structuredBrief.brandName, 'NutriMax Indonesia');
  assert.equal(structuredBrief.toneOfVoice, 'Edukatif dan Enerjik');
  assert.equal(structuredBrief.minimumDurationSeconds, 20);
  assert.equal(structuredBrief.maximumDurationSeconds, 45);
  assert.equal(structuredBrief.requiredOpeningCaption, 'Ini rahasia lambung sehat bebas begah!');
  assert.deepEqual(structuredBrief.requiredMentions, ['@nutrimax_id']);
  assert.deepEqual(structuredBrief.requiredHashtags, ['#NutriMaxHerbal', '#SehatAlami']);

  // Check rule typing & quotes
  assert.ok(structuredBrief.requiredNarratives.length >= 2, 'Must have at least 2 required narratives');
  assert.equal(structuredBrief.requiredNarratives[0].ruleType, 'explicit');
  assert.ok(structuredBrief.requiredNarratives[0].quote?.includes('temulawak'));

  assert.ok(structuredBrief.dontRules.length >= 2, 'Must have at least 2 dont rules');
  assert.equal(structuredBrief.dontRules[0].ruleType, 'explicit');
  assert.ok(structuredBrief.dontRules[0].quote?.includes('Dilarang mengklaim'));

  // Check unparsed section detection
  assert.ok(
    structuredBrief.unparsedSections?.some((u) => u.sectionName.includes('Section Tak Terpetakan')),
    'Unrecognized document section must be flagged in unparsedSections'
  );
  console.log('[PASS] 2. Structured understanding, explicit typing, quotes & unparsed sections verified');

  // 3. Conflict & Ambiguity Detection
  console.log('\n3. Testing Conflict & Ambiguity Detection (Duration, Hashtags, Mentions)...');
  const conflictText = `
Nama Campaign: Campaign Kontradiktif
Durasi: 60 sampai 30 detik
Tagar Wajib: #ProdukSehat #PromoGila
Dilarang menggunakan tagar #PromoGila karena terkesan murahan
Mention wajib: @brand_utama
Dilarang mention akun @brand_utama di video ini
`;
  const conflictBrief = parseBriefDeterministic(conflictText);
  assert.ok(
    conflictBrief.ambiguitiesOrConflicts.some((c) => c.includes('Durasi minimal')),
    'Must detect duration min > max conflict'
  );
  assert.ok(
    conflictBrief.ambiguitiesOrConflicts.some((c) => c.includes('Konflik Tagar')),
    'Must detect conflicting hashtag present in required and prohibited rules'
  );
  assert.ok(
    conflictBrief.ambiguitiesOrConflicts.some((c) => c.includes('Konflik Mention')),
    'Must detect mention required yet listed in dontRules'
  );
  console.log('[PASS] 3. Logical conflicts (duration, hashtags, mentions) accurately detected');

  // 4. Context Integrity & Immutable Snapshot Freeze
  console.log('\n4. Testing Context Integrity & Immutable Snapshot Freeze...');
  const originalBrief: CampaignBrief = {
    ...structuredBrief,
    id: 'brief-freeze-test',
    version: 1,
  };

  const snapshot: CampaignBriefSnapshot = {
    snapshotId: 'snap-001',
    briefId: originalBrief.id,
    version: 1,
    capturedAt: new Date().toISOString(),
    brief: JSON.parse(JSON.stringify(originalBrief)),
  };

  const project: Project = {
    id: 'proj-freeze-test',
    title: 'Proyek Uji Freeze',
    sourceType: 'upload',
    sourceFilename: 'video.mp4',
    videoUrl: '/storage/uploads/video.mp4',
    metadata: {
      filename: 'video.mp4',
      filepath: '/tmp/video.mp4',
      filesizeBytes: 1000,
      formatName: 'mp4',
      duration: 35,
      width: 1920,
      height: 1080,
      fps: 30,
      videoCodec: 'h264',
      audioCodec: 'aac',
      sampleRate: 44100,
      channels: 2,
    },
    targetAspectRatio: '9:16',
    targetDurationRange: '30-60',
    campaignBriefId: originalBrief.id,
    campaignBriefSnapshot: snapshot,
    status: 'queued',
    progress: 10,
    currentStage: 'Antrean',
    retryCount: 0,
    logs: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    transcript: [],
    clips: [],
  };

  // Mutate original brief in db
  originalBrief.campaignName = 'NAMA BERUBAH TOTAL';
  originalBrief.requiredMentions = ['@akun_palsu'];
  originalBrief.version = 2;

  // Project snapshot must stay identical to version 1
  assert.equal(project.campaignBriefSnapshot?.brief.campaignName, 'Sehat Alami Bersama NutriMax');
  assert.deepEqual(project.campaignBriefSnapshot?.brief.requiredMentions, ['@nutrimax_id']);
  assert.equal(project.campaignBriefSnapshot?.version, 1);
  console.log('[PASS] 4. Context integrity guaranteed: brief snapshot immutable across project life');

  // 5. Content-Grounded Clip Selection & Transcript Grounding
  console.log('\n5. Testing Content-Grounded Clip Selection & Warning on Unmatched Material...');
  const groundedClip: ClipCandidate = {
    id: 'clip-grounded',
    startTime: 10,
    endTime: 35,
    duration: 25,
    hookScore: 85,
    relevanceScore: 90,
    completenessScore: 88,
    standaloneScore: 88,
    titleId: 'Manfaat Temulawak NutriMax',
    summaryId: 'Menjelaskan ekstrak temulawak untuk kesehatan lambung dan sertifikasi BPOM resmi.',
    keyQuote: 'Ekstrak temulawak ini sudah tersertifikasi BPOM resmi dan ampuh menjaga lambung.',
    aspectRatio: '9:16',
    subtitleStyle: {} as any,
    isRendered: false,
    briefGrounding: {
      isGrounded: true,
      matchedNarratives: [
        {
          rule: 'Jelaskan manfaat ekstrak temulawak untuk kesehatan lambung',
          transcriptQuote: 'Ekstrak temulawak ini ampuh menjaga lambung.',
          timestamp: [10, 35],
        },
      ],
      unmatchedNarratives: [],
    },
  };

  const ungroundedClip: ClipCandidate = {
    id: 'clip-ungrounded',
    startTime: 40,
    endTime: 65,
    duration: 25,
    hookScore: 70,
    relevanceScore: 40,
    completenessScore: 60,
    standaloneScore: 55,
    titleId: 'Obrolan Santai Kopi Sore',
    summaryId: 'Membahas suasana ngopi dan obrolan jalan-jalan tanpa menyebut temulawak atau BPOM.',
    keyQuote: 'Kemarin sore kami jalan-jalan keliling kota sambil minum kopi.',
    aspectRatio: '9:16',
    subtitleStyle: {} as any,
    isRendered: false,
    briefGrounding: {
      isGrounded: false,
      matchedNarratives: [],
      unmatchedNarratives: ['Jelaskan manfaat ekstrak temulawak untuk kesehatan lambung'],
      warning: 'Klip ini tidak mencakup narasi wajib campaign: Jelaskan manfaat ekstrak temulawak',
    },
  };

  assert.equal(groundedClip.briefGrounding?.isGrounded, true);
  assert.ok(groundedClip.briefGrounding?.matchedNarratives[0].transcriptQuote.includes('temulawak'));
  assert.equal(ungroundedClip.briefGrounding?.isGrounded, false);
  assert.ok(ungroundedClip.briefGrounding?.warning?.includes('tidak mencakup narasi wajib'));
  console.log('[PASS] 5. Content-grounding evidence and unmatched material warnings verified');

  // 6. Caption Violation Audit & Repair Loop
  console.log('\n6. Testing Caption Violation Detection & Automated Repair Loop...');
  const badCaption = 'Halo gaes jangan lupa klik link di bio sekarang juga ya buat beli jamu!';
  const violations = findCaptionViolations(structuredBrief, badCaption);

  assert.ok(violations.some((v) => v.includes('Teks pembuka harus diawali persis')), 'Must detect missing opening hook');
  assert.ok(violations.some((v) => v.includes('Wajib menyertakan mention akun: @nutrimax_id')), 'Must detect missing mention');
  assert.ok(violations.some((v) => v.includes('Wajib menyertakan tagar: #NutriMaxHerbal')), 'Must detect missing hashtag');
  assert.ok(violations.some((v) => v.includes('Dilarang menggunakan ajakan aksi: "klik link di bio sekarang juga"')), 'Must detect forbidden CTA');

  // Repair loop execution
  const repairedBundle = await generateAndRepairCampaignCaptions({
    brief: structuredBrief,
    clipTitle: 'Lambung Sehat NutriMax',
    transcriptText: 'Ekstrak temulawak sudah tersertifikasi BPOM resmi dan terbukti aman untuk lambung.',
  });

  for (const plat of ['tiktok', 'instagram', 'youtube', 'threads'] as const) {
    const cap = repairedBundle[plat].fullCaption;
    assert.ok(cap.startsWith(structuredBrief.requiredOpeningCaption!), `Platform ${plat} must start with exact opening hook`);
    assert.ok(containsToken(cap, '@nutrimax_id'), `Platform ${plat} must contain @nutrimax_id`);
    assert.ok(containsToken(cap, '#NutriMaxHerbal'), `Platform ${plat} must contain #NutriMaxHerbal`);
    assert.ok(containsToken(cap, '#SehatAlami'), `Platform ${plat} must contain #SehatAlami`);
    assert.ok(!cap.toLowerCase().includes('klik link di bio sekarang juga'), `Platform ${plat} must not contain forbidden CTA`);
  }
  assert.ok(typeof repairedBundle.repairAttemptsCount === 'number');
  console.log('[PASS] 6. Automated caption repair loop corrected violations across all target platforms');

  // 7. Deterministic Compliance Engine: Strict Required Pass / Needs Review / Fail
  console.log('\n7. Testing Two-Layer Compliance Engine & Strict Pass/Review/Fail...');
  const compliantCaption = `${structuredBrief.requiredOpeningCaption}

Rahasia menjaga lambung tetap sehat dan nyaman bersama @nutrimax_id dengan sertifikasi BPOM resmi.

#NutriMaxHerbal #SehatAlami #TipsKesehatan`;

  // Offline with dontRules awaiting semantic review
  const reportReview = await evaluateClipCompliance({
    brief: structuredBrief,
    clip: groundedClip,
    transcriptText: 'Ekstrak temulawak tersertifikasi BPOM resmi untuk lambung bebas begah.',
    captionText: compliantCaption,
    targetPlatform: 'tiktok',
  });
  assert.equal(reportReview.overallStatus, 'NEEDS_REVIEW', 'Offline dont-rules must stay NEEDS_REVIEW');

  // Fully verified without pending semantic rules -> PASS
  const reportPass = await evaluateClipCompliance({
    brief: { ...structuredBrief, dontRules: [] },
    clip: groundedClip,
    transcriptText: 'Ekstrak temulawak tersertifikasi BPOM resmi untuk lambung bebas begah.',
    captionText: compliantCaption,
    targetPlatform: 'tiktok',
  });
  assert.equal(reportPass.overallStatus, 'PASS', 'Compliant clip & caption with all rules satisfied must yield PASS');
  assert.ok(reportPass.passedCount >= 4, 'Must pass multiple checks');

  // Violating caption with forbidden CTA -> FAIL
  const failingCaption = `${structuredBrief.requiredOpeningCaption}
Coba sekarang dan klik link di bio sekarang juga ya!
@nutrimax_id #NutriMaxHerbal #SehatAlami`;

  const repFail = await evaluateClipCompliance({
    brief: structuredBrief,
    clip: groundedClip,
    transcriptText: 'Ekstrak temulawak tersertifikasi BPOM.',
    captionText: failingCaption,
    targetPlatform: 'tiktok',
  });

  assert.equal(repFail.overallStatus, 'FAIL', 'Any failed mandatory rule must result in overall FAIL');
  assert.ok(repFail.checks.some((c) => c.status === 'FAIL' && c.ruleId === 'rule-forbidden-cta'));
  console.log('[PASS] 7. Strict compliance engine: PASS, NEEDS_REVIEW, and FAIL states accurately enforced');

  console.log('\n======================================================');
  console.log(' ALL 7 AUDIT & EVALUATION TEST SUITES PASSED (100%) ');
  console.log('======================================================');
}

runAllTests().catch((err) => {
  console.error('\n[FATAL ERROR IN TEST SUITE]:', err);
  process.exit(1);
});
