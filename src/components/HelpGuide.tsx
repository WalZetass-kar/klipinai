import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  BookOpen,
  Upload,
  Scissors,
  FolderArchive,
  CheckCircle2,
  AlertTriangle,
  X,
  ArrowRight,
  Clock,
  FileText,
  ShieldCheck,
} from 'lucide-react';
import { PageRoute } from '../types';

export type HelpGuideTab = 'youtube' | 'duration' | 'export';

interface HelpGuideProps {
  defaultTab?: HelpGuideTab;
  onClose?: () => void;
  onNavigate?: (route: PageRoute) => void;
  compact?: boolean;
}

export const HelpGuide: React.FC<HelpGuideProps> = ({
  defaultTab = 'youtube',
  onClose,
  onNavigate,
  compact = false,
}) => {
  const [activeTab, setActiveTab] = useState<HelpGuideTab>(defaultTab);

  const tabs: { id: HelpGuideTab; label: string; icon: React.ReactNode }[] = [
    {
      id: 'youtube',
      label: '1. Solusi YouTube & Upload >50 MB',
      icon: <Upload className="w-3.5 h-3.5 shrink-0" />,
    },
    {
      id: 'duration',
      label: '2. Penyesuaian Durasi & Batas Klip',
      icon: <Scissors className="w-3.5 h-3.5 shrink-0" />,
    },
    {
      id: 'export',
      label: '3. Ekspor MP4 & Unduh Massal (.ZIP)',
      icon: <FolderArchive className="w-3.5 h-3.5 shrink-0" />,
    },
  ];

  return (
    <div className="bg-neutral-900 border border-neutral-800 rounded-md overflow-hidden text-neutral-100 shadow-xl">
      {/* Header */}
      <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 sm:py-4 bg-neutral-950 border-b border-neutral-800">
        <div className="flex items-center gap-2.5">
          <BookOpen className="w-4 h-4 text-lime-400 shrink-0" />
          <div>
            <h2 className="text-sm font-bold text-neutral-100">
              Panduan Pengguna & Solusi Teknis Klipin AI
            </h2>
            {!compact && (
              <p className="text-[11px] text-neutral-400 hidden sm:block">
                Tutorial langkah demi langkah untuk unggah video besar (78 MB – 500 MB), bypass batasan YouTube, potong durasi klip, dan ekspor bundel .ZIP.
              </p>
            )}
          </div>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-neutral-400 hover:text-white rounded hover:bg-neutral-800 transition-colors cursor-pointer"
            aria-label="Tutup panduan"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Tab Navigation (Mobile Horizontal Scroll + Animated Indicator) */}
      <div className="flex overflow-x-auto border-b border-neutral-800 bg-neutral-950/60 px-3 sm:px-4 pt-2 gap-1.5 no-scrollbar">
        {tabs.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`relative flex items-center gap-2 px-3 sm:px-3.5 py-2.5 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
                isActive
                  ? 'text-lime-400 bg-neutral-900/80 rounded-t'
                  : 'text-neutral-400 hover:text-neutral-200'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
              {isActive && (
                <motion.div
                  layoutId="helpGuideTabUnderline"
                  className="absolute bottom-0 left-0 right-0 h-0.5 bg-lime-400"
                  transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                />
              )}
            </button>
          );
        })}
      </div>

      {/* Animated Tab Content */}
      <div className="p-4 sm:p-5 text-xs leading-relaxed">
        <AnimatePresence mode="wait">
          {activeTab === 'youtube' && (
            <motion.div
              key="tab-youtube"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18, ease: 'easeOut' }}
              className="space-y-4"
            >
              <div className="p-3.5 bg-neutral-950 border border-lime-400/40 rounded space-y-1.5">
                <div className="flex items-center gap-2 font-semibold text-lime-400">
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>Sistem Multipart Chunked Upload 2 MB + Auto-Retry (Bebas Error 413 &amp; Failed to fetch hingga 500 MB)</span>
                </div>
                <p className="text-neutral-300 text-[11px]">
                  Proxy Cloud Run dapat memutus koneksi (<code>Failed to fetch</code> atau <code>413</code>) jika satu permintaan HTTP terlalu besar. Kini Klipin AI memecah berkas video besar (seperti 78 MB hingga 500 MB) menjadi potongan ringan <strong>2 MB per bagian (chunk)</strong> dengan <strong>Auto-Retry 3x</strong> dan fallback otomatis sehingga pengunggahan stabil baik di desktop maupun jaringan seluler.
                </p>
              </div>

              <div className="space-y-3">
                <h3 className="text-xs font-bold text-neutral-100 uppercase font-mono">
                  Cara Mengatasi Batasan Unduhan YouTube (&ldquo;Sign in to confirm you&apos;re not a bot&rdquo;)
                </h3>
                <p className="text-neutral-400 text-[11px]">
                  YouTube memblokir unduhan otomatis tanpa sesi login dari alamat IP Data Center / Cloud. Berikut 3 langkah solusi yang bisa Anda pilih:
                </p>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="p-3.5 bg-neutral-950 border border-neutral-800 rounded space-y-2">
                    <span className="inline-block px-2 py-0.5 text-[10px] font-mono font-semibold bg-lime-400/15 text-lime-400 rounded">
                      SOLUSI 1 · PALING DIREKOMENDASIKAN
                    </span>
                    <h4 className="font-semibold text-neutral-100">
                      Unduh MP4 di Perangkat Lalu Unggah
                    </h4>
                    <ol className="list-decimal list-inside space-y-1 text-[11px] text-neutral-400">
                      <li>Simpan video YouTube menjadi file <code>.mp4</code> di laptop/HP Anda.</li>
                      <li>Buka halaman <strong>Proyek Baru</strong> &rarr; pilih tab <strong>Unggah Berkas Video</strong>.</li>
                      <li>Pilih file <code>.mp4</code> Anda (mendukung 78 MB hingga 500 MB dengan sistem chunk 2 MB).</li>
                    </ol>
                  </div>

                  <div className="p-3.5 bg-neutral-950 border border-neutral-800 rounded space-y-2">
                    <span className="inline-block px-2 py-0.5 text-[10px] font-mono font-semibold bg-amber-400/15 text-amber-300 rounded">
                      SOLUSI 2 · BYPASS COOKIES YT-DLP
                    </span>
                    <h4 className="font-semibold text-neutral-100">
                      Gunakan Berkas cookies.txt Netscape
                    </h4>
                    <ol className="list-decimal list-inside space-y-1 text-[11px] text-neutral-400">
                      <li>Pasang ekstensi browser <em>Get cookies.txt LOCALLY</em> di Chrome/Edge/Firefox.</li>
                      <li>Buka tab YouTube yang sudah login, lalu ekspor cookies format <strong>Netscape</strong>.</li>
                      <li>Di tab <strong>URL Video / YouTube</strong>, klik <strong>Pilih File cookies.txt</strong> atau tempel isinya. Server akan menghapus file cookies otomatis setelah unduhan selesai.</li>
                    </ol>
                  </div>

                  <div className="p-3.5 bg-neutral-950 border border-neutral-800 rounded space-y-2">
                    <span className="inline-block px-2 py-0.5 text-[10px] font-mono font-semibold bg-neutral-800 text-neutral-300 rounded">
                      SOLUSI 3 · URL MP4 LANGSUNG / PROXY
                    </span>
                    <h4 className="font-semibold text-neutral-100">
                      Tautan Langsung CDN (.mp4) atau Proxy
                    </h4>
                    <ol className="list-decimal list-inside space-y-1 text-[11px] text-neutral-400">
                      <li>Gunakan tautan langsung ke berkas <code>.mp4</code> atau <code>.webm</code> publik (Google Cloud Storage, S3, atau CDN).</li>
                      <li>Atau isi kolom <strong>Proxy HTTP/SOCKS5 Residensial</strong> (<code>http://user:pass@ip:port</code>) pada opsi lanjutan YouTube.</li>
                    </ol>
                  </div>
                </div>
              </div>

              {onNavigate && (
                <div className="pt-1 flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      onNavigate('new-project');
                      onClose?.();
                    }}
                    className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-neutral-950 bg-lime-400 rounded hover:bg-lime-300 transition-colors cursor-pointer"
                  >
                    <span>Buka Halaman Proyek Baru</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </motion.div>
          )}

          {activeTab === 'duration' && (
            <motion.div
              key="tab-duration"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18, ease: 'easeOut' }}
              className="space-y-4"
            >
              <div className="space-y-2">
                <h3 className="text-xs font-bold text-neutral-100 uppercase font-mono">
                  Langkah demi Langkah Menyesuaikan Durasi & Batas Waktu Klip
                </h3>
                <p className="text-neutral-400 text-[11px]">
                  Klipin AI mendeteksi momen terbaik berdasarkan batas kalimat utuh, namun Anda memegang kendali penuh untuk mengatur detik mulai, detik selesai, rasio video, serta teks subtitle.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="p-3.5 bg-neutral-950 border border-neutral-800 rounded space-y-2">
                  <div className="flex items-center gap-2 font-semibold text-lime-400">
                    <Clock className="w-4 h-4 shrink-0" />
                    <span>Tahap A: Memilih Rentang Durasi Awal</span>
                  </div>
                  <ul className="space-y-1.5 text-[11px] text-neutral-300">
                    <li>
                      <strong>15 – 30 Detik (Cepat &amp; Padat):</strong> Cocok untuk punchline singkat, kutipan tajam, atau teaser TikTok.
                    </li>
                    <li>
                      <strong>30 – 60 Detik (Standar Shorts/Reels):</strong> Durasi optimal untuk satu topik tanya-jawab utuh dalam podcast.
                    </li>
                    <li>
                      <strong>60 – 90 Detik (Cerita Lengkap):</strong> Cocok untuk penjelasan mendalam atau storytelling berurutan.
                    </li>
                  </ul>
                </div>

                <div className="p-3.5 bg-neutral-950 border border-neutral-800 rounded space-y-2">
                  <div className="flex items-center gap-2 font-semibold text-lime-400">
                    <Scissors className="w-4 h-4 shrink-0" />
                    <span>Tahap B: Mengatur Detik Mulai &amp; Selesai di Workspace</span>
                  </div>
                  <ol className="list-decimal list-inside space-y-1.5 text-[11px] text-neutral-300">
                    <li>Buka menu <strong>Workspace Klip</strong> lalu pilih salah satu klip kandidat di kolom kiri.</li>
                    <li>Pada panel kanan (<strong>Batas Waktu &amp; Format Klip</strong>), ubah nilai <strong>Mulai (detik)</strong> dan <strong>Selesai (detik)</strong>.</li>
                    <li>Gunakan tombol <strong>+1d / -1d</strong> atau ketik angka desimal (contoh: <code>12.5</code> hingga <code>48.0</code>).</li>
                    <li>Klik <strong>Simpan Perubahan</strong> untuk melihat pratinjau instan, lalu klik <strong>Render Ulang MP4 (FFmpeg)</strong> untuk membakar perubahan ke berkas video.</li>
                  </ol>
                </div>
              </div>

              <div className="p-3.5 bg-neutral-950 border border-neutral-800 rounded flex items-start gap-2.5 text-[11px] text-neutral-300">
                <CheckCircle2 className="w-4 h-4 text-lime-400 shrink-0 mt-0.5" />
                <div>
                  <strong>Tips Sinkronisasi Subtitle Karaoke (.ASS):</strong> Jika ada ejaan kata bahasa Indonesia yang kurang tepat, Anda dapat langsung mengedit teks di panel <strong>Editor Transkrip Bahasa Indonesia</strong> di tengah layar sebelum menekan <strong>Render Ulang MP4</strong>.
                </div>
              </div>

              {onNavigate && (
                <div className="pt-1 flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      onNavigate('workspace');
                      onClose?.();
                    }}
                    className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-neutral-950 bg-lime-400 rounded hover:bg-lime-300 transition-colors cursor-pointer"
                  >
                    <span>Buka Workspace Klip</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </motion.div>
          )}

          {activeTab === 'export' && (
            <motion.div
              key="tab-export"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18, ease: 'easeOut' }}
              className="space-y-4"
            >
              <div className="space-y-2">
                <h3 className="text-xs font-bold text-neutral-100 uppercase font-mono">
                  Panduan Ekspor Video MP4, Subtitle .SRT, &amp; Unduh Massal (.ZIP)
                </h3>
                <p className="text-neutral-400 text-[11px]">
                  Setelah proses analisis selesai, Anda dapat mengekspor klip satu per satu maupun mengunduh seluruh klip sekaligus dalam satu berkas arsip <code>.zip</code>.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="p-3.5 bg-neutral-950 border border-neutral-800 rounded space-y-2">
                  <div className="flex items-center gap-2 font-semibold text-lime-400">
                    <FolderArchive className="w-4 h-4 shrink-0" />
                    <span>1. Unduh Semua Klip (.ZIP)</span>
                  </div>
                  <p className="text-[11px] text-neutral-300">
                    Klik tombol <strong>Unduh Semua (.ZIP)</strong> di bagian atas halaman <strong>Ekspor MP4</strong>. Backend akan otomatis me-render klip yang belum ter-render, lalu membungkus seluruh file <code>.mp4</code>, file subtitle <code>.srt</code>, dan ringkasan caption ke dalam satu arsip <code>.zip</code>.
                  </p>
                </div>

                <div className="p-3.5 bg-neutral-950 border border-neutral-800 rounded space-y-2">
                  <div className="flex items-center gap-2 font-semibold text-neutral-100">
                    <CheckCircle2 className="w-4 h-4 text-lime-400 shrink-0" />
                    <span>2. Render &amp; Unduh MP4 Individual</span>
                  </div>
                  <p className="text-[11px] text-neutral-300">
                    Klip #1 dengan skor tertinggi otomatis di-render saat pipeline selesai. Untuk klip lainnya, klik <strong>Render &amp; Unduh MP4</strong> pada kartu klip yang diinginkan atau klik <strong>Render Semua Klip MP4</strong>.
                  </p>
                </div>

                <div className="p-3.5 bg-neutral-950 border border-neutral-800 rounded space-y-2">
                  <div className="flex items-center gap-2 font-semibold text-neutral-100">
                    <FileText className="w-4 h-4 text-lime-400 shrink-0" />
                    <span>3. Ekspor Subtitle .SRT &amp; Caption</span>
                  </div>
                  <p className="text-[11px] text-neutral-300">
                    Butuh mengedit lebih lanjut di CapCut atau Premiere Pro? Gunakan tombol <strong>Unduh .SRT</strong> untuk mendapatkan teks terjemahan waktu yang sudah disesuaikan mulai dari detik <code>00:00:00</code> setiap klip.
                  </p>
                </div>
              </div>

              <div className="p-3 bg-neutral-950 border border-amber-500/30 rounded flex items-start gap-2.5 text-[11px] text-neutral-300">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <span>
                  <strong>Catatan Mode Sampel Demo:</strong> Jika Anda memuat proyek <em>Sampel Demo</em>, fitur unduh <code>.SRT</code> dan salin caption dapat langsung dicoba, sedangkan rendering video <code>.MP4</code> dan bundel <code>.ZIP</code> video memerlukan berkas video asli yang diunggah melalui halaman <strong>Proyek Baru</strong>.
                </span>
              </div>

              {onNavigate && (
                <div className="pt-1 flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      onNavigate('export');
                      onClose?.();
                    }}
                    className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-neutral-950 bg-lime-400 rounded hover:bg-lime-300 transition-colors cursor-pointer"
                  >
                    <span>Buka Halaman Ekspor MP4</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
};

