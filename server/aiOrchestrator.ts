/**
 * Klipin AI - Unified AI Orchestrator Engine
 * Interprets natural language user instructions, aligns them with Campaign Briefs
 * and actual video transcripts/timestamps, generates schema-validated Action Plans,
 * and executes concrete changes across the Klipin AI pipeline with full context integrity.
 */

import {
  Project,
  ClipCandidate,
  AspectRatio,
  CropMode,
  SubtitlePresetId,
  CampaignBrief,
} from '../src/types';
import { SUBTITLE_PRESETS } from '../src/data/demoData';
import { aiRegistry } from './aiProviderRegistry';
import { generateAndRepairCampaignCaptions } from './campaignCaptionGenerator';
import { evaluateClipCompliance } from './campaignCompliance';
import { logger } from './config';

export type OrchestratorActionType =
  | 'SET_ASPECT_RATIO'
  | 'SET_LAYOUT_MODE'
  | 'SET_SUBTITLE_PRESET'
  | 'SELECT_HOOK'
  | 'TRIM_CLIP_RANGE'
  | 'GENERATE_CAMPAIGN_CAPTIONS'
  | 'RUN_COMPLIANCE_AUDIT'
  | 'TRIGGER_RENDER';

export interface OrchestratorAction {
  id: string;
  type: OrchestratorActionType;
  title: string;
  reasoning: string;
  payload: Record<string, any>;
  isRiskyOrDestructive: boolean;
  requiresConfirmation: boolean;
}

export interface OrchestratorPlan {
  id: string;
  projectId: string;
  clipId?: string;
  userPrompt: string;
  intentSummary: string;
  confidenceScore: number;
  actions: OrchestratorAction[];
  clarificationsOrConflicts: string[];
  requiresUserConfirmation: boolean;
  estimatedCost: 'FREE' | 'PAID';
  providerUsed: string;
  modelUsed: string;
  createdAt: string;
}

export interface OrchestratorContextMemory {
  lastPrompt?: string;
  recentActions: string[];
  userPreferences: {
    favoritePlatform?: string;
    preferredRatio?: AspectRatio;
    preferredSubtitlePreset?: SubtitlePresetId;
    preferredCropMode?: CropMode;
  };
  campaignBriefPinned?: string;
  updatedAt: string;
}

export interface PlanGenerationOptions {
  userPrompt?: string;
  prompt?: string;
  project: Project;
  activeClipId?: string;
  activeClip?: ClipCandidate;
  brief?: CampaignBrief;
  freeOnly?: boolean;
  preferredProvider?: string;
  registry?: any;
}

/**
 * Deterministic rule-based orchestrator planner (resilient offline fallback)
 */
export function buildDeterministicOrchestratorPlan(
  userPrompt: string,
  project: Project,
  activeClipId?: string
): OrchestratorPlan {
  const promptLower = (userPrompt || '').toLowerCase();
  const targetClip = project.clips.find((c) => c.id === activeClipId) || project.clips[0];
  const brief: CampaignBrief | undefined = project.campaignBriefSnapshot?.brief;

  const actions: OrchestratorAction[] = [];
  const conflicts: string[] = [];

  // 1. Aspect Ratio Detection
  if (promptLower.includes('4:5') || promptLower.includes('portrait feed') || promptLower.includes('feed ig')) {
    actions.push({
      id: `act_${actions.length + 1}`,
      type: 'SET_ASPECT_RATIO',
      title: 'Ubah Rasio Aspek ke 4:5 (Portrait Feed)',
      reasoning: 'Diminta secara eksplisit untuk format feed Instagram portrait.',
      payload: { aspectRatio: '4:5' },
      isRiskyOrDestructive: false,
      requiresConfirmation: false,
    });
  } else if (promptLower.includes('tiktok') || promptLower.includes('reels') || promptLower.includes('shorts') || promptLower.includes('9:16') || promptLower.includes('vertikal')) {
    actions.push({
      id: `act_${actions.length + 1}`,
      type: 'SET_ASPECT_RATIO',
      title: 'Ubah Rasio Aspek ke 9:16 (Vertikal)',
      reasoning: 'Sesuai untuk platform video pendek (TikTok, Reels, Shorts).',
      payload: { aspectRatio: '9:16' },
      isRiskyOrDestructive: false,
      requiresConfirmation: false,
    });
  } else if (promptLower.includes('1:1') || promptLower.includes('persegi') || promptLower.includes('square')) {
    actions.push({
      id: `act_${actions.length + 1}`,
      type: 'SET_ASPECT_RATIO',
      title: 'Ubah Rasio Aspek ke 1:1 (Persegi)',
      reasoning: 'Format persegi sesuai permintaan instruksi.',
      payload: { aspectRatio: '1:1' },
      isRiskyOrDestructive: false,
      requiresConfirmation: false,
    });
  }

  // 2. Layout Mode Detection
  if (promptLower.includes('blur') || promptLower.includes('latar buram')) {
    actions.push({
      id: `act_${actions.length + 1}`,
      type: 'SET_LAYOUT_MODE',
      title: 'Terapkan Layout Blur Background',
      reasoning: 'Menampilkan video asli dengan latar belakang dinamis yang diburamkan.',
      payload: { cropMode: 'blur_background' },
      isRiskyOrDestructive: false,
      requiresConfirmation: false,
    });
  } else if (promptLower.includes('center crop') || promptLower.includes('potong tengah')) {
    actions.push({
      id: `act_${actions.length + 1}`,
      type: 'SET_LAYOUT_MODE',
      title: 'Terapkan Layout Center Crop',
      reasoning: 'Memfokuskan frame video tepat di tengah layar penuh.',
      payload: { cropMode: 'center_crop' },
      isRiskyOrDestructive: false,
      requiresConfirmation: false,
    });
  } else if (promptLower.includes('split') || promptLower.includes('bagi layar')) {
    actions.push({
      id: `act_${actions.length + 1}`,
      type: 'SET_LAYOUT_MODE',
      title: 'Terapkan Layout Split Screen',
      reasoning: 'Membagi frame menjadi 2 bidang atas dan bawah.',
      payload: { cropMode: 'split_screen' },
      isRiskyOrDestructive: false,
      requiresConfirmation: false,
    });
  } else if (promptLower.includes('fit') || promptLower.includes('bars') || promptLower.includes('hitam')) {
    actions.push({
      id: `act_${actions.length + 1}`,
      type: 'SET_LAYOUT_MODE',
      title: 'Terapkan Layout Fit Bars (Letterbox)',
      reasoning: 'Mempertahankan seluruh video asli dengan bar hitam di tepi.',
      payload: { cropMode: 'fit_bars' },
      isRiskyOrDestructive: false,
      requiresConfirmation: false,
    });
  }

  // 3. Subtitle Preset Detection
  if (promptLower.includes('lime') || promptLower.includes('karaoke') || promptLower.includes('hijau')) {
    actions.push({
      id: `act_${actions.length + 1}`,
      type: 'SET_SUBTITLE_PRESET',
      title: 'Gunakan Subtitle Preset Electric Lime',
      reasoning: 'Teks karaoke dengan highlight warna hijau lime khas Klipin AI.',
      payload: { presetId: 'electric_lime' },
      isRiskyOrDestructive: false,
      requiresConfirmation: false,
    });
  } else if (promptLower.includes('kuning') || promptLower.includes('yellow') || promptLower.includes('cyber')) {
    actions.push({
      id: `act_${actions.length + 1}`,
      type: 'SET_SUBTITLE_PRESET',
      title: 'Gunakan Subtitle Preset Cyber Yellow',
      reasoning: 'Teks dengan highlight kuning tebal kontras tinggi.',
      payload: { presetId: 'cyber_yellow' },
      isRiskyOrDestructive: false,
      requiresConfirmation: false,
    });
  } else if (promptLower.includes('corporate') || promptLower.includes('formal') || promptLower.includes('bersih')) {
    actions.push({
      id: `act_${actions.length + 1}`,
      type: 'SET_SUBTITLE_PRESET',
      title: 'Gunakan Subtitle Preset Clean Corporate',
      reasoning: 'Teks subtitle bergaya formal dan elegan tanpa efek berlebih.',
      payload: { presetId: 'clean_corporate' },
      isRiskyOrDestructive: false,
      requiresConfirmation: false,
    });
  }

  // 4. Hook Selection from Available Candidates
  if (targetClip?.hookCandidates && targetClip.hookCandidates.length > 0) {
    const matchedCandidate = targetClip.hookCandidates.find((c) => {
      const cleanId = c.id.toLowerCase().replace(/[^a-z0-9]/g, '');
      const cleanPrompt = promptLower.replace(/[^a-z0-9]/g, '');
      return cleanPrompt.includes(cleanId) || [c.line1, c.line2, c.line3].some((l) => l && promptLower.includes(l.toLowerCase()));
    });

    if (matchedCandidate) {
      const displayLine = matchedCandidate.line2 || matchedCandidate.line1 || matchedCandidate.id;
      actions.push({
        id: `act_${actions.length + 1}`,
        type: 'SELECT_HOOK',
        title: `Pilih Hook: "${displayLine}"`,
        reasoning: `Dipilih sesuai instruksi eksplisit memilih kandidat hook ${matchedCandidate.id}.`,
        payload: { hookId: matchedCandidate.id, startTime: matchedCandidate.startTime || 0 },
        isRiskyOrDestructive: false,
        requiresConfirmation: false,
      });
    } else if (promptLower.includes('hook b') || promptLower.includes('kandidat 2') || promptLower.includes('opsi 2')) {
      const candB = targetClip.hookCandidates[1] || targetClip.hookCandidates[0];
      const displayLine = candB.line2 || candB.line1 || candB.id;
      actions.push({
        id: `act_${actions.length + 1}`,
        type: 'SELECT_HOOK',
        title: `Pilih Hook: "${displayLine}"`,
        reasoning: 'Dipilih sesuai instruksi eksplisit memilih kandidat hook kedua.',
        payload: { hookId: candB.id, startTime: candB.startTime || 0 },
        isRiskyOrDestructive: false,
        requiresConfirmation: false,
      });
    } else if (promptLower.includes('hook a') || promptLower.includes('kandidat 1') || promptLower.includes('opsi 1') || promptLower.includes('hook pertama')) {
      const candA = targetClip.hookCandidates[0];
      const displayLine = candA.line2 || candA.line1 || candA.id;
      actions.push({
        id: `act_${actions.length + 1}`,
        type: 'SELECT_HOOK',
        title: `Pilih Hook: "${displayLine}"`,
        reasoning: 'Dipilih sesuai instruksi eksplisit memilih kandidat hook pertama.',
        payload: { hookId: candA.id, startTime: candA.startTime || 0 },
        isRiskyOrDestructive: false,
        requiresConfirmation: false,
      });
    }
  }

  // Trim Range (e.g. "potong dari detik 10 sampai 35" or "durasi 10 ke 35" or "potong klip dari detik 10 sampai 35")
  const trimMatch = promptLower.match(/(?:potong|trim|durasi|rentang).*?(?:dari\s+)?(?:detik\s+)?(\d+(?:\.\d+)?)\s*(?:sampai|ke|-)\s*(?:detik\s+)?(\d+(?:\.\d+)?)/i);
  if (trimMatch) {
    const start = parseFloat(trimMatch[1]);
    const end = parseFloat(trimMatch[2]);
    if (!isNaN(start) && !isNaN(end) && end > start) {
      actions.push({
        id: `act_${actions.length + 1}`,
        type: 'TRIM_CLIP_RANGE',
        title: `Atur Rentang Klip: ${start}s - ${end}s`,
        reasoning: `Memotong durasi klip menjadi ${end - start} detik sesuai instruksi.`,
        payload: { startTime: start, endTime: end },
        isRiskyOrDestructive: false,
        requiresConfirmation: false,
      });
    }
  }

  // 5. Campaign Caption Generation
  if (promptLower.includes('caption') || promptLower.includes('tagar') || promptLower.includes('brief') || brief) {
    actions.push({
      id: `act_${actions.length + 1}`,
      type: 'GENERATE_CAMPAIGN_CAPTIONS',
      title: 'Buat & Verifikasi Caption Patuh Campaign Brief',
      reasoning: 'Menghasilkan caption dengan opening hook, mention resmi, dan tagar wajib.',
      payload: {
        customInstructions: userPrompt,
        platform: 'tiktok',
      },
      isRiskyOrDestructive: false,
      requiresConfirmation: false,
    });

    actions.push({
      id: `act_${actions.length + 1}`,
      type: 'RUN_COMPLIANCE_AUDIT',
      title: 'Jalankan Audit Kepatuhan Konten',
      reasoning: 'Memverifikasi klip dan teks caption terhadap aturan wajib campaign.',
      payload: {},
      isRiskyOrDestructive: false,
      requiresConfirmation: false,
    });
  }

  // 6. Trigger Render (Requires explicit user confirmation)
  if (promptLower.includes('render') || promptLower.includes('ekspor') || promptLower.includes('selesaikan video')) {
    actions.push({
      id: `act_${actions.length + 1}`,
      type: 'TRIGGER_RENDER',
      title: 'Mulai Encoding & Render Klip Final',
      reasoning: 'Tindakan encoding video menggunakan FFmpeg nyata di server.',
      payload: { clipId: targetClip?.id },
      isRiskyOrDestructive: true,
      requiresConfirmation: true,
    });
  }

  // Check conflicts with campaign brief
  if (brief) {
    if (brief.maximumDurationSeconds && targetClip && targetClip.duration > brief.maximumDurationSeconds) {
      conflicts.push(`Durasi klip saat ini (${targetClip.duration.toFixed(1)}s) melebihi batas maksimal brief (${brief.maximumDurationSeconds}s). Disarankan trimming durasi.`);
    }
  }

  return {
    id: `plan_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    projectId: project.id,
    clipId: targetClip?.id,
    userPrompt,
    intentSummary: `Mengonfigurasi video berdasarkan instruksi: "${userPrompt.slice(0, 100)}"`,
    confidenceScore: 0.95,
    actions,
    clarificationsOrConflicts: conflicts,
    requiresUserConfirmation: actions.some((a) => a.requiresConfirmation),
    estimatedCost: 'FREE',
    providerUsed: 'rule-based-orchestrator',
    modelUsed: 'deterministic-planner',
    createdAt: new Date().toISOString(),
  };
}

/**
 * Creates an intelligent Orchestrator Plan using Multi-Provider AI (Groq/OpenRouter/Gemini),
 * strictly falling back to deterministic planning if offline or free-tier quota exhausted.
 */
export async function createOrchestratorPlan(options: PlanGenerationOptions): Promise<OrchestratorPlan> {
  const userPrompt = (options.userPrompt || options.prompt || '').trim();
  const { project, activeClipId, freeOnly = true, preferredProvider } = options;

  const targetClip = options.activeClip || project.clips.find((c) => c.id === activeClipId) || project.clips[0];
  const brief = options.brief || project.campaignBriefSnapshot?.brief;

  // Prepare concise context payload (never send massive raw data)
  const systemInstruction = `Anda adalah Senior AI Video Orchestrator untuk Klipin AI.
Tugas Anda adalah memahami instruksi pengguna dalam bahasa Indonesia, lalu menyusun ACTION PLAN terstruktur JSON untuk mengendalikan fitur aplikasi video clipper.
DILARANG menjawab teks basa-basi. Keluarkan HANYA JSON sesuai format skema.

FITUR APLIKASI YANG DAPAT DIKENDALIKAN:
- SET_ASPECT_RATIO: { aspectRatio: "9:16" | "4:5" | "1:1" | "16:9" }
- SET_LAYOUT_MODE: { cropMode: "blur_background" | "center_crop" | "fit_bars" | "smart_speaker_track" | "split_screen" }
- SET_SUBTITLE_PRESET: { presetId: "electric_lime" | "cyber_yellow" | "clean_corporate" | "sunset_vibes" }
- SELECT_HOOK: { hookId: string, startTime: number }
- TRIM_CLIP_RANGE: { startTime: number, endTime: number }
- GENERATE_CAMPAIGN_CAPTIONS: { platform: string, customInstructions?: string }
- RUN_COMPLIANCE_AUDIT: {}
- TRIGGER_RENDER: { clipId: string } (Wajib isRiskyOrDestructive: true, requiresConfirmation: true)

FORMAT RESPON WAJIB (JSON):
{
  "intentSummary": "Ringkasan maksud pengguna dalam 1 kalimat padat",
  "confidenceScore": 0.95,
  "actions": [
    {
      "id": "act_1",
      "type": "SET_ASPECT_RATIO",
      "title": "Judul tindakan singkat",
      "reasoning": "Alasan memilih konfigurasi ini",
      "payload": { ... },
      "isRiskyOrDestructive": false,
      "requiresConfirmation": false
    }
  ],
  "clarificationsOrConflicts": ["Daftar ambiguitas atau konflik jika ada"]
}`;

  const prompt = `INSTRUKSI PENGGUNA:
"${userPrompt}"

STATUS PROYEK SAAT INI:
- Judul Proyek: "${project.title}"
- Rasio Saat Ini: ${project.targetAspectRatio}
- Layout Saat Ini: ${project.cropMode || 'blur_background'}
- Preset Subtitle: ${project.clips[0]?.subtitleStyle?.presetName || 'electric_lime'}
- Klip Aktif: "${targetClip?.titleId || '-'}" (Durasi: ${targetClip?.duration || 0}s, Timestamp: ${targetClip?.startTime || 0}s - ${targetClip?.endTime || 0}s)
${brief ? `- Brief Kampanye Tertaut: "${brief.campaignName}" (Durasi: ${brief.minimumDurationSeconds ?? 0}s - ${brief.maximumDurationSeconds ?? 'bebas'}s, Mention: ${brief.requiredMentions.join(', ') || '-'})` : '- Tidak ada campaign brief.'}
${targetClip?.hookCandidates?.length ? `- Kandidat Hook yang Tersedia:\n${targetClip.hookCandidates.map((h, i) => `  * Hook ${i + 1} (ID: ${h.id}): "${h.line1} - ${h.line2}" (${h.startTime}s - ${h.endTime}s)`).join('\n')}` : ''}

Susun rencana aksi JSON yang paling presisi:`;

  try {
    const aiResult = await aiRegistry.execute({
      task: 'orchestration',
      prompt,
      systemInstruction,
      freeOnly,
      preferredProvider: preferredProvider as any,
      temperature: 0.2,
      timeoutMs: 12000,
    });

    const parsed = aiResult.parsedJSON;
    if (parsed && Array.isArray(parsed.actions)) {
      const actions: OrchestratorAction[] = parsed.actions.map((act: any, idx: number) => ({
        id: act.id || `act_${idx + 1}`,
        type: act.type as OrchestratorActionType,
        title: String(act.title || 'Terapkan Pengaturan').trim(),
        reasoning: String(act.reasoning || '').trim(),
        payload: act.payload || {},
        isRiskyOrDestructive: act.type === 'TRIGGER_RENDER' || Boolean(act.isRiskyOrDestructive),
        requiresConfirmation: act.type === 'TRIGGER_RENDER' || Boolean(act.requiresConfirmation),
      }));

      return {
        id: `plan_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        projectId: project.id,
        clipId: targetClip?.id,
        userPrompt,
        intentSummary: String(parsed.intentSummary || 'Rencana orkestrasi AI disiapkan').trim(),
        confidenceScore: Number(parsed.confidenceScore) || 0.9,
        actions,
        clarificationsOrConflicts: Array.isArray(parsed.clarificationsOrConflicts) ? parsed.clarificationsOrConflicts : [],
        requiresUserConfirmation: actions.some((a) => a.requiresConfirmation),
        estimatedCost: aiResult.isFreeTier ? 'FREE' : 'PAID',
        providerUsed: aiResult.providerUsed,
        modelUsed: aiResult.modelUsed,
        createdAt: new Date().toISOString(),
      };
    }
  } catch (err: any) {
    logger.warn(`AI Orchestrator generation fallback: ${err.message}`);
  }

  // Fallback to deterministic planner
  return buildDeterministicOrchestratorPlan(userPrompt, project, activeClipId);
}

export interface ExecutePlanParams {
  plan: OrchestratorPlan;
  approvedActionIds?: string[];
  project: Project;
  geminiApiKey?: string;
  brief?: CampaignBrief;
  userId?: string;
  renderClipFn?: (clipId: string) => Promise<void>;
}

/**
 * Executes confirmed Orchestrator Plan actions against project state in memory/database
 */
export async function executeOrchestratorPlan(params: ExecutePlanParams): Promise<{
  project: Project;
  updatedProject: Project;
  executionLogs: Array<{ actionId: string; type: OrchestratorActionType; status: 'SUCCESS' | 'FAILED' | 'SKIPPED'; message: string }>;
  appliedActions: Array<{ actionId: string; type: OrchestratorActionType; status: 'SUCCESS' | 'FAILED' | 'SKIPPED'; message: string }>;
}> {
  const { plan, approvedActionIds, project, geminiApiKey, brief: providedBrief, renderClipFn } = params;
  const executionLogs: Array<{ actionId: string; type: OrchestratorActionType; status: 'SUCCESS' | 'FAILED' | 'SKIPPED'; message: string }> = [];

  const allowedIds = approvedActionIds ? new Set(approvedActionIds) : new Set(plan.actions.map((a) => a.id));
  const activeClip = project.clips.find((c) => c.id === plan.clipId) || project.clips[0];

  for (const action of plan.actions) {
    if (!allowedIds.has(action.id)) {
      executionLogs.push({
        actionId: action.id,
        type: action.type,
        status: 'SKIPPED',
        message: 'Dilewati oleh pengguna.',
      });
      continue;
    }

    try {
      switch (action.type) {
        case 'SET_ASPECT_RATIO': {
          const ratio = action.payload?.aspectRatio as AspectRatio;
          if (ratio) {
            project.targetAspectRatio = ratio;
            if (activeClip) activeClip.aspectRatio = ratio;
            executionLogs.push({ actionId: action.id, type: action.type, status: 'SUCCESS', message: `Rasio aspek berhasil diubah ke ${ratio}.` });
          }
          break;
        }

        case 'SET_LAYOUT_MODE': {
          const mode = action.payload?.cropMode as CropMode;
          if (mode) {
            project.cropMode = mode;
            if (activeClip) activeClip.cropMode = mode;
            executionLogs.push({ actionId: action.id, type: action.type, status: 'SUCCESS', message: `Layout frame berhasil diubah ke ${mode}.` });
          }
          break;
        }

        case 'SET_SUBTITLE_PRESET': {
          const presetId = action.payload?.presetId as SubtitlePresetId;
          if (presetId && SUBTITLE_PRESETS[presetId]) {
            const presetStyle = SUBTITLE_PRESETS[presetId];
            if (activeClip) activeClip.subtitleStyle = { ...presetStyle };
            executionLogs.push({ actionId: action.id, type: action.type, status: 'SUCCESS', message: `Preset subtitle diubah ke ${presetStyle.presetName}.` });
          }
          break;
        }

        case 'SELECT_HOOK': {
          const hookId = String(action.payload?.hookId || '');
          if (activeClip && hookId) {
            if (!activeClip.hookConfig) {
              activeClip.hookConfig = { style: '3-baris', scale: 1.0, primaryColorHex: '#A3E635', positionOffsetY: 0.35 };
            }
            activeClip.hookConfig.selectedHookId = hookId;
            executionLogs.push({ actionId: action.id, type: action.type, status: 'SUCCESS', message: `Hook kandidat (${hookId}) berhasil dipilih & ditautkan.` });
          }
          break;
        }

        case 'TRIM_CLIP_RANGE': {
          const start = Number(action.payload?.startTime);
          const end = Number(action.payload?.endTime);
          if (activeClip && !isNaN(start) && !isNaN(end) && end > start) {
            activeClip.startTime = start;
            activeClip.endTime = end;
            activeClip.duration = end - start;
            executionLogs.push({ actionId: action.id, type: action.type, status: 'SUCCESS', message: `Rentang durasi klip diatur: ${start}s - ${end}s (${activeClip.duration.toFixed(1)} detik).` });
          }
          break;
        }

        case 'GENERATE_CAMPAIGN_CAPTIONS': {
          const effectiveBrief = providedBrief || project.campaignBriefSnapshot?.brief;
          if (effectiveBrief && activeClip) {
            const bundle = await generateAndRepairCampaignCaptions({
              brief: effectiveBrief,
              clipTitle: activeClip.titleId || project.title,
              transcriptText: activeClip.summaryId || '',
              customInstructions: action.payload?.customInstructions,
              geminiApiKey,
            });
            const platforms: Array<'tiktok' | 'instagram' | 'youtube' | 'threads'> = ['tiktok', 'instagram', 'youtube', 'threads'];
            const now = new Date().toISOString();
            activeClip.campaignCaptions = platforms.map((p) => ({
              campaignBriefId: effectiveBrief.id,
              campaignBriefVersion: effectiveBrief.version || 1,
              platform: p,
              text: bundle[p]?.fullCaption || '',
              generatedBy: (bundle.generatedBy || 'gemini') as any,
              updatedAt: now,
            }));
            executionLogs.push({ actionId: action.id, type: action.type, status: 'SUCCESS', message: 'Campaign captions berhasil dibuat & divalidasi dengan repair loop.' });
          }
          break;
        }

        case 'RUN_COMPLIANCE_AUDIT': {
          const effectiveBrief = providedBrief || project.campaignBriefSnapshot?.brief;
          if (effectiveBrief && activeClip) {
            activeClip.complianceReport = await evaluateClipCompliance({
              brief: effectiveBrief,
              clip: activeClip,
              transcriptText: activeClip.summaryId || '',
              geminiApiKey,
            });
            executionLogs.push({ actionId: action.id, type: action.type, status: 'SUCCESS', message: `Audit kepatuhan selesai: Status ${activeClip.complianceReport.overallStatus} (${activeClip.complianceReport.overallScore}%).` });
          }
          break;
        }

        case 'TRIGGER_RENDER': {
          if (renderClipFn && activeClip) {
            await renderClipFn(activeClip.id);
            executionLogs.push({ actionId: action.id, type: action.type, status: 'SUCCESS', message: `Render klip "${activeClip.titleId || activeClip.id}" berhasil dieksekusi.` });
          } else {
            executionLogs.push({ actionId: action.id, type: action.type, status: 'SKIPPED', message: 'Render klip dilewati (render function tidak disediakan).' });
          }
          break;
        }

        default:
          break;
      }
    } catch (actErr: any) {
      executionLogs.push({
        actionId: action.id,
        type: action.type,
        status: 'FAILED',
        message: `Gagal: ${actErr.message}`,
      });
    }
  }

  // Update Project Context Memory
  (project as any).orchestratorMemory = {
    lastPrompt: plan.userPrompt,
    recentActions: executionLogs.map((l) => `${l.type}:${l.status}`),
    userPreferences: {
      preferredRatio: project.targetAspectRatio,
      preferredCropMode: project.cropMode,
      preferredSubtitlePreset: activeClip?.subtitleStyle?.presetName as any,
    },
    campaignBriefPinned: project.campaignBriefSnapshot?.briefId,
    updatedAt: new Date().toISOString(),
  };

  project.updatedAt = new Date().toISOString();
  return {
    project,
    updatedProject: project,
    executionLogs,
    appliedActions: executionLogs,
  };
}
