/**
 * Klipin AI - Campaign Brief Studio Page
 * Manage, create, duplicate, and parse campaign creator briefs
 * with AI document ingestion (PDF, DOCX, TXT, images, and safe URLs).
 */

import React, { useState, useEffect, useCallback, useId } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Sparkles,
  Plus,
  FileText,
  Upload,
  Link as LinkIcon,
  Copy,
  Trash2,
  Edit3,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  ExternalLink,
  ChevronRight,
  Clock,
  Tag,
  AtSign,
  ShieldAlert,
  ArrowRight,
  RefreshCw,
  Search,
  Filter,
  Eye,
  FileSpreadsheet,
  X,
} from 'lucide-react';
import {
  CampaignBrief,
  CampaignRuleItem,
  TargetCampaignPlatform,
  PageRoute,
} from '../types';
import { api } from '../services/api';
import { useConfirm } from '../components/ConfirmModal';

interface CampaignBriefPageProps {
  onNavigate: (route: PageRoute) => void;
  onSelectBriefForProject?: (brief: CampaignBrief) => void;
}

export const CampaignBriefPage: React.FC<CampaignBriefPageProps> = ({
  onNavigate,
  onSelectBriefForProject,
}) => {
  const [briefs, setBriefs] = useState<CampaignBrief[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [platformFilter, setPlatformFilter] = useState<string>('all');

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [modalTab, setModalTab] = useState<'upload' | 'url' | 'manual'>('upload');
  const [editingBrief, setEditingBrief] = useState<CampaignBrief | null>(null);
  const [parsingLoading, setParsingLoading] = useState(false);
  const [parsingError, setParsingError] = useState<string | null>(null);

  // Form State
  const [formName, setFormName] = useState('');
  const [formBrand, setFormBrand] = useState('');
  const [formDesc, setFormDesc] = useState('');
  const [formMinDur, setFormMinDur] = useState<number | ''>('');
  const [formMaxDur, setFormMaxDur] = useState<number | ''>('');
  const [formOpeningCaption, setFormOpeningCaption] = useState('');
  const [formMentions, setFormMentions] = useState('');
  const [formReqHashtags, setFormReqHashtags] = useState('');
  const [formSugHashtags, setFormSugHashtags] = useState('');
  const [formCTA, setFormCTA] = useState('');
  const [formForbiddenCTA, setFormForbiddenCTA] = useState('');
  const [formPlatforms, setFormPlatforms] = useState<TargetCampaignPlatform[]>(['tiktok', 'instagram', 'youtube']);
  const [formNarratives, setFormNarratives] = useState<string>('');
  const [formDonts, setFormDonts] = useState<string>('');
  const [inputUrl, setInputUrl] = useState('');
  const [pastedText, setPastedText] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);

  // Detail Drawer
  const [inspectBrief, setInspectBrief] = useState<CampaignBrief | null>(null);

  const { confirm } = useConfirm();

  const loadBriefs = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const list = await api.getCampaignBriefs();
      setBriefs(list);
    } catch (err: any) {
      setError(err.message || 'Gagal memuat campaign briefs');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadBriefs();
  }, [loadBriefs]);

  const resetForm = () => {
    setEditingBrief(null);
    setFormName('');
    setFormBrand('');
    setFormDesc('');
    setFormMinDur('');
    setFormMaxDur('');
    setFormOpeningCaption('');
    setFormMentions('');
    setFormReqHashtags('');
    setFormSugHashtags('');
    setFormCTA('');
    setFormForbiddenCTA('');
    setFormPlatforms(['tiktok', 'instagram', 'youtube']);
    setFormNarratives('');
    setFormDonts('');
    setInputUrl('');
    setPastedText('');
    setSelectedFile(null);
    setParsingError(null);
  };

  const openCreateModal = () => {
    resetForm();
    setIsModalOpen(true);
  };

  const openEditModal = (brief: CampaignBrief) => {
    setEditingBrief(brief);
    setFormName(brief.campaignName);
    setFormBrand(brief.brandName || '');
    setFormDesc(brief.description);
    setFormMinDur(brief.minimumDurationSeconds ?? '');
    setFormMaxDur(brief.maximumDurationSeconds ?? '');
    setFormOpeningCaption(brief.requiredOpeningCaption || '');
    setFormMentions((brief.requiredMentions || []).join(', '));
    setFormReqHashtags((brief.requiredHashtags || []).join(' '));
    setFormSugHashtags((brief.suggestedHashtags || []).join(' '));
    setFormCTA(brief.requiredCTA || '');
    setFormForbiddenCTA((brief.forbiddenCTA || []).join(', '));
    setFormPlatforms(brief.targetPlatforms || ['tiktok', 'instagram', 'youtube']);
    setFormNarratives((brief.requiredNarratives || []).map((n) => n.rule).join('\n'));
    setFormDonts((brief.dontRules || []).map((d) => d.rule).join('\n'));
    setModalTab('manual');
    setIsModalOpen(true);
  };

  // AI Document / URL Parsing Handler
  const handleParseDocument = async () => {
    try {
      setParsingLoading(true);
      setParsingError(null);

      const parsed = await api.parseCampaignBriefDocument({
        file: selectedFile || undefined,
        text: pastedText || undefined,
        url: inputUrl || undefined,
      });

      // Populate form fields with extracted data
      setFormName(parsed.campaignName || '');
      setFormBrand(parsed.brandName || '');
      setFormDesc(parsed.description || '');
      setFormMinDur(parsed.minimumDurationSeconds ?? '');
      setFormMaxDur(parsed.maximumDurationSeconds ?? '');
      setFormOpeningCaption(parsed.requiredOpeningCaption || '');
      setFormMentions((parsed.requiredMentions || []).join(', '));
      setFormReqHashtags((parsed.requiredHashtags || []).join(' '));
      setFormSugHashtags((parsed.suggestedHashtags || []).join(' '));
      setFormCTA(parsed.requiredCTA || '');
      setFormForbiddenCTA((parsed.forbiddenCTA || []).join(', '));
      setFormPlatforms(parsed.targetPlatforms || ['tiktok', 'instagram', 'youtube']);
      setFormNarratives((parsed.requiredNarratives || []).map((n) => n.rule).join('\n'));
      setFormDonts((parsed.dontRules || []).map((d) => d.rule).join('\n'));

      // Switch to manual review tab
      setModalTab('manual');
    } catch (err: any) {
      setParsingError(err.message || 'Gagal mengekstrak brief.');
    } finally {
      setParsingLoading(false);
    }
  };

  // Save / Update Handler
  const handleSaveBrief = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formName.trim()) {
      setParsingError('Nama kampanye wajib diisi.');
      return;
    }

    try {
      setParsingLoading(true);

      const narratives: CampaignRuleItem[] = formNarratives
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .map((rule, idx) => ({
          id: `narr-${idx + 1}`,
          rule,
          importance: 'required',
          confidenceScore: 1.0,
        }));

      const donts: CampaignRuleItem[] = formDonts
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .map((rule, idx) => ({
          id: `dont-${idx + 1}`,
          rule,
          importance: 'required',
          confidenceScore: 1.0,
        }));

      const mentions = formMentions
        .split(/[,\s]+/)
        .map((m) => m.trim())
        .filter((m) => m.startsWith('@'));

      const reqTags = formReqHashtags
        .split(/\s+/)
        .map((t) => t.trim())
        .filter((t) => t.startsWith('#'));

      const sugTags = formSugHashtags
        .split(/\s+/)
        .map((t) => t.trim())
        .filter((t) => t.startsWith('#'));

      const payload: Partial<CampaignBrief> = {
        campaignName: formName.trim(),
        brandName: formBrand.trim() || undefined,
        description: formDesc.trim(),
        minimumDurationSeconds: formMinDur ? Number(formMinDur) : undefined,
        maximumDurationSeconds: formMaxDur ? Number(formMaxDur) : undefined,
        requiredOpeningCaption: formOpeningCaption.trim() || undefined,
        requiredMentions: mentions,
        requiredHashtags: reqTags,
        suggestedHashtags: sugTags,
        requiredCTA: formCTA.trim() || undefined,
        forbiddenCTA: formForbiddenCTA
          ? formForbiddenCTA.split(/[;,]+/).map((f) => f.trim()).filter(Boolean)
          : undefined,
        targetPlatforms: formPlatforms,
        requiredNarratives: narratives,
        dontRules: donts,
        prohibitedTopics: donts.map((d) => d.rule),
      };

      if (editingBrief) {
        await api.updateCampaignBrief(editingBrief.id, payload);
      } else {
        await api.createCampaignBrief(payload);
      }

      setIsModalOpen(false);
      resetForm();
      loadBriefs();
    } catch (err: any) {
      setParsingError(err.message || 'Gagal menyimpan campaign brief');
    } finally {
      setParsingLoading(false);
    }
  };

  const handleDuplicate = async (brief: CampaignBrief) => {
    try {
      await api.duplicateCampaignBrief(brief.id);
      loadBriefs();
    } catch (err: any) {
      alert(err.message || 'Gagal menduplikasi brief');
    }
  };

  const handleDelete = async (brief: CampaignBrief) => {
    const ok = await confirm({
      title: 'Hapus Campaign Brief?',
      description: `Apakah Anda yakin ingin menghapus brief "${brief.campaignName}"? Data kepatuhan proyek lama tidak akan terhapus.`,
      confirmText: 'Hapus Brief',
      cancelText: 'Batal',
      variant: 'danger',
    });
    if (!ok) return;

    try {
      await api.deleteCampaignBrief(brief.id);
      if (inspectBrief?.id === brief.id) setInspectBrief(null);
      loadBriefs();
    } catch (err: any) {
      alert(err.message || 'Gagal menghapus brief');
    }
  };

  const filteredBriefs = briefs.filter((b) => {
    const matchesSearch =
      b.campaignName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (b.brandName && b.brandName.toLowerCase().includes(searchQuery.toLowerCase())) ||
      b.description.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesPlatform =
      platformFilter === 'all' || (b.targetPlatforms && b.targetPlatforms.includes(platformFilter as any));
    return matchesSearch && matchesPlatform;
  });

  return (
    <div className="min-h-screen bg-neutral-950 text-slate-100 px-4 sm:px-6 lg:px-8 py-8 transition-colors">
      <div className="max-w-7xl mx-auto space-y-8">
        {/* Header Hero */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-6 border-b border-neutral-800">
          <div>
            <div className="flex items-center gap-2 mb-2">
              <span className="px-2.5 py-1 text-xs font-semibold bg-lime-400/10 text-lime-400 border border-lime-400/20 rounded-full flex items-center gap-1">
                <Sparkles className="w-3.5 h-3.5" />
                Campaign Brief Studio
              </span>
              <span className="text-xs text-neutral-400">Anti-Slop AI Content Compliance</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
              Panduan Campaign & Aturan Kreator
            </h1>
            <p className="text-sm text-neutral-400 mt-1 max-w-2xl">
              Unggah PDF/DOCX brief, ekstrak aturan wajib secara otomatis, dan validasi seluruh hasil klip video agar 100% patuh sebelum dipublikasikan.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={openCreateModal}
              className="px-4 py-2.5 bg-lime-400 hover:bg-lime-300 text-neutral-950 font-semibold rounded-xl text-sm transition-all shadow-lg shadow-lime-400/10 flex items-center gap-2 active:scale-95"
            >
              <Plus className="w-4 h-4" />
              Buat Brief Baru
            </button>
          </div>
        </div>

        {/* Filters & Search */}
        <div className="flex flex-col sm:flex-row items-center justify-between gap-4 bg-neutral-900/60 p-3 rounded-2xl border border-neutral-800/80">
          <div className="relative w-full sm:w-80">
            <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Cari brief campaign atau brand..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full bg-neutral-950 border border-neutral-800 text-sm text-slate-200 pl-9 pr-3 py-2 rounded-xl focus:outline-none focus:border-lime-400/50"
            />
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto">
            <Filter className="w-4 h-4 text-neutral-400" />
            <span className="text-xs text-neutral-400">Platform:</span>
            <select
              value={platformFilter}
              onChange={(e) => setPlatformFilter(e.target.value)}
              className="bg-neutral-950 border border-neutral-800 text-xs text-slate-200 px-3 py-2 rounded-xl focus:outline-none focus:border-lime-400/50"
            >
              <option value="all">Semua Platform</option>
              <option value="tiktok">TikTok</option>
              <option value="instagram">Instagram</option>
              <option value="youtube">YouTube</option>
              <option value="threads">Threads</option>
            </select>
          </div>
        </div>

        {/* Content Area */}
        {loading ? (
          <div className="flex flex-col items-center justify-center py-20 text-neutral-400 gap-3">
            <div className="w-8 h-8 border-2 border-lime-400/30 border-t-lime-400 rounded-full animate-spin" />
            <p className="text-sm">Memuat daftar brief kampanye...</p>
          </div>
        ) : error ? (
          <div className="bg-rose-500/10 border border-rose-500/20 p-4 rounded-xl text-rose-400 text-sm flex items-center justify-between">
            <span>{error}</span>
            <button onClick={loadBriefs} className="underline text-xs hover:text-rose-300">
              Coba Lagi
            </button>
          </div>
        ) : filteredBriefs.length === 0 ? (
          <div className="text-center py-16 px-4 bg-neutral-900/40 rounded-2xl border border-neutral-800/60">
            <FileSpreadsheet className="w-12 h-12 text-neutral-600 mx-auto mb-3" />
            <h3 className="text-base font-semibold text-white">Belum Ada Campaign Brief</h3>
            <p className="text-sm text-neutral-400 mt-1 max-w-md mx-auto">
              Buat brief pertama Anda atau unggah dokumen panduan dari brand untuk mulai menggunakan AI Compliance Assistant.
            </p>
            <button
              onClick={openCreateModal}
              className="mt-4 px-4 py-2 bg-neutral-800 hover:bg-neutral-700 text-slate-200 text-sm font-medium rounded-xl inline-flex items-center gap-2"
            >
              <Plus className="w-4 h-4 text-lime-400" />
              Buat Brief Sekarang
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {filteredBriefs.map((brief) => (
              <motion.div
                key={brief.id}
                layout
                className="bg-neutral-900/70 border border-neutral-800 hover:border-lime-400/40 transition-all rounded-2xl p-5 flex flex-col justify-between group shadow-sm hover:shadow-md"
              >
                <div>
                  <div className="flex items-start justify-between gap-2 mb-3">
                    <div>
                      {brief.brandName && (
                        <span className="text-[11px] font-semibold text-lime-400 tracking-wider uppercase">
                          {brief.brandName}
                        </span>
                      )}
                      <h3 className="text-base font-bold text-white group-hover:text-lime-300 transition-colors line-clamp-1">
                        {brief.campaignName}
                      </h3>
                    </div>

                    <div className="flex items-center gap-1 opacity-80 group-hover:opacity-100">
                      <button
                        onClick={() => handleDuplicate(brief)}
                        title="Duplikasi Brief"
                        className="p-1.5 hover:bg-neutral-800 rounded-lg text-neutral-400 hover:text-slate-200 transition-colors"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => openEditModal(brief)}
                        title="Edit Brief"
                        className="p-1.5 hover:bg-neutral-800 rounded-lg text-neutral-400 hover:text-slate-200 transition-colors"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => handleDelete(brief)}
                        title="Hapus Brief"
                        className="p-1.5 hover:bg-rose-500/20 rounded-lg text-neutral-400 hover:text-rose-400 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <p className="text-xs text-neutral-400 line-clamp-2 mb-4 leading-relaxed">
                    {brief.description || 'Tidak ada deskripsi singkat.'}
                  </p>

                  {/* Highlights Grid */}
                  <div className="space-y-2 mb-4 text-xs">
                    {brief.minimumDurationSeconds && brief.maximumDurationSeconds && (
                      <div className="flex items-center gap-2 text-neutral-300">
                        <Clock className="w-3.5 h-3.5 text-neutral-500" />
                        <span>Durasi: {brief.minimumDurationSeconds}s - {brief.maximumDurationSeconds}s</span>
                      </div>
                    )}
                    {brief.requiredMentions && brief.requiredMentions.length > 0 && (
                      <div className="flex items-center gap-2 text-neutral-300 line-clamp-1">
                        <AtSign className="w-3.5 h-3.5 text-neutral-500" />
                        <span>Mention: {brief.requiredMentions.join(', ')}</span>
                      </div>
                    )}
                    {brief.requiredHashtags && brief.requiredHashtags.length > 0 && (
                      <div className="flex items-center gap-2 text-neutral-300 line-clamp-1">
                        <Tag className="w-3.5 h-3.5 text-neutral-500" />
                        <span>Tagar: {brief.requiredHashtags.slice(0, 3).join(' ')}</span>
                      </div>
                    )}
                  </div>

                  {/* Platform Pills */}
                  <div className="flex flex-wrap gap-1.5 mb-4">
                    {brief.targetPlatforms?.map((p) => (
                      <span
                        key={p}
                        className="text-[10px] px-2 py-0.5 rounded-md bg-neutral-800/90 text-neutral-300 border border-neutral-700/50 capitalize font-medium"
                      >
                        {p}
                      </span>
                    ))}
                    {brief.requiredNarratives?.length > 0 && (
                      <span className="text-[10px] px-2 py-0.5 rounded-md bg-lime-400/10 text-lime-400 border border-lime-400/20 font-medium">
                        {brief.requiredNarratives.length} Narasi Wajib
                      </span>
                    )}
                  </div>
                </div>

                <div className="pt-3 border-t border-neutral-800/80 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setInspectBrief(brief)}
                      className="text-xs text-neutral-400 hover:text-white flex items-center gap-1 transition-colors"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      Lihat Aturan
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await api.updateCampaignBrief(brief.id, {
                            isConfirmed: !brief.isConfirmed,
                            confirmedAt: !brief.isConfirmed ? new Date().toISOString() : undefined,
                          });
                          await loadBriefs();
                        } catch (err: any) {
                          alert(`Gagal memperbarui status: ${err.message}`);
                        }
                      }}
                      className={`text-[10px] px-2 py-0.5 rounded-md font-medium border flex items-center gap-1 transition-colors ${
                        brief.isConfirmed
                          ? 'bg-lime-400/10 text-lime-400 border-lime-400/30 hover:bg-lime-400/20'
                          : 'bg-amber-400/10 text-amber-300 border-amber-400/30 hover:bg-amber-400/20'
                      }`}
                      title={brief.isConfirmed ? 'Klik untuk membatalkan konfirmasi' : 'Klik untuk mengonfirmasi pemahaman brief'}
                    >
                      {brief.isConfirmed ? <CheckCircle2 className="w-3 h-3" /> : <AlertTriangle className="w-3 h-3" />}
                      <span>{brief.isConfirmed ? 'Terkonfirmasi' : 'Konfirmasi'}</span>
                    </button>
                  </div>

                  <button
                    onClick={() => {
                      if (onSelectBriefForProject) {
                        onSelectBriefForProject(brief);
                      } else {
                        onNavigate('new-project');
                      }
                    }}
                    className="px-3 py-1.5 bg-lime-400/15 hover:bg-lime-400/25 text-lime-400 text-xs font-semibold rounded-lg transition-colors flex items-center gap-1"
                  >
                    Terapkan di Proyek
                    <ArrowRight className="w-3 h-3" />
                  </button>
                </div>
              </motion.div>
            ))}
          </div>
        )}

        {/* Modal: Create / Edit / Parse Brief */}
        <AnimatePresence>
          {isModalOpen && (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm overflow-y-auto">
              <motion.div
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                className="bg-neutral-900 border border-neutral-800 rounded-2xl w-full max-w-3xl overflow-hidden shadow-2xl my-8"
              >
                {/* Modal Header */}
                <div className="px-6 py-4 border-b border-neutral-800 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-5 h-5 text-lime-400" />
                    <h2 className="text-lg font-bold text-white">
                      {editingBrief ? 'Edit Campaign Brief' : 'Tambah Campaign Brief'}
                    </h2>
                  </div>
                  <button
                    onClick={() => setIsModalOpen(false)}
                    className="p-1 hover:bg-neutral-800 rounded-lg text-neutral-400 hover:text-white"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                {/* Tabs */}
                {!editingBrief && (
                  <div className="flex border-b border-neutral-800 px-6 bg-neutral-950/40">
                    <button
                      onClick={() => setModalTab('upload')}
                      className={`py-3 px-4 text-xs font-semibold border-b-2 transition-colors flex items-center gap-1.5 ${
                        modalTab === 'upload'
                          ? 'border-lime-400 text-lime-400'
                          : 'border-transparent text-neutral-400 hover:text-white'
                      }`}
                    >
                      <Upload className="w-3.5 h-3.5" />
                      Unggah Berkas (PDF/DOCX/Gambar)
                    </button>
                    <button
                      onClick={() => setModalTab('url')}
                      className={`py-3 px-4 text-xs font-semibold border-b-2 transition-colors flex items-center gap-1.5 ${
                        modalTab === 'url'
                          ? 'border-lime-400 text-lime-400'
                          : 'border-transparent text-neutral-400 hover:text-white'
                      }`}
                    >
                      <LinkIcon className="w-3.5 h-3.5" />
                      Tautan URL Materi (SSRF-Safe)
                    </button>
                    <button
                      onClick={() => setModalTab('manual')}
                      className={`py-3 px-4 text-xs font-semibold border-b-2 transition-colors flex items-center gap-1.5 ${
                        modalTab === 'manual'
                          ? 'border-lime-400 text-lime-400'
                          : 'border-transparent text-neutral-400 hover:text-white'
                      }`}
                    >
                      <FileText className="w-3.5 h-3.5" />
                      Form Manual / Review Aturan
                    </button>
                  </div>
                )}

                <div className="p-6 max-h-[75vh] overflow-y-auto space-y-6">
                  {parsingError && (
                    <div className="p-3 bg-rose-500/10 border border-rose-500/20 text-rose-400 text-xs rounded-xl flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>{parsingError}</span>
                    </div>
                  )}

                  {/* Tab 1: Upload File */}
                  {modalTab === 'upload' && (
                    <div className="space-y-4">
                      <div className="border-2 border-dashed border-neutral-800 hover:border-lime-400/50 rounded-2xl p-8 text-center transition-colors">
                        <Upload className="w-10 h-10 text-neutral-500 mx-auto mb-2" />
                        <h4 className="text-sm font-semibold text-white">Unggah Berkas Panduan Campaign</h4>
                        <p className="text-xs text-neutral-400 mt-1 mb-4">
                          Mendukung PDF, DOCX, TXT, dan gambar poster kampanye (maks. 25 MB)
                        </p>
                        <input
                          type="file"
                          id="brief-file-input"
                          accept=".pdf,.docx,.txt,.md,.png,.jpg,.jpeg,.webp"
                          className="hidden"
                          onChange={(e) => {
                            if (e.target.files && e.target.files[0]) {
                              setSelectedFile(e.target.files[0]);
                            }
                          }}
                        />
                        <label
                          htmlFor="brief-file-input"
                          className="px-4 py-2 bg-neutral-800 hover:bg-neutral-700 text-slate-200 text-xs font-medium rounded-xl cursor-pointer transition-colors inline-block"
                        >
                          {selectedFile ? `Terpilih: ${selectedFile.name}` : 'Pilih Berkas Komputer'}
                        </label>
                      </div>

                      <div className="space-y-2">
                        <label className="text-xs font-medium text-neutral-300">
                          Atau Tempelkan Teks Brief / Catatan Tambahan:
                        </label>
                        <textarea
                          rows={4}
                          value={pastedText}
                          onChange={(e) => setPastedText(e.target.value)}
                          placeholder="Salin teks dari WhatsApp/email/klien ke sini..."
                          className="w-full bg-neutral-950 border border-neutral-800 rounded-xl p-3 text-xs text-slate-200 focus:outline-none focus:border-lime-400/50"
                        />
                      </div>

                      <button
                        type="button"
                        onClick={handleParseDocument}
                        disabled={parsingLoading || (!selectedFile && !pastedText.trim())}
                        className="w-full py-2.5 bg-lime-400 hover:bg-lime-300 disabled:opacity-50 text-neutral-950 text-xs font-bold rounded-xl transition-all flex items-center justify-center gap-2"
                      >
                        {parsingLoading ? (
                          <>
                            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                            AI Sedang Mengekstrak Aturan...
                          </>
                        ) : (
                          <>
                            <Sparkles className="w-3.5 h-3.5" />
                            Ekstrak Aturan Otomatis dengan AI
                          </>
                        )}
                      </button>
                    </div>
                  )}

                  {/* Tab 2: URL Safe Input */}
                  {modalTab === 'url' && (
                    <div className="space-y-4">
                      <div className="space-y-2">
                        <label className="text-xs font-medium text-neutral-300">
                          Masukkan URL Materi Publik / Web Campaign:
                        </label>
                        <input
                          type="url"
                          value={inputUrl}
                          onChange={(e) => setInputUrl(e.target.value)}
                          placeholder="https://contoh-brand.com/campaign-guidelines"
                          className="w-full bg-neutral-950 border border-neutral-800 rounded-xl p-3 text-xs text-slate-200 focus:outline-none focus:border-lime-400/50"
                        />
                        <p className="text-[11px] text-neutral-400">
                          Dilengkapi proteksi Anti-SSRF (memblokir localhost, IP privat, dan metadata cloud). Pastikan tautan dapat diakses publik.
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={handleParseDocument}
                        disabled={parsingLoading || !inputUrl.trim()}
                        className="w-full py-2.5 bg-lime-400 hover:bg-lime-300 disabled:opacity-50 text-neutral-950 text-xs font-bold rounded-xl transition-all flex items-center justify-center gap-2"
                      >
                        {parsingLoading ? (
                          <>
                            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                            Mengambil & Menganalisis URL...
                          </>
                        ) : (
                          <>
                            <Sparkles className="w-3.5 h-3.5" />
                            Ambil & Ekstrak Brief dari Web
                          </>
                        )}
                      </button>
                    </div>
                  )}

                  {/* Tab 3: Manual / Structured Review Form */}
                  {modalTab === 'manual' && (
                    <form onSubmit={handleSaveBrief} className="space-y-5">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="space-y-1">
                          <label className="text-xs font-medium text-neutral-300">
                            Nama Kampanye <span className="text-rose-400">*</span>
                          </label>
                          <input
                            type="text"
                            required
                            value={formName}
                            onChange={(e) => setFormName(e.target.value)}
                            placeholder="Contoh: Launching Serum Glow"
                            className="w-full bg-neutral-950 border border-neutral-800 rounded-xl p-2.5 text-xs text-slate-200 focus:outline-none focus:border-lime-400/50"
                          />
                        </div>

                        <div className="space-y-1">
                          <label className="text-xs font-medium text-neutral-300">Nama Brand / Klien</label>
                          <input
                            type="text"
                            value={formBrand}
                            onChange={(e) => setFormBrand(e.target.value)}
                            placeholder="Contoh: SkinCare ID"
                            className="w-full bg-neutral-950 border border-neutral-800 rounded-xl p-2.5 text-xs text-slate-200 focus:outline-none focus:border-lime-400/50"
                          />
                        </div>
                      </div>

                      <div className="space-y-1">
                        <label className="text-xs font-medium text-neutral-300">Deskripsi / Tujuan Brief</label>
                        <textarea
                          rows={2}
                          value={formDesc}
                          onChange={(e) => setFormDesc(e.target.value)}
                          placeholder="Jelaskan tujuan utama campaign..."
                          className="w-full bg-neutral-950 border border-neutral-800 rounded-xl p-2.5 text-xs text-slate-200 focus:outline-none focus:border-lime-400/50"
                        />
                      </div>

                      {/* Duration & Opening Hook */}
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div className="space-y-1">
                          <label className="text-xs font-medium text-neutral-300">Durasi Min (detik)</label>
                          <input
                            type="number"
                            min={5}
                            max={600}
                            value={formMinDur}
                            onChange={(e) => setFormMinDur(e.target.value ? Number(e.target.value) : '')}
                            placeholder="20"
                            className="w-full bg-neutral-950 border border-neutral-800 rounded-xl p-2.5 text-xs text-slate-200 focus:outline-none focus:border-lime-400/50"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-xs font-medium text-neutral-300">Durasi Maks (detik)</label>
                          <input
                            type="number"
                            min={10}
                            max={600}
                            value={formMaxDur}
                            onChange={(e) => setFormMaxDur(e.target.value ? Number(e.target.value) : '')}
                            placeholder="60"
                            className="w-full bg-neutral-950 border border-neutral-800 rounded-xl p-2.5 text-xs text-slate-200 focus:outline-none focus:border-lime-400/50"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-xs font-medium text-neutral-300">Opening Caption Wajib</label>
                          <input
                            type="text"
                            value={formOpeningCaption}
                            onChange={(e) => setFormOpeningCaption(e.target.value)}
                            placeholder="Teks persis di awal caption"
                            className="w-full bg-neutral-950 border border-neutral-800 rounded-xl p-2.5 text-xs text-slate-200 focus:outline-none focus:border-lime-400/50"
                          />
                        </div>
                      </div>

                      {/* Mentions & Hashtags */}
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div className="space-y-1">
                          <label className="text-xs font-medium text-neutral-300">Mention Akun Wajib</label>
                          <input
                            type="text"
                            value={formMentions}
                            onChange={(e) => setFormMentions(e.target.value)}
                            placeholder="@brand_id, @official"
                            className="w-full bg-neutral-950 border border-neutral-800 rounded-xl p-2.5 text-xs text-slate-200 focus:outline-none focus:border-lime-400/50"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-xs font-medium text-neutral-300">Tagar Wajib</label>
                          <input
                            type="text"
                            value={formReqHashtags}
                            onChange={(e) => setFormReqHashtags(e.target.value)}
                            placeholder="#BrandWajib #Campaign2026"
                            className="w-full bg-neutral-950 border border-neutral-800 rounded-xl p-2.5 text-xs text-slate-200 focus:outline-none focus:border-lime-400/50"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-xs font-medium text-neutral-300">Tagar Saran (Opsional)</label>
                          <input
                            type="text"
                            value={formSugHashtags}
                            onChange={(e) => setFormSugHashtags(e.target.value)}
                            placeholder="#fyp #tips"
                            className="w-full bg-neutral-950 border border-neutral-800 rounded-xl p-2.5 text-xs text-slate-200 focus:outline-none focus:border-lime-400/50"
                          />
                        </div>
                      </div>

                      {/* CTA & Forbidden CTA */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="space-y-1">
                          <label className="text-xs font-medium text-neutral-300">Call to Action (CTA) Wajib</label>
                          <input
                            type="text"
                            value={formCTA}
                            onChange={(e) => setFormCTA(e.target.value)}
                            placeholder="Klik link di bio sekarang!"
                            className="w-full bg-neutral-950 border border-neutral-800 rounded-xl p-2.5 text-xs text-slate-200 focus:outline-none focus:border-lime-400/50"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-xs font-medium text-neutral-300">CTA Dilarang (Forbidden)</label>
                          <input
                            type="text"
                            value={formForbiddenCTA}
                            onChange={(e) => setFormForbiddenCTA(e.target.value)}
                            placeholder="dilarang follow, jangan beli"
                            className="w-full bg-neutral-950 border border-neutral-800 rounded-xl p-2.5 text-xs text-slate-200 focus:outline-none focus:border-lime-400/50"
                          />
                        </div>
                      </div>

                      {/* Narratives & Don'ts */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="space-y-1">
                          <label className="text-xs font-medium text-neutral-300">
                            Poin Narasi Wajib (1 baris per poin)
                          </label>
                          <textarea
                            rows={3}
                            value={formNarratives}
                            onChange={(e) => setFormNarratives(e.target.value)}
                            placeholder="Wajib bahas manfaat kandungan X&#10;Wajib sebutkan hasil dalam 7 hari"
                            className="w-full bg-neutral-950 border border-neutral-800 rounded-xl p-2.5 text-xs text-slate-200 focus:outline-none focus:border-lime-400/50"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-xs font-medium text-neutral-300">
                            Larangan / Don'ts (1 baris per poin)
                          </label>
                          <textarea
                            rows={3}
                            value={formDonts}
                            onChange={(e) => setFormDonts(e.target.value)}
                            placeholder="Dilarang klaim medis instan&#10;Dilarang sebut brand kompetitor"
                            className="w-full bg-neutral-950 border border-neutral-800 rounded-xl p-2.5 text-xs text-slate-200 focus:outline-none focus:border-lime-400/50"
                          />
                        </div>
                      </div>

                      <div className="pt-4 border-t border-neutral-800 flex items-center justify-end gap-3">
                        <button
                          type="button"
                          onClick={() => setIsModalOpen(false)}
                          className="px-4 py-2 bg-neutral-800 hover:bg-neutral-700 text-slate-300 text-xs font-medium rounded-xl transition-colors"
                        >
                          Batal
                        </button>
                        <button
                          type="submit"
                          disabled={parsingLoading}
                          className="px-5 py-2 bg-lime-400 hover:bg-lime-300 text-neutral-950 text-xs font-bold rounded-xl transition-all shadow-md shadow-lime-400/10 flex items-center gap-1.5"
                        >
                          {editingBrief ? 'Simpan Perubahan' : 'Buat Campaign Brief'}
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>

        {/* Drawer: Inspect Brief Rules */}
        <AnimatePresence>
          {inspectBrief && (
            <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-sm">
              <motion.div
                initial={{ x: '100%' }}
                animate={{ x: 0 }}
                exit={{ x: '100%' }}
                transition={{ type: 'spring', damping: 25, stiffness: 200 }}
                className="bg-neutral-900 border-l border-neutral-800 w-full max-w-xl h-full p-6 overflow-y-auto space-y-6 shadow-2xl"
              >
                <div className="flex items-center justify-between pb-4 border-b border-neutral-800">
                  <div>
                    {inspectBrief.brandName && (
                      <span className="text-[11px] font-semibold text-lime-400 uppercase tracking-wider">
                        {inspectBrief.brandName}
                      </span>
                    )}
                    <h3 className="text-lg font-bold text-white">{inspectBrief.campaignName}</h3>
                  </div>
                  <button
                    onClick={() => setInspectBrief(null)}
                    className="p-1 hover:bg-neutral-800 rounded-lg text-neutral-400 hover:text-white"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="space-y-4 text-xs">
                  {/* Status Banner */}
                  <div className="flex items-center justify-between p-3 rounded-xl bg-neutral-950 border border-neutral-800">
                    <div>
                      <span className="text-[10px] text-neutral-500 font-mono uppercase block">Status Pemahaman</span>
                      <span className="text-xs font-semibold text-white">
                        {inspectBrief.isConfirmed ? 'Telah Dikonfirmasi Kreator' : 'Menunggu Konfirmasi Kreator'}
                      </span>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-md text-[10px] font-mono font-semibold flex items-center gap-1 ${
                        inspectBrief.isConfirmed
                          ? 'bg-lime-400/15 text-lime-400 border border-lime-400/30'
                          : 'bg-amber-400/15 text-amber-300 border border-amber-400/30'
                      }`}
                    >
                      {inspectBrief.isConfirmed ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />}
                      <span>v{inspectBrief.version || 1}</span>
                    </span>
                  </div>

                  {/* Ambiguities & Conflicts */}
                  {(inspectBrief.ambiguitiesOrConflicts || []).length > 0 && (
                    <div className="bg-amber-950/20 border border-amber-500/30 rounded-xl p-3 text-amber-200 space-y-1">
                      <div className="flex items-center gap-1.5 font-semibold text-amber-300 text-xs">
                        <AlertTriangle className="w-4 h-4" />
                        <span>Peringatan Konflik / Ambiguitas:</span>
                      </div>
                      <ul className="list-disc list-inside space-y-1 text-[11px] text-amber-200/90 pl-1">
                        {inspectBrief.ambiguitiesOrConflicts.map((c, i) => (
                          <li key={i}>{c}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Unparsed Sections */}
                  {(inspectBrief.unparsedSections || []).length > 0 && (
                    <div className="bg-neutral-950 border border-neutral-800 rounded-xl p-3 text-neutral-400 space-y-1">
                      <span className="text-[10px] font-mono uppercase text-neutral-500 block">Bagian Dokumen Tak Terpetakan:</span>
                      <ul className="space-y-1 text-[11px]">
                        {(inspectBrief.unparsedSections || []).map((u, i) => (
                          <li key={i} className="flex items-start gap-1.5">
                            <span className="text-neutral-500">•</span>
                            <span><strong className="text-neutral-300">{u.sectionName}:</strong> {u.reason}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div>
                    <h4 className="font-semibold text-neutral-300 mb-1">Deskripsi Campaign:</h4>
                    <p className="text-neutral-400 leading-relaxed bg-neutral-950/60 p-3 rounded-xl border border-neutral-800/80">
                      {inspectBrief.description || 'Tidak ada deskripsi.'}
                    </p>
                  </div>

                  {/* Rules breakdown */}
                  <div>
                    <h4 className="font-semibold text-neutral-300 mb-2 flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 text-lime-400" />
                      Narasi Wajib:
                    </h4>
                    {inspectBrief.requiredNarratives?.length > 0 ? (
                      <ul className="space-y-2 pl-2">
                        {inspectBrief.requiredNarratives.map((n) => (
                          <li key={n.id} className="text-neutral-300 flex items-start gap-2">
                            <span className="w-1.5 h-1.5 rounded-full bg-lime-400 mt-1.5 shrink-0" />
                            <div className="flex-1">
                              <div className="flex items-center gap-2">
                                <span>{n.rule}</span>
                                {n.ruleType && (
                                  <span className="text-[9px] px-1.5 py-0.2 rounded bg-neutral-800 text-neutral-400 font-mono">
                                    {n.ruleType === 'explicit' ? 'Eksplisit' : 'Inferensi AI'}
                                  </span>
                                )}
                              </div>
                              {n.quote && (
                                <p className="text-[10px] text-neutral-500 italic mt-0.5">
                                  Kutipan dokumen: "{n.quote}"
                                </p>
                              )}
                            </div>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-neutral-500 italic">Tidak ada narasi wajib terdaftar.</p>
                    )}
                  </div>

                  <div>
                    <h4 className="font-semibold text-neutral-300 mb-2 flex items-center gap-1.5">
                      <ShieldAlert className="w-4 h-4 text-rose-400" />
                      Larangan (Don'ts):
                    </h4>
                    {inspectBrief.dontRules?.length > 0 ? (
                      <ul className="space-y-1.5 pl-2">
                        {inspectBrief.dontRules.map((d) => (
                          <li key={d.id} className="text-neutral-300 flex items-start gap-2">
                            <span className="w-1.5 h-1.5 rounded-full bg-rose-400 mt-1.5 shrink-0" />
                            <div>
                              <span>{d.rule}</span>
                              {d.quote && (
                                <p className="text-[10px] text-neutral-500 italic mt-0.5">
                                  "{d.quote}"
                                </p>
                              )}
                            </div>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-neutral-500 italic">Tidak ada larangan terdaftar.</p>
                    )}
                  </div>

                  {/* Metadata Requirements */}
                  <div className="grid grid-cols-2 gap-3 pt-2">
                    <div className="bg-neutral-950/80 p-3 rounded-xl border border-neutral-800">
                      <span className="text-neutral-500 text-[10px] uppercase font-semibold">Opening Caption</span>
                      <p className="text-neutral-200 mt-1 font-medium">
                        {inspectBrief.requiredOpeningCaption || '-'}
                      </p>
                    </div>
                    <div className="bg-neutral-950/80 p-3 rounded-xl border border-neutral-800">
                      <span className="text-neutral-500 text-[10px] uppercase font-semibold">Rentang Durasi</span>
                      <p className="text-neutral-200 mt-1 font-medium">
                        {inspectBrief.minimumDurationSeconds && inspectBrief.maximumDurationSeconds
                          ? `${inspectBrief.minimumDurationSeconds}s - ${inspectBrief.maximumDurationSeconds}s`
                          : 'Bebas'}
                      </p>
                    </div>
                  </div>

                  <div className="bg-neutral-950/80 p-3 rounded-xl border border-neutral-800">
                    <span className="text-neutral-500 text-[10px] uppercase font-semibold">Mention & Tagar Wajib</span>
                    <p className="text-neutral-200 mt-1">
                      {inspectBrief.requiredMentions?.join(', ') || '-'}{' '}
                      {inspectBrief.requiredHashtags?.join(' ')}
                    </p>
                  </div>
                </div>

                <div className="pt-4 border-t border-neutral-800 flex items-center justify-between">
                  <button
                    onClick={() => {
                      setInspectBrief(null);
                      openEditModal(inspectBrief);
                    }}
                    className="text-xs text-neutral-300 hover:text-white px-3 py-2 bg-neutral-800 rounded-xl"
                  >
                    Edit Brief
                  </button>
                  <button
                    onClick={() => {
                      const b = inspectBrief;
                      setInspectBrief(null);
                      if (onSelectBriefForProject) onSelectBriefForProject(b);
                      else onNavigate('new-project');
                    }}
                    className="text-xs font-semibold px-4 py-2 bg-lime-400 text-neutral-950 rounded-xl hover:bg-lime-300 transition-colors"
                  >
                    Terapkan pada Proyek Baru
                  </button>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
};
