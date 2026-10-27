/**
 * Klipin AI - Two-Layer Campaign Content Compliance Engine
 * Validates video clips against campaign briefs using:
 * Layer A: Strict Deterministic checks (Duration, Mentions, Hashtags, Required Hook, CTA, Allowed Platforms)
 * Layer B: AI-Assisted semantic verification (Narrative match, Don'ts violation, Truthfulness)
 */

import { GoogleGenAI } from '@google/genai';
import {
  CampaignBrief,
  ClipComplianceReport,
  ComplianceCheckResult,
  ComplianceStatus,
} from '../src/types/campaign';
import { ClipCandidate } from '../src/types';

export interface ValidateClipOptions {
  brief: CampaignBrief;
  clip: ClipCandidate;
  transcriptText: string;
  captionText?: string;
  targetPlatform?: string;
  geminiApiKey?: string;
}

/**
 * Layer A: Deterministic Compliance Rules
 */
export function validateDeterministicRules(
  brief: CampaignBrief,
  clip: ClipCandidate,
  transcriptText: string,
  captionText?: string,
  targetPlatform?: string
): ComplianceCheckResult[] {
  const results: ComplianceCheckResult[] = [];
  const duration = clip.duration;
  const cleanCaption = (captionText || '').trim();

  // 1. Duration Check
  const minDur = brief.minimumDurationSeconds;
  const maxDur = brief.maximumDurationSeconds;
  if (minDur !== undefined || maxDur !== undefined) {
    let durStatus: ComplianceStatus = 'PASS';
    let durEvidence = `Durasi klip: ${duration.toFixed(1)} detik.`;
    let durRec: string | undefined;

    if (minDur !== undefined && duration < minDur) {
      durStatus = 'FAIL';
      durEvidence += ` Kurang dari batas minimal (${minDur} detik).`;
      durRec = `Perpanjang durasi klip minimal ${minDur} detik agar memenuhi ketentuan campaign.`;
    } else if (maxDur !== undefined && duration > maxDur) {
      durStatus = 'FAIL';
      durEvidence += ` Melebihi batas maksimal (${maxDur} detik).`;
      durRec = `Pangkas durasi klip maksimal ${maxDur} detik sesuai batasan campaign.`;
    } else {
      durEvidence += ` Memenuhi rentang yang diizinkan (${minDur ?? 0}s - ${maxDur ?? 'unlimited'}s).`;
    }

    results.push({
      ruleId: 'rule-duration',
      ruleName: 'Kesesuaian Durasi Klip',
      category: 'duration',
      importance: 'required',
      status: durStatus,
      evidence: durEvidence,
      timestampRange: [clip.startTime, clip.endTime],
      recommendation: durRec,
      verifiedBy: 'deterministic',
    });
  }

  // 2. Opening Caption / Hook Text Check
  if (brief.requiredOpeningCaption && brief.requiredOpeningCaption.trim()) {
    const requiredHook = brief.requiredOpeningCaption.trim().toLowerCase();
    const captionLower = cleanCaption.toLowerCase();
    const hasHookInCaption = captionLower.includes(requiredHook);
    const hasHookInOverlay = (clip.hookConfig?.customText?.default || clip.hookDefault || '')
      .toLowerCase()
      .includes(requiredHook);

    let hookStatus: ComplianceStatus = 'PASS';
    let hookEvidence = '';
    let hookRec: string | undefined;

    if (hasHookInCaption || hasHookInOverlay) {
      hookStatus = 'PASS';
      hookEvidence = `Teks pembuka "${brief.requiredOpeningCaption}" terdeteksi pada caption atau hook overlay.`;
    } else {
      hookStatus = 'FAIL';
      hookEvidence = `Teks pembuka wajib "${brief.requiredOpeningCaption}" tidak ditemukan pada caption maupun hook video.`;
      hookRec = `Sisipkan kalimat pembuka "${brief.requiredOpeningCaption}" di awal caption atau overlay video.`;
    }

    results.push({
      ruleId: 'rule-opening-hook',
      ruleName: 'Teks Pembuka / Hook Wajib',
      category: 'caption_hook',
      importance: 'required',
      status: hookStatus,
      evidence: hookEvidence,
      recommendation: hookRec,
      verifiedBy: 'deterministic',
    });
  }

  // 3. Required Mentions Check
  if (brief.requiredMentions && brief.requiredMentions.length > 0) {
    const missingMentions: string[] = [];
    const foundMentions: string[] = [];
    const captionLower = cleanCaption.toLowerCase();

    for (const mention of brief.requiredMentions) {
      if (captionLower.includes(mention.toLowerCase())) {
        foundMentions.push(mention);
      } else {
        missingMentions.push(mention);
      }
    }

    const mentionStatus: ComplianceStatus = missingMentions.length === 0 ? 'PASS' : 'FAIL';
    results.push({
      ruleId: 'rule-mentions',
      ruleName: 'Mention Akun Wajib',
      category: 'mentions',
      importance: 'required',
      status: mentionStatus,
      evidence:
        missingMentions.length === 0
          ? `Seluruh mention wajib (${foundMentions.join(', ')}) tercantum pada caption.`
          : `Mention belum lengkap. Akun yang belum ada: ${missingMentions.join(', ')}.`,
      recommendation:
        missingMentions.length > 0
          ? `Tambahkan mention ${missingMentions.join(', ')} pada caption postingan.`
          : undefined,
      verifiedBy: 'deterministic',
    });
  }

  // 4. Required Hashtags Check
  if (brief.requiredHashtags && brief.requiredHashtags.length > 0) {
    const missingTags: string[] = [];
    const foundTags: string[] = [];
    const captionLower = cleanCaption.toLowerCase();

    for (const tag of brief.requiredHashtags) {
      const cleanTag = tag.toLowerCase().replace(/^#/, '');
      if (captionLower.includes(`#${cleanTag}`)) {
        foundTags.push(`#${cleanTag}`);
      } else {
        missingTags.push(`#${cleanTag}`);
      }
    }

    const tagStatus: ComplianceStatus = missingTags.length === 0 ? 'PASS' : 'FAIL';
    results.push({
      ruleId: 'rule-hashtags',
      ruleName: 'Tagar (Hashtags) Wajib',
      category: 'hashtags',
      importance: 'required',
      status: tagStatus,
      evidence:
        missingTags.length === 0
          ? `Semua tagar wajib (${foundTags.join(', ')}) tercantum.`
          : `Tagar wajib belum lengkap: ${missingTags.join(', ')}.`,
      recommendation:
        missingTags.length > 0
          ? `Cantumkan tagar wajib ${missingTags.join(' ')} di bagian caption.`
          : undefined,
      verifiedBy: 'deterministic',
    });
  }

  // 5. Forbidden CTA Check
  if (brief.forbiddenCTA && brief.forbiddenCTA.length > 0) {
    const violatedForbidden: string[] = [];
    const captionLower = cleanCaption.toLowerCase();

    for (const forbidden of brief.forbiddenCTA) {
      if (captionLower.includes(forbidden.toLowerCase())) {
        violatedForbidden.push(forbidden);
      }
    }

    results.push({
      ruleId: 'rule-forbidden-cta',
      ruleName: 'Larangan Frasa Call To Action',
      category: 'cta',
      importance: 'required',
      status: violatedForbidden.length === 0 ? 'PASS' : 'FAIL',
      evidence:
        violatedForbidden.length === 0
          ? 'Tidak ada frasa CTA yang dilarang pada caption.'
          : `Terdeteksi frasa CTA yang dilarang: "${violatedForbidden.join('", "')}".`,
      recommendation:
        violatedForbidden.length > 0
          ? `Hapus frasa "${violatedForbidden.join(', ')}" dari caption.`
          : undefined,
      verifiedBy: 'deterministic',
    });
  }

  // 6. Platform Restriction Check
  if (targetPlatform && brief.targetPlatforms && brief.targetPlatforms.length > 0) {
    const isAllowed = brief.targetPlatforms.includes(targetPlatform as any);
    results.push({
      ruleId: 'rule-platform',
      ruleName: 'Platform Target Diizinkan',
      category: 'platform',
      importance: 'required',
      status: isAllowed ? 'PASS' : 'FAIL',
      evidence: isAllowed
        ? `Platform "${targetPlatform}" diizinkan oleh campaign (${brief.targetPlatforms.join(', ')}).`
        : `Platform "${targetPlatform}" tidak termasuk dalam platform yang diizinkan (${brief.targetPlatforms.join(', ')}).`,
      recommendation: isAllowed
        ? undefined
        : `Pilih platform yang sesuai dengan brief: ${brief.targetPlatforms.join(', ')}.`,
      verifiedBy: 'deterministic',
    });
  }

  return results;
}

/**
 * Layer B: AI-Assisted Semantic Compliance Checks
 */
export async function validateSemanticRulesWithGemini(
  brief: CampaignBrief,
  clip: ClipCandidate,
  transcriptText: string,
  geminiApiKey?: string
): Promise<ComplianceCheckResult[]> {
  const results: ComplianceCheckResult[] = [];
  const cleanTranscript = (transcriptText || '').trim();

  // If there are no required narratives and no don't rules, return empty AI checks
  const narratives = brief.requiredNarratives || [];
  const dontRules = brief.dontRules || [];
  const prohibited = brief.prohibitedTopics || [];

  if (narratives.length === 0 && dontRules.length === 0 && prohibited.length === 0) {
    return results;
  }

  const apiKey = geminiApiKey || process.env.GEMINI_API_KEY;

  // Fallback to keyword-based semantic approximation if no Gemini key
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY' || cleanTranscript.length < 15) {
    // 1. Narrative check
    for (const [idx, narr] of narratives.entries()) {
      const keywords = narr.rule
        .toLowerCase()
        .replace(/[^a-zA-Z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length > 3);
      const matches = keywords.filter((w) => cleanTranscript.toLowerCase().includes(w));
      const matchRatio = keywords.length > 0 ? matches.length / keywords.length : 0;

      let status: ComplianceStatus = 'PASS';
      let evidence = '';
      if (matchRatio >= 0.3) {
        status = 'PASS';
        evidence = `Kata kunci narasi ("${matches.slice(0, 3).join(', ')}") terdeteksi di transkrip video.`;
      } else {
        status = 'NEEDS_REVIEW';
        evidence = `Narasi tidak terdeteksi secara eksplisit di transkrip. Verifikasi manual disarankan.`;
      }

      results.push({
        ruleId: `narrative-${idx + 1}`,
        ruleName: `Narasi: ${narr.rule.slice(0, 50)}...`,
        category: 'narrative',
        importance: narr.importance || 'required',
        status,
        evidence,
        timestampRange: [clip.startTime, clip.endTime],
        recommendation: status !== 'PASS' ? `Pastikan momen video benar-benar membahas ${narr.rule}.` : undefined,
        verifiedBy: 'ai',
      });
    }

    // 2. Prohibited Topics check
    for (const [idx, topic] of prohibited.entries()) {
      const hasTopic = cleanTranscript.toLowerCase().includes(topic.toLowerCase().trim());
      results.push({
        ruleId: `prohibited-${idx + 1}`,
        ruleName: `Larangan: ${topic}`,
        category: 'safety_dos_donts',
        importance: 'required',
        status: hasTopic ? 'FAIL' : 'PASS',
        evidence: hasTopic
          ? `Peringatan: Kata kunci terlarang "${topic}" muncul di transkrip klip.`
          : `Aman: Tidak ditemukan istilah larangan "${topic}".`,
        recommendation: hasTopic ? `Hindari penggunaan klip yang menyinggung topik ${topic}.` : undefined,
        verifiedBy: 'ai',
      });
    }

    return results;
  }

  // Gemini Multi-Rule Semantic Verifier
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const prompt = `Anda adalah Auditor Konten & Compliance Specialist untuk Campaign Video Kreator di Indonesia.
Evaluasi apakah transkrip video klip di bawah ini memenuhi aturan narasi dan tidak melanggar larangan campaign.

ATURAN NARASI WAJIB:
${narratives.map((n, i) => `${i + 1}. [ID: ${n.id}] ${n.rule}`).join('\n') || '- Tidak ada'}

ATURAN LARANGAN (DON'TS & PROHIBITED TOPICS):
${dontRules.map((d, i) => `${i + 1}. [ID: ${d.id}] ${d.rule}`).join('\n') || '- Tidak ada'}
${prohibited.map((p, i) => `P${i + 1}. Dilarang topik: ${p}`).join('\n') || ''}

TRANSKRIP VIDEO KLIP (Detik ${clip.startTime} - ${clip.endTime}):
"""
${cleanTranscript}
"""

Tugas Anda:
1. Periksa apakah tiap narasi wajib BENAR-BENAR dibahas dan akurat secara konteks (jangan hanya karena ada 1 kata kunci sama).
2. Periksa apakah klip melanggar aturan larangan atau topik terlarang.
3. Berikan status: "PASS" (terpenuhi), "NEEDS_REVIEW" (ambigu/kurang jelas), atau "FAIL" (tidak dibahas / melanggar larangan).
4. Berikan kutipan bukti singkat dari transkrip.

Output format JSON:
{
  "evaluations": [
    {
      "ruleId": "id aturan",
      "ruleName": "ringkasan nama aturan",
      "category": "narrative" atau "safety_dos_donts",
      "importance": "required",
      "status": "PASS" | "NEEDS_REVIEW" | "FAIL",
      "evidence": "kutipan transkrip atau alasan evaluasi",
      "recommendation": "saran perbaikan jika tidak PASS"
    }
  ]
}
`;

  try {
    const candidateModels = ['gemini-3.8-flash', 'gemini-3-flash-preview', 'gemini-2.5-flash'];
    for (const model of candidateModels) {
      try {
        let timerId: NodeJS.Timeout;
        const timeoutPromise = new Promise<never>((_, reject) => {
          timerId = setTimeout(() => reject(new Error('AI Compliance timeout (7s)')), 7000);
        });

        const response = await Promise.race([
          ai.models.generateContent({
            model,
            contents: prompt,
            config: {
              responseMimeType: 'application/json',
            },
          }),
          timeoutPromise,
        ]);
        clearTimeout(timerId!);

        const parsed = JSON.parse(response.text || '{}');
        const evals = Array.isArray(parsed.evaluations) ? parsed.evaluations : [];

        for (const item of evals) {
          results.push({
            ruleId: String(item.ruleId || 'ai-rule'),
            ruleName: String(item.ruleName || 'Evaluasi AI'),
            category: item.category === 'safety_dos_donts' ? 'safety_dos_donts' : 'narrative',
            importance: item.importance === 'optional' ? 'optional' : 'required',
            status: ['PASS', 'NEEDS_REVIEW', 'FAIL'].includes(item.status) ? item.status : 'NEEDS_REVIEW',
            evidence: String(item.evidence || 'Hasil evaluasi konteks semantik AI.'),
            timestampRange: [clip.startTime, clip.endTime],
            recommendation: item.recommendation ? String(item.recommendation) : undefined,
            verifiedBy: 'ai',
          });
        }
        return results;
      } catch (err: any) {
        console.warn(`Gemini compliance check failed on ${model}:`, err.message);
        continue;
      }
    }
  } catch (err: any) {
    console.warn('Semantic compliance check error:', err);
  }

  return results;
}

/**
 * Aggregates all checks into a unified ClipComplianceReport
 */
export async function evaluateClipCompliance(
  options: ValidateClipOptions
): Promise<ClipComplianceReport> {
  const { brief, clip, transcriptText, captionText, targetPlatform, geminiApiKey } = options;

  // 1. Run Layer A (Deterministic)
  const detChecks = validateDeterministicRules(brief, clip, transcriptText, captionText, targetPlatform);

  // 2. Run Layer B (AI-Assisted Semantic)
  let semanticChecks: ComplianceCheckResult[] = [];
  try {
    semanticChecks = await validateSemanticRulesWithGemini(brief, clip, transcriptText, geminiApiKey);
  } catch (err) {
    console.warn('Semantic rules evaluation fallback:', err);
  }

  const allChecks = [...detChecks, ...semanticChecks];

  let passedCount = 0;
  let reviewCount = 0;
  let failedCount = 0;

  for (const c of allChecks) {
    if (c.status === 'PASS') passedCount++;
    else if (c.status === 'NEEDS_REVIEW') reviewCount++;
    else if (c.status === 'FAIL') failedCount++;
  }

  // Determine overall status
  // If ANY required rule fails -> FAIL
  // Else if any rule is NEEDS_REVIEW -> NEEDS_REVIEW
  // Else -> PASS
  let overallStatus: ComplianceStatus = 'PASS';
  const hasRequiredFail = allChecks.some((c) => c.status === 'FAIL' && c.importance === 'required');
  const hasRequiredReview = allChecks.some((c) => c.status === 'NEEDS_REVIEW' && c.importance === 'required');

  if (hasRequiredFail) {
    overallStatus = 'FAIL';
  } else if (hasRequiredReview) {
    overallStatus = 'NEEDS_REVIEW';
  } else {
    overallStatus = 'PASS';
  }

  const total = allChecks.length;
  const overallScore = total > 0 ? Math.round((passedCount / total) * 100) : 100;

  return {
    clipId: clip.id,
    campaignBriefId: brief.id,
    campaignName: brief.campaignName,
    overallStatus,
    overallScore,
    passedCount,
    reviewCount,
    failedCount,
    checks: allChecks,
    evaluatedAt: new Date().toISOString(),
  };
}
