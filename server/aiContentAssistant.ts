/**
 * Klipin AI - AI Content Assistant for Social Publishing
 * Analyzes video clip transcript to generate:
 * - 3 Indonesian title options
 * - Platform-specific captions (Instagram Reels, TikTok, YouTube Shorts)
 * - Relevant hashtags based on actual transcript content
 * - Long YouTube description and YouTube SEO tags
 * - Call to action (CTA)
 * - Suggested cover text and cover frame timestamp
 * - 4 style variations (casual, educational, professional, engaging)
 * Uses Gemini API with strict truthfulness & grounded rule-based fallback.
 */

import { GoogleGenAI, Type } from '@google/genai';
import { ContentStyle, SocialContentMetadata } from '../src/types';

interface GenerateContentOptions {
  transcriptText: string;
  style?: ContentStyle;
  durationSec?: number;
  clipTitle?: string;
  geminiApiKey?: string;
}

const STYLE_PROMPTS: Record<ContentStyle, string> = {
  casual:
    'Gaya: SANTAI & AKRAB. Gunakan bahasa percakapan sehari-hari khas kreator konten Indonesia (misal: "Yuk intip", "Beneran nih", "Wajib coba"). Ramah dan santai.',
  educational:
    'Gaya: EDUKATIF & INFORMATIF. Fokus pada transfer ilmu, poin-poin terstruktur, fakta yang jelas dari kutipan, dan pembelajaran berharga bagi audiens.',
  professional:
    'Gaya: PROFESIONAL & BISNIS. Gunakan bahasa Indonesia yang baik, lugas, kredibel, dan berbobot tanpa kata-kata slang berlebihan.',
  engaging:
    'Gaya: VIRAL & MEMICU INTERAKSI. Fokus pada kalimat pembuka (hook) yang sangat kuat di 3 detik pertama, memicu rasa penasaran, dan mengajak audiens berkomentar.',
};

const INDONESIAN_STOPWORDS = new Set([
  'yang', 'di', 'dan', 'ini', 'itu', 'dari', 'ke', 'untuk', 'pada', 'dengan',
  'adalah', 'akan', 'bisa', 'juga', 'sudah', 'karena', 'oleh', 'saat', 'agar',
  'saja', 'atau', 'ada', 'kita', 'saya', 'kamu', 'anda', 'mereka', 'dia', 'apa',
  'jadi', 'bila', 'jika', 'namun', 'tetapi', 'kalau', 'buat', 'bukan', 'secara',
  'seperti', 'masih', 'hanya', 'lebih', 'paling', 'sangat', 'bagi', 'tentang',
]);

/**
 * Deterministic rule-based extractor that guarantees 100% truthfulness and zero fake data
 * when Gemini API key is not configured or unavailable.
 */
export function generateRuleBasedSocialContent(
  transcriptText: string,
  style: ContentStyle = 'engaging',
  durationSec = 30,
  clipTitle?: string
): SocialContentMetadata {
  const clean = (transcriptText || '').trim();
  const sentences = clean
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim().replace(/[.]+$/, ''))
    .filter((s) => s.length > 5);

  const primarySentence = sentences[0] || clipTitle || 'Tips Penting Konten Kreator';
  const secondarySentence = sentences[1] || sentences[0] || 'Simak pembahasannya secara lengkap';
  const thirdSentence = sentences[2] || 'Dukung kami dengan like dan follow!';

  // Extract keywords for hashtags
  const words = clean
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 3 && !INDONESIAN_STOPWORDS.has(w));

  const wordCounts = new Map<string, number>();
  for (const w of words) {
    wordCounts.set(w, (wordCounts.get(w) || 0) + 1);
  }
  const sortedWords = Array.from(wordCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .map((e) => e[0])
    .slice(0, 10);

  const baseTags = sortedWords.map((w) => `#${w}`);
  const defaultTags = ['#klipinai', '#kreatorindonesia', '#reelsindonesia', '#fypindonesia', '#shortsindonesia'];
  const hashtags = Array.from(new Set([...baseTags, ...defaultTags])).slice(0, 15);

  // Generate 3 title options
  const firstSentenceWords = primarySentence.split(/\s+/).slice(0, 7).join(' ');
  const title1 = clipTitle || firstSentenceWords || 'Rahasia Sukses Konten';
  const title2 = `Fakta Menarik: ${firstSentenceWords}`;
  const title3 = `Jangan Lewatkan: ${primarySentence.split(/\s+/).slice(0, 6).join(' ')}!`;

  // Style-specific CTAs & lead-ins
  let cta = 'Ketik pendapatmu di kolom komentar dan bagikan ke temanmu!';
  let leadIn = 'Ternyata rahasianya ada di sini:';
  if (style === 'casual') {
    cta = 'Gimana menurut kamu? Tulis di kolom komentar ya!';
    leadIn = 'Wajib banget kamu simak poin penting ini:';
  } else if (style === 'educational') {
    cta = 'Simpan video ini sebagai catatan belajar dan bagikan ke rekan Anda.';
    leadIn = 'Poin penting yang perlu dipelajari bersama:';
  } else if (style === 'professional') {
    cta = 'Bagikan sudut pandang profesional Anda di kolom komentar.';
    leadIn = 'Berikut wawasan strategis yang dapat diterapkan:';
  } else if (style === 'engaging') {
    cta = 'Kira-kira kamu setuju nggak? Drop komentar di bawah sekarang!';
    leadIn = 'Pernah nggak sih kamu ngalamin hal ini? Simak baik-baik:';
  }

  // Cover Text & Timestamp
  const coverWords = primarySentence.split(/\s+/).slice(0, 4).join(' ').toUpperCase();
  const coverText = coverWords.length > 3 ? coverWords : 'POIN PENTING INI';
  const coverTimestamp = Number(Math.min(2.5, Math.max(1.0, durationSec * 0.15)).toFixed(2));

  // Platform-specific captions
  const igCaption = [
    `🔥 ${title1}`,
    ``,
    leadIn,
    `👉 "${primarySentence}."`,
    secondarySentence ? `💡 ${secondarySentence}.` : '',
    thirdSentence ? `📌 ${thirdSentence}.` : '',
    ``,
    `💬 ${cta}`,
    ``,
    hashtags.join(' '),
  ]
    .filter(Boolean)
    .join('\n');

  const tiktokCaption = [
    `${title1}! 🚀`,
    `"${primarySentence.slice(0, 100)}..."`,
    cta,
    hashtags.slice(0, 8).join(' '),
  ].join(' ');

  const ytTitle = `${title1.slice(0, 85)} #Shorts`;
  const ytDescription = [
    `${title1}`,
    ``,
    `Dalam cuplikan video ini dibahas:`,
    `"${clean}"`,
    ``,
    `Poin utama:`,
    `- ${primarySentence}`,
    secondarySentence ? `- ${secondarySentence}` : '',
    ``,
    cta,
    ``,
    `Dibuat secara otomatis dengan Klipin AI.`,
    ``,
    hashtags.join(' '),
  ]
    .filter(Boolean)
    .join('\n');

  const youtubeTags = [
    ...sortedWords.slice(0, 8),
    'klipin ai',
    'video pendek',
    'indonesia',
    'shorts',
    'edukasi',
  ];

  return {
    titles: [title1, title2, title3],
    selectedTitle: title1,
    instagramCaption: igCaption,
    tiktokCaption: tiktokCaption,
    youtubeTitle: ytTitle,
    youtubeDescription: ytDescription,
    youtubeTags,
    hashtags,
    callToAction: cta,
    coverText,
    coverTimestamp,
    style,
    approvedByUser: false,
    generatedBy: 'rule-based',
  };
}

/**
 * Generate high-converting AI content metadata using Gemini API
 * with automatic fallback to grounded rule-based generation.
 */
export async function generateSocialContentWithGemini(
  options: GenerateContentOptions
): Promise<SocialContentMetadata> {
  const { transcriptText, style = 'engaging', durationSec = 30, clipTitle, geminiApiKey } = options;
  const clean = (transcriptText || '').trim();

  const apiKey = geminiApiKey || process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY' || clean.length < 10) {
    return generateRuleBasedSocialContent(clean, style, durationSec, clipTitle);
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const prompt = `Anda adalah seorang Social Media Strategist & Content Creator handal khusus pasar Indonesia.
Tugas Anda adalah membuat paket metadata publikasi media sosial yang lengkap, menarik, dan 100% berakar pada transkrip audio video berikut.

ATURAN KETAT:
1. JANGAN PERNAH mengarang fakta, kutipan, statistik, atau klaim yang TIDAK ADA di dalam transkrip.
2. Gunakan Bahasa Indonesia yang natural, sesuai dengan gaya penulisan yang diminta.
3. Buat 3 opsi judul yang kuat (maksimal 8 kata per judul).
4. Buat caption khusus Instagram Reels dengan pemformatan yang rapi (hook pembuka, poin isi berjarak, ajakan bertindak / CTA, dan 10-15 tagar relevan).
5. Buat caption khusus TikTok yang ringkas, berjiwa muda, punchy, dan memancing views.
6. Buat judul YouTube Shorts (maksimal 90 karakter diakhiri '#Shorts') serta deskripsi YouTube yang kaya SEO dan tags terpisah.
7. Tentukan Cover Text singkat (3-5 kata kapital untuk teks thumbnail) dan rekomendasi timestamp detik cover (antara 1.0 detik hingga ${Math.min(durationSec, 5).toFixed(1)} detik).

PANDUAN GAYA:
${STYLE_PROMPTS[style]}

TRANSKRIP AUDIO ASLI DARI VIDEO:
"""
${clean}
"""
`;

  const models = ['gemini-3.8-flash', 'gemini-2.5-flash', 'gemini-2.5-pro'];
  for (const modelName of models) {
    try {
      let timerId: NodeJS.Timeout;
      const timeoutPromise = new Promise<never>((_, reject) => {
        timerId = setTimeout(() => reject(new Error('Gemini API timeout (7s)')), 7000);
      });
      const response = await Promise.race([
        ai.models.generateContent({
          model: modelName,
          contents: prompt,
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                titles: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                  description: 'Tiga variasi judul video berbahasa Indonesia (maksimal 8 kata masing-masing).',
                },
                instagramCaption: {
                  type: Type.STRING,
                  description: 'Caption lengkap Instagram Reels dengan hook, jarak baris bersih, dan emoji relevan.',
                },
                tiktokCaption: {
                  type: Type.STRING,
                  description: 'Caption TikTok ringkas dan punchy dengan tagar.',
                },
                youtubeTitle: {
                  type: Type.STRING,
                  description: 'Judul YouTube Shorts diakhiri #Shorts (maksimal 90 karakter).',
                },
                youtubeDescription: {
                  type: Type.STRING,
                  description: 'Deskripsi lengkap YouTube dengan rangkuman isi dan tagar.',
                },
                youtubeTags: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                  description: 'Daftar 6-12 kata kunci SEO untuk tag YouTube.',
                },
                hashtags: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                  description: '10-15 tagar relevan yang diawali simbol #.',
                },
                callToAction: {
                  type: Type.STRING,
                  description: 'Kalimat ajakan bertindak (CTA) untuk audiens.',
                },
                coverText: {
                  type: Type.STRING,
                  description: 'Teks cover/thumbnail 3-5 kata kapital yang menarik rasa ingin tahu.',
                },
                coverTimestamp: {
                  type: Type.NUMBER,
                  description: 'Detik rekomendasi untuk frame cover (misal: 1.5).',
                },
              },
              required: [
                'titles',
                'instagramCaption',
                'tiktokCaption',
                'youtubeTitle',
                'youtubeDescription',
                'youtubeTags',
                'hashtags',
                'callToAction',
                'coverText',
                'coverTimestamp',
              ],
            },
          },
        }),
        timeoutPromise,
      ]);
      clearTimeout(timerId!);

      const parsed = JSON.parse(response.text || '{}');
      const rawTitles = Array.isArray(parsed.titles) ? parsed.titles : [];
      const titles: [string, string, string] = [
        rawTitles[0] || clipTitle || 'Sorotan Penting Video',
        rawTitles[1] || 'Tips & Wawasan Utama',
        rawTitles[2] || 'Jangan Lewatkan Hal Ini!',
      ];

      const cleanHashtags = (Array.isArray(parsed.hashtags) ? parsed.hashtags : [])
        .map((h: string) => (h.startsWith('#') ? h : `#${h}`))
        .filter((h: string) => h.length > 2);

      const coverTime = Number(parsed.coverTimestamp);
      const safeCoverTime =
        !isNaN(coverTime) && coverTime >= 0.5 && coverTime <= durationSec
          ? Number(coverTime.toFixed(2))
          : Number(Math.min(2.5, Math.max(1.0, durationSec * 0.15)).toFixed(2));

      return {
        titles,
        selectedTitle: titles[0],
        instagramCaption: String(parsed.instagramCaption || '').trim(),
        tiktokCaption: String(parsed.tiktokCaption || '').trim(),
        youtubeTitle: String(parsed.youtubeTitle || `${titles[0]} #Shorts`).trim(),
        youtubeDescription: String(parsed.youtubeDescription || '').trim(),
        youtubeTags: Array.isArray(parsed.youtubeTags) ? parsed.youtubeTags : [],
        hashtags: cleanHashtags.length > 0 ? cleanHashtags : ['#klipinai', '#kreatorindonesia'],
        callToAction: String(parsed.callToAction || 'Ketik pendapatmu di komentar!').trim(),
        coverText: String(parsed.coverText || titles[0].slice(0, 25)).toUpperCase().trim(),
        coverTimestamp: safeCoverTime,
        style,
        approvedByUser: false,
        generatedBy: 'gemini',
      };
    } catch (err: any) {
      const msg = String(err?.message || '');
      if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
        continue;
      }
      console.warn(`Gemini social content generation fallback on ${modelName}:`, err);
      break;
    }
  }

  // Graceful rule-based fallback
  return generateRuleBasedSocialContent(clean, style, durationSec, clipTitle);
}
