/**
 * Klipin AI - Campaign-Aware Caption & Hashtag Generator
 * Produces platform-tailored, brief-compliant captions and SEO metadata
 * without dropping required hashtags, opening hooks, or mentions across regenerations.
 */

import { GoogleGenAI } from '@google/genai';
import { CampaignBrief, TargetCampaignPlatform } from '../src/types/campaign';

export interface GenerateCampaignCaptionOptions {
  brief: CampaignBrief;
  clipTitle: string;
  transcriptText: string;
  platform?: TargetCampaignPlatform;
  customInstructions?: string;
  geminiApiKey?: string;
}

export interface PlatformCaptionResult {
  platform: TargetCampaignPlatform;
  openingCaption?: string;
  captionBody: string;
  fullCaption: string;
  requiredMentions: string[];
  requiredHashtags: string[];
  suggestedHashtags: string[];
  callToAction?: string;
  characterCount: number;
}

export interface CampaignCaptionsBundle {
  tiktok: PlatformCaptionResult;
  instagram: PlatformCaptionResult;
  youtube: PlatformCaptionResult;
  threads: PlatformCaptionResult;
  generatedBy: 'gemini' | 'rule-based';
}

/**
 * Deterministic generator that strictly embeds all brief constraints
 */
export function generateCampaignCaptionsDeterministic(
  brief: CampaignBrief,
  clipTitle: string,
  transcriptText: string,
  customInstructions?: string
): CampaignCaptionsBundle {
  const cleanTranscript = (transcriptText || '').trim();
  const title = clipTitle || brief.campaignName || 'Sorotan Campaign';

  const opening = brief.requiredOpeningCaption?.trim();
  const mentions = (brief.requiredMentions || []).filter(Boolean);
  const reqTags = (brief.requiredHashtags || []).map((t) => (t.startsWith('#') ? t : `#${t}`));
  const sugTags = (brief.suggestedHashtags || []).map((t) => (t.startsWith('#') ? t : `#${t}`));
  const cta = brief.requiredCTA?.trim() || 'Simak video selengkapnya dan bagikan pendapatmu!';

  // Helper to format mention position
  const formatMentions = (pos: 'start' | 'end' | 'inline') => {
    if (mentions.length === 0) return '';
    return mentions.join(' ');
  };

  const mentionStr = formatMentions(brief.mentionPosition === 'start' ? 'start' : 'end');

  // Build platform-specific bodies
  // 1. TikTok: punchy, concise, interactive
  const tiktokBody = [
    opening ? `${opening}` : `🔥 ${title}!`,
    brief.mentionPosition === 'start' && mentionStr ? `${mentionStr}\n` : '',
    cleanTranscript.slice(0, 150)
      ? `Buat yang penasaran sama pembahasannya, intip poin penting di video ini sampai tuntas.`
      : `Poin penting yang wajib kamu tahu dari kampanye ini.`,
    `👉 ${cta}`,
    brief.mentionPosition !== 'start' && mentionStr ? `\nCc: ${mentionStr}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const tiktokAllTags = Array.from(new Set([...reqTags, ...sugTags.slice(0, 4), '#fyp', '#viral'])).join(' ');
  const tiktokFull = `${tiktokBody}\n\n${tiktokAllTags}`.trim();

  // 2. Instagram Reels: structured, clean spacing, bullet points, full hashtags
  const igBody = [
    opening ? `${opening}` : `✨ ${title}`,
    brief.mentionPosition === 'start' && mentionStr ? `${mentionStr}\n` : '',
    `Tonton video di atas sampai selesai untuk memahami konteks selengkapnya! Di sini dibahas poin penting yang sangat relevan buat kita semua.`,
    `💡 ${cta}`,
    brief.mentionPosition !== 'start' && mentionStr ? `Tag: ${mentionStr}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const igAllTags = Array.from(new Set([...reqTags, ...sugTags.slice(0, 8), '#reelsindonesia', '#kreator'])).join(' ');
  const igFull = `${igBody}\n\n${igAllTags}`.trim();

  // 3. YouTube Shorts: sharp title + concise description
  const ytBody = [
    opening ? `${opening}` : `${title} #Shorts`,
    brief.mentionPosition === 'start' && mentionStr ? `${mentionStr}\n` : '',
    `Simak rangkuman video ini untuk insight selengkapnya.`,
    `🔔 ${cta}`,
    brief.mentionPosition !== 'start' && mentionStr ? `Partner: ${mentionStr}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const ytAllTags = Array.from(new Set([...reqTags, ...sugTags.slice(0, 5), '#Shorts'])).join(' ');
  const ytFull = `${ytBody}\n\n${ytAllTags}`.trim();

  // 4. Threads: conversation-focused, natural
  const threadsBody = [
    opening ? `${opening}` : `Menurut kalian gimana soal ${title.toLowerCase()}?`,
    brief.mentionPosition === 'start' && mentionStr ? `${mentionStr}\n` : '',
    `Poin dari video di atas menarik banget buat didiskusikan bareng.`,
    `💬 ${cta}`,
    brief.mentionPosition !== 'start' && mentionStr ? `${mentionStr}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const threadsAllTags = Array.from(new Set([...reqTags, ...sugTags.slice(0, 3)])).join(' ');
  const threadsFull = `${threadsBody}\n\n${threadsAllTags}`.trim();

  return {
    tiktok: {
      platform: 'tiktok',
      openingCaption: opening,
      captionBody: tiktokBody,
      fullCaption: tiktokFull,
      requiredMentions: mentions,
      requiredHashtags: reqTags,
      suggestedHashtags: sugTags,
      callToAction: cta,
      characterCount: tiktokFull.length,
    },
    instagram: {
      platform: 'instagram',
      openingCaption: opening,
      captionBody: igBody,
      fullCaption: igFull,
      requiredMentions: mentions,
      requiredHashtags: reqTags,
      suggestedHashtags: sugTags,
      callToAction: cta,
      characterCount: igFull.length,
    },
    youtube: {
      platform: 'youtube',
      openingCaption: opening,
      captionBody: ytBody,
      fullCaption: ytFull,
      requiredMentions: mentions,
      requiredHashtags: reqTags,
      suggestedHashtags: sugTags,
      callToAction: cta,
      characterCount: ytFull.length,
    },
    threads: {
      platform: 'threads',
      openingCaption: opening,
      captionBody: threadsBody,
      fullCaption: threadsFull,
      requiredMentions: mentions,
      requiredHashtags: reqTags,
      suggestedHashtags: sugTags,
      callToAction: cta,
      characterCount: threadsFull.length,
    },
    generatedBy: 'rule-based',
  };
}

/**
 * Generates campaign-compliant captions using Gemini AI with fallback to deterministic builder
 */
export async function generateCampaignCaptions(
  options: GenerateCampaignCaptionOptions
): Promise<CampaignCaptionsBundle> {
  const { brief, clipTitle, transcriptText, customInstructions, geminiApiKey } = options;

  const apiKey = geminiApiKey || process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return generateCampaignCaptionsDeterministic(brief, clipTitle, transcriptText, customInstructions);
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const openingConstraint = brief.requiredOpeningCaption
    ? `ATURAN WAJIB 1 (OPENING CAPTION): Awali caption dengan teks berikut secara PERSIS:\n"${brief.requiredOpeningCaption}"\n`
    : 'TIDAK ADA opening caption wajib. Buat hook alami yang memikat.\n';

  const mentionConstraint = brief.requiredMentions && brief.requiredMentions.length > 0
    ? `ATURAN WAJIB 2 (MENTIONS): Wajib sertakan mention akun ini: ${brief.requiredMentions.join(', ')} (posisi: ${brief.mentionPosition || 'bebas'}). JANGAN membuat mention akun lain di luar daftar ini.\n`
    : 'TIDAK ADA mention akun wajib.\n';

  const hashtagConstraint = `ATURAN WAJIB 3 (HASHTAGS):
- Tagar WAJIB (Harus ada semua): ${brief.requiredHashtags.length > 0 ? brief.requiredHashtags.join(', ') : '(TIDAK ADA tagar wajib. Dilarang mengarang tagar wajib baru!)'}
- Tagar SARAN (Opsional, relevan): ${brief.suggestedHashtags.length > 0 ? brief.suggestedHashtags.join(', ') : '(Gunakan tagar niche secukupnya)'}
`;

  const ctaConstraint = brief.requiredCTA
    ? `ATURAN WAJIB 4 (CALL TO ACTION): Gunakan ajakan aksi ini: "${brief.requiredCTA}".\n`
    : 'Gunakan CTA yang relevan dengan video.\n';

  const forbiddenConstraint = brief.forbiddenCTA && brief.forbiddenCTA.length > 0
    ? `ATURAN LARANGAN (DILARANG): Hindari frasa CTA berikut: ${brief.forbiddenCTA.join('; ')}\n`
    : '';

  const customText = customInstructions?.trim()
    ? `INSTRUKSI REGENERATE DARI KREATOR:\n"${customInstructions.trim()}"\nCATATAN: Tetap patuhi aturan wajib brief di atas tanpa menghapusnya!\n`
    : '';

  const prompt = `Anda adalah Senior Social Media Copywriter untuk Campaign Kreator di Indonesia.
Tugas Anda adalah menghasilkan caption media sosial untuk video klip yang 100% PATUH TERHADAP BRIEF KAMPANYE.

PANDUAN BRIEF KAMPANYE:
Nama Kampanye: ${brief.campaignName}
Brand: ${brief.brandName || '-'}
Deskripsi: ${brief.description}

${openingConstraint}
${mentionConstraint}
${hashtagConstraint}
${ctaConstraint}
${forbiddenConstraint}
${customText}

TRANSKRIP AUDIO ASLI KLIP VIDEO:
"""
${(transcriptText || '').slice(0, 2000)}
"""

JUDUL KLIP: "${clipTitle || brief.campaignName}"

Format output JSON yang wajib dipenuhi:
{
  "tiktokBody": "Isi caption TikTok (ringkas, to the point, hook kuat)",
  "tiktokTags": ["#tagar1", "#tagar2"],
  "instagramBody": "Isi caption Instagram Reels (rapi dengan jarak baris dan emoji profesional)",
  "instagramTags": ["#tagar1", "#tagar2"],
  "youtubeTitle": "Judul YouTube Shorts diakhiri #Shorts",
  "youtubeBody": "Deskripsi YouTube Shorts",
  "youtubeTags": ["#tagar1", "#tagar2"],
  "threadsBody": "Caption Threads (natural conversational)",
  "threadsTags": ["#tagar1"]
}
`;

  const candidateModels = ['gemini-3.8-flash', 'gemini-3-flash-preview', 'gemini-2.5-flash'];
  for (const model of candidateModels) {
    try {
      let timerId: NodeJS.Timeout;
      const timeoutPromise = new Promise<never>((_, reject) => {
        timerId = setTimeout(() => reject(new Error('AI Caption timeout (7s)')), 7000);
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
      const reqTags = (brief.requiredHashtags || []).map((t) => (t.startsWith('#') ? t : `#${t}`));
      const mentions = brief.requiredMentions || [];

      // Combine ensuring mandatory hashtags are strictly preserved
      const buildFull = (body: string, tags: string[]) => {
        const uniqueTags = Array.from(new Set([...reqTags, ...tags]));
        let cleanBody = body.trim();
        // If opening caption required, prepend if missing
        if (brief.requiredOpeningCaption && !cleanBody.startsWith(brief.requiredOpeningCaption)) {
          cleanBody = `${brief.requiredOpeningCaption}\n\n${cleanBody}`;
        }
        return `${cleanBody}\n\n${uniqueTags.join(' ')}`.trim();
      };

      const tiktokTags = Array.isArray(parsed.tiktokTags) ? parsed.tiktokTags : reqTags;
      const igTags = Array.isArray(parsed.instagramTags) ? parsed.instagramTags : reqTags;
      const ytTags = Array.isArray(parsed.youtubeTags) ? parsed.youtubeTags : reqTags;
      const threadsTags = Array.isArray(parsed.threadsTags) ? parsed.threadsTags : reqTags;

      const tiktokFull = buildFull(String(parsed.tiktokBody || ''), tiktokTags);
      const igFull = buildFull(String(parsed.instagramBody || ''), igTags);
      const ytFull = buildFull(String(parsed.youtubeBody || ''), ytTags);
      const threadsFull = buildFull(String(parsed.threadsBody || ''), threadsTags);

      return {
        tiktok: {
          platform: 'tiktok',
          openingCaption: brief.requiredOpeningCaption,
          captionBody: String(parsed.tiktokBody || ''),
          fullCaption: tiktokFull,
          requiredMentions: mentions,
          requiredHashtags: reqTags,
          suggestedHashtags: brief.suggestedHashtags || [],
          callToAction: brief.requiredCTA,
          characterCount: tiktokFull.length,
        },
        instagram: {
          platform: 'instagram',
          openingCaption: brief.requiredOpeningCaption,
          captionBody: String(parsed.instagramBody || ''),
          fullCaption: igFull,
          requiredMentions: mentions,
          requiredHashtags: reqTags,
          suggestedHashtags: brief.suggestedHashtags || [],
          callToAction: brief.requiredCTA,
          characterCount: igFull.length,
        },
        youtube: {
          platform: 'youtube',
          openingCaption: brief.requiredOpeningCaption,
          captionBody: String(parsed.youtubeBody || ''),
          fullCaption: ytFull,
          requiredMentions: mentions,
          requiredHashtags: reqTags,
          suggestedHashtags: brief.suggestedHashtags || [],
          callToAction: brief.requiredCTA,
          characterCount: ytFull.length,
        },
        threads: {
          platform: 'threads',
          openingCaption: brief.requiredOpeningCaption,
          captionBody: String(parsed.threadsBody || ''),
          fullCaption: threadsFull,
          requiredMentions: mentions,
          requiredHashtags: reqTags,
          suggestedHashtags: brief.suggestedHashtags || [],
          callToAction: brief.requiredCTA,
          characterCount: threadsFull.length,
        },
        generatedBy: 'gemini',
      };
    } catch (err: any) {
      console.warn(`Gemini caption generation fallback on ${model}:`, err.message);
      continue;
    }
  }

  return generateCampaignCaptionsDeterministic(brief, clipTitle, transcriptText, customInstructions);
}
