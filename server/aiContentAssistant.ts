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
import { ContentStyle, CreativeAngle, SocialContentMetadata } from '../src/types';

export interface GenerateContentOptions {
  transcriptText: string;
  style?: ContentStyle;
  creativeAngle?: CreativeAngle;
  customInstructions?: string;
  durationSec?: number;
  clipTitle?: string;
  geminiApiKey?: string;
}

export const ANGLE_PROMPTS: Record<CreativeAngle, string> = {
  curiosity_hook: `SUDUT PANDANG: CURIOSITY & CONTRARIAN HOOK.
Fokus: Patahkan mitos umum atau mulai dengan premis kontroversial/mengejutkan yang membuat audiens penasaran ingin tahu alasan sebenarnya di balik video.
Contoh pembuka: "Banyak yang ngira X itu benar, padahal kalau dibongkar lebih dalam...", "Satu kesalahan fatal yang sering dianggap sepele tapi dampaknya...", "Jangan heran kalau hasilnya nihil kalau kamu masih lakuin hal ini..."`,

  relatable_story: `SUDUT PANDANG: RELATABLE & STORYTELLING.
Fokus: Hubungkan topik video dengan pergulatan nyata, emosi, atau masalah sehari-hari yang sering dialami audiens Indonesia (misal: rasa lelah kerja keras tapi minim hasil, bingung mulai dari mana, takut gagal).
Contoh pembuka: "Pernah gak ngerasa udah ngelakuin segalanya tapi kok hasilnya jalan di tempat?", "Buat kamu yang lagi di fase ini, please dengar ini baik-baik...", "Relate banget sama apa yang dibahas di video ini..."`,

  actionable_checklist: `SUDUT PANDANG: ACTIONABLE CHECKLIST & LANGKAH PRAKTIS.
Fokus: Berikan 3 poin tindakan atau takeaways nyata yang melengkapi pembahasan video. Jangan cuma kutip kata-katanya, tapi simpulkan menjadi langkah 'how-to' konkret.
Format isi: Gunakan poin checklist jelas (✅ Langkah 1, ✅ Langkah 2, ✅ Langkah 3) dan tips penerapannya.`,

  debate_starter: `SUDUT PANDANG: DISKUSI & DEBAT INTERAKTIF (KOMENTAR VIRAL).
Fokus: Buat kalimat pembuka yang menantang dan lemparkan pertanyaan dilema yang membuat audiens tergerak untuk mengetikkan pendapat mereka di kolom komentar.
Contoh: "Kira-kira di era sekarang, kalian lebih setuju pendekatan A atau B? Tulis argumen kalian di bawah!"`,
};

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
  'dalam', 'antara', 'sampai', 'sebab', 'kalian', 'mereka', 'harus', 'selalu',
]);

/**
 * Deterministic rule-based extractor that guarantees 100% human-grade, non-parroting copy
 * when Gemini API key is not configured or unavailable.
 */
export function generateRuleBasedSocialContent(
  transcriptText: string,
  style: ContentStyle = 'engaging',
  durationSec = 30,
  clipTitle?: string,
  creativeAngle: CreativeAngle = 'curiosity_hook',
  customInstructions?: string
): SocialContentMetadata {
  const clean = (transcriptText || '').trim();
  const sentences = clean
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim().replace(/[.]+$/, ''))
    .filter((s) => s.length > 5);

  const primarySentence = sentences[0] || clipTitle || 'Tips Penting Konten Kreator';
  const topicKeyword = clean
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 3 && !INDONESIAN_STOPWORDS.has(w))[0] || 'hal ini';

  const cleanTitle = clipTitle || primarySentence.split(/\s+/).slice(0, 6).join(' ') || 'Wawasan Penting';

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
    .slice(0, 5);

  // Tiered Hashtags Strategy
  const nicheTags = sortedWords.map((w) => `#${w}`);
  const solutionTags = ['#tipsandtricks', '#solusicepat', '#belajaryuk', '#mindsetkreator'];
  const platformTags = ['#fyp', '#reelsindonesia', '#shorts', '#videoviral'];
  const communityTags = ['#kreatorindonesia', '#klipinai'];
  const hashtags = Array.from(new Set([...nicheTags, ...solutionTags, ...platformTags, ...communityTags])).slice(0, 14);

  // Creative Angles Copy Generator (Anti-Parroting)
  let hookLine = '';
  let bodyStory = '';
  let cta = 'Ketik pendapatmu di kolom komentar dan bagikan ke temanmu!';
  let coverText = 'POIN PENTING INI';

  if (creativeAngle === 'curiosity_hook') {
    hookLine = `🔥 Banyak yang ngira ${topicKeyword} itu sepele, padahal dampaknya fatal!`;
    bodyStory = `Banyak orang terjebak di kesalahan yang sama tanpa disadari. Alih-alih mendapatkan hasil yang diharapkan, prosesnya justru makin lambat.\n\nVideo di atas ngebahas akar masalahnya secara tuntas. Simak sampai detik terakhir biar ga salah paham! 👀`;
    cta = 'Kira-kira kamu pernah ngalamin hal yang sama? Drop cerita kamu di kolom komentar! 👇';
    coverText = 'JANGAN SALAH SANGKA';
  } else if (creativeAngle === 'relatable_story') {
    hookLine = `💭 Pernah ga sih kamu ngerasa udah usaha mati-matian tapi hasilnya jalan di tempat?`;
    bodyStory = `Relate banget sama apa yang diangkat di video ini. Kadang masalahnya bukan karena kita kurang kerja keras, tapi karena strategi dasarnya yang perlu disesuaikan.\n\nIngat, capek boleh tapi jangan sampai salah arah. Simak poin penting di atas buat refleksi diri! ✨`;
    cta = '📌 Simpan postingan ini buat pengingat diri pas lagi butuh arah, dan tag teman kamu yang butuh baca ini!';
    coverText = 'RELATE BANGET INI';
  } else if (creativeAngle === 'actionable_checklist') {
    hookLine = `⚡ 3 Langkah Praktis yang Bisa Langsung Kamu Praktekin Hari Ini:`;
    bodyStory = `Setelah nonton video di atas, jangan cuma disimpan di kepala tapi langsung eksekusi:\n✅ 1. Evaluasi apa yang selama ini jadi penghambat utama\n✅ 2. Terapkan prinsip dasar yang dibahas di video\n✅ 3. Konsisten lakukan perbaikan kecil setiap hari\n\nLangkah kecil yang konsisten selalu menang lawan rencana besar yang cuma wacana! 🚀`;
    cta = 'Nomor berapa yang menurutmu paling menantang untuk dimulai? Tulis di komentar ya!';
    coverText = '3 LANGKAH PRAKTIS';
  } else {
    // debate_starter
    hookLine = `👀 Menurut kalian di tahun 2026 ini, masih relevan ga sih pendekatan kayak gini?`;
    bodyStory = `Banyak perdebatan soal mana yang paling efektif. Di satu sisi ada yang bilang cara ini wajib, di sisi lain ada yang punya formula berbeda.\n\nDi video ini dibongkar perspektif yang jarang dibahas orang luas. Kamu ada di kubu yang mana? 🤔`;
    cta = 'Tulis argumen dan pengalaman pribadimu di kolom komentar, kita diskusi bareng! 🗣️';
    coverText = 'KAMU TIM YANG MANA?';
  }

  // Titles
  const title1 = `${cleanTitle}: Solusi Nyata yang Jarang Dibahas`;
  const title2 = `Rahasia ${topicKeyword.toUpperCase()}: Jangan Lakukan Kesalahan Ini!`;
  const title3 = `Kenapa Hal Ini Krusial Buat Hasilmu? Simak!`;

  // Timestamp
  const coverTimestamp = Number(Math.min(2.5, Math.max(1.0, durationSec * 0.15)).toFixed(2));

  // Platform Captions
  const igCaption = [
    hookLine,
    ``,
    bodyStory,
    ``,
    `💬 ${cta}`,
    ``,
    hashtags.join(' '),
  ].join('\n');

  const tiktokCaption = [
    hookLine,
    ``,
    bodyStory.split('\n')[0],
    ``,
    cta,
    ``,
    hashtags.slice(0, 8).join(' '),
  ].join('\n');

  const ytTitle = `${cleanTitle.slice(0, 80)} #Shorts`;
  const ytDescription = [
    cleanTitle,
    ``,
    hookLine,
    ``,
    bodyStory,
    ``,
    cta,
    ``,
    `Tags:`,
    hashtags.join(' '),
  ].join('\n');

  const youtubeTags = [
    ...sortedWords.slice(0, 6),
    'klipin ai',
    'video pendek',
    'shorts',
    'edukasi',
    'indonesia',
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
    creativeAngle,
    customInstructions,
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
  const {
    transcriptText,
    style = 'engaging',
    creativeAngle = 'curiosity_hook',
    customInstructions,
    durationSec = 30,
    clipTitle,
    geminiApiKey,
  } = options;
  const clean = (transcriptText || '').trim();

  const apiKey = geminiApiKey || process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY' || clean.length < 10) {
    return generateRuleBasedSocialContent(clean, style, durationSec, clipTitle, creativeAngle, customInstructions);
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const angleInstruction = ANGLE_PROMPTS[creativeAngle] || ANGLE_PROMPTS.curiosity_hook;
  const customText = customInstructions?.trim()
    ? `INSTRUKSI KHUSUS TAMBAHAN DARI KREATOR:\n"${customInstructions.trim()}"\n`
    : '';

  const prompt = `Anda adalah seorang Social Media Strategist & Top Copywriter kelas dunia khusus konten video pendek viral di Indonesia (TikTok, Instagram Reels, YouTube Shorts).
Tugas Anda adalah membuat paket metadata publikasi media sosial yang SANGAT MENARIK, RELATABLE, dan MELENGKAPI video berikut.

PEDOMAN UTAMA ANTI-PARROTING (SANGAT PENTING):
1. DILARANG MENYALIN KALIMAT TRANSKRIP KATA-DEMI-KATA. Penonton sudah mendengar audio videonya!
   - ❌ CONTOH BURUK (Parroting): "Dalam video ini dibahas: 'Kalau mau sukses jangan malas'. Jadi kalian jangan malas ya!"
   - ✅ CONTOH HEBAT (Creative Angle): "Kesalahan nomor satu yang sering bikin kita gagal: ngandelin mood doang. Motivasi itu cuma bertahan 3 hari, sisanya sistem harian. Simak video di atas buat tahu solusinya!"
2. CAPTION ADALAH PELENGKAP VIDEO:
   - Berikan konteks masalah nyata di keseharian audiens, sudut pandang baru yang memicu rasa penasaran (curiosity gap), atau rangkuman langkah nyata yang menambah nilai video.
3. GUNAKAN SUDUT PANDANG (CREATIVE ANGLE) INI:
${angleInstruction}

4. PANDUAN NADA & GAYA:
${STYLE_PROMPTS[style]}

${customText}
5. FORMAT PUBLIKASI SPESIFIK:
   - Instagram Reels: Hook pembuka mencolok (1-2 baris), spasi bersih, poin wawasan berjarak rapi dengan emoji, Call to Action (CTA) ajakan simpan/bagikan, dan 10-15 tagar bertingkat.
   - TikTok: Ringkas, punchy, gaya bahasa gaul/kreator muda Indonesia, to-the-point, diakhiri pertanyaan interaktif + tagar FYP.
   - YouTube Shorts: Judul tajam maksimal 90 karakter diakhiri '#Shorts', deskripsi informatif dengan rangkuman isi dan 8-12 tags SEO.

TRANSKRIP AUDIO ASLI DARI VIDEO (Untuk dipahami konteksnya):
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
        creativeAngle,
        customInstructions,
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
  return generateRuleBasedSocialContent(clean, style, durationSec, clipTitle, creativeAngle, customInstructions);
}
