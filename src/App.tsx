/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence, MotionConfig } from 'framer-motion';
import {
  AppSettings,
  AspectRatio,
  BackendHealth,
  ClipCandidate,
  PageRoute,
  Project,
  SubtitlePresetId,
  TranscriptSegment,
} from './types';
import { DEMO_PROJECTS } from './data/demoData';
import { api } from './services/api';
import { Navbar } from './components/Navbar';
import { HelpGuide } from './components/HelpGuide';
import { DashboardPage } from './pages/DashboardPage';
import { NewProjectPage } from './pages/NewProjectPage';
import { ProcessingPage } from './pages/ProcessingPage';
import { WorkspacePage } from './pages/WorkspacePage';
import { ExportPage } from './pages/ExportPage';
import { PublishingPage } from './pages/PublishingPage';
import { SettingsPage } from './pages/SettingsPage';
import { PwaInstallPrompt } from './components/PwaInstallPrompt';
import { Film } from 'lucide-react';
import { Modal } from './components/Modal';
import { useConfirm } from './components/ConfirmModal';
import { NavigationGuardContext } from './hooks/useNavigationGuard';

const ROUTES: PageRoute[] = ['dashboard', 'new-project', 'processing', 'workspace', 'export', 'publishing', 'settings'];
const routeFromHash = (): PageRoute => ROUTES.find((route) => `#${route}` === window.location.hash) || 'dashboard';

const DEFAULT_SETTINGS: AppSettings = {
  pythonBackendUrl: 'http://127.0.0.1:8085',
  defaultAspectRatio: '9:16',
  defaultSubtitlePreset: 'electric_lime',
  defaultFontFamily: 'Plus Jakarta Sans',
  defaultPrimaryColor: '#FFFFFF',
  defaultHighlightColor: '#A3E635',
  defaultLanguage: 'id',
  outputResolution: '1080p',
  demoModeEnabled: false,
};

export default function App() {
  const [currentRoute, setCurrentRoute] = useState<PageRoute>(routeFromHash);
  const [projects, setProjects] = useState<Project[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string>('');
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [health, setHealth] = useState<BackendHealth | null>(null);
  const [showHelpModal, setShowHelpModal] = useState<boolean>(false);
  const isPollingRef = useRef<boolean>(false);
  const projectVersion = useRef(0);
  const activeMutations = useRef(0);
  const healthRequest = useRef(0);
  const [projectsLoading, setProjectsLoading] = useState(true);
  const [projectsError, setProjectsError] = useState<string | null>(null);
  const [settingsLoading, setSettingsLoading] = useState(true);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const { confirm: confirmDialog } = useConfirm();
  const guardMessage = useRef<string | null>(null);
  const setNavigationGuard = useCallback((message: string | null) => { guardMessage.current = message; }, []);
  const navigate = useCallback(async (route: PageRoute) => {
    if (route === currentRoute) return;
    if (guardMessage.current) {
      const ok = await confirmDialog({
        title: 'Tinggalkan Halaman Ini?',
        description: guardMessage.current,
        confirmText: 'Tinggalkan',
        cancelText: 'Tetap di Sini',
        variant: 'warning',
        icon: 'warning',
        badge: 'Peringatan Navigasi',
      });
      if (!ok) return;
    }
    setCurrentRoute(route);
  }, [currentRoute, confirmDialog]);

  useEffect(() => {
    if (window.location.hash !== `#${currentRoute}`) window.history.pushState(null, '', `#${currentRoute}`);
    document.title = `${currentRoute} | Klipin AI`;
    const handleHistory = async () => {
      const route = routeFromHash();
      if (route === currentRoute) return;
      if (guardMessage.current) {
        const ok = await confirmDialog({
          title: 'Tinggalkan Halaman Ini?',
          description: guardMessage.current,
          confirmText: 'Tinggalkan',
          cancelText: 'Tetap di Sini',
          variant: 'warning',
          icon: 'warning',
          badge: 'Peringatan Navigasi',
        });
        if (!ok) {
          window.history.pushState(null, '', `#${currentRoute}`);
          return;
        }
      }
      setCurrentRoute(route);
    };
    window.addEventListener('popstate', handleHistory);
    window.addEventListener('hashchange', handleHistory);
    return () => {
      window.removeEventListener('popstate', handleHistory);
      window.removeEventListener('hashchange', handleHistory);
    };
  }, [currentRoute, confirmDialog]);

  const mutateProject = async <T,>(work: () => Promise<T>): Promise<T> => {
    activeMutations.current++;
    projectVersion.current++;
    try { return await work(); }
    finally {
      activeMutations.current--;
      projectVersion.current++;
    }
  };

  const refreshHealth = useCallback(async () => {
    const request = ++healthRequest.current;
    try {
      const h = await api.checkBackendHealth();
      if (request !== healthRequest.current) return;
      setHealth(h);
    } catch {
      if (request !== healthRequest.current) return;
      setHealth({
        connected: false,
        pythonServiceReachable: false,
        fasterWhisperAvailable: false,
        localFfmpegAvailable: false,
        ffprobeAvailable: false,
        pythonBackendUrl: '',
        geminiConfigured: false,
        tempStorageBytes: 0,
        message: 'Status backend tidak dapat diperiksa. Coba perbarui koneksi.',
      });
    }
  }, []);

  const fetchAllProjects = useCallback(async (background = false) => {
    if (activeMutations.current || isPollingRef.current) return;
    isPollingRef.current = true;
    const version = projectVersion.current;
    if (!background) setProjectsLoading(true);
    try {
      const serverProjects = await api.listProjects();
      if (version !== projectVersion.current) return;
      setProjectsError(null);
      setProjects((prev) => {
        const demos = prev.filter((p) => p.isDemo);
        const merged = [...serverProjects];
        for (const d of demos) {
          if (!merged.some((m) => m.id === d.id)) {
            merged.push(d);
          }
        }
        return merged;
      });
      setActiveProjectId((id) => id || serverProjects[0]?.id || '');
    } catch (error) {
      setProjectsError(error instanceof Error ? error.message : 'Gagal memuat daftar proyek.');
    } finally {
      isPollingRef.current = false;
      if (!background) setProjectsLoading(false);
    }
  }, []);

  const fetchSettings = useCallback(async () => {
    setSettingsLoading(true);
    setSettingsError(null);
    try { setSettings(await api.getSettings()); }
    catch (error) { setSettingsError(error instanceof Error ? error.message : 'Gagal memuat pengaturan.'); }
    finally { setSettingsLoading(false); }
  }, []);

  useEffect(() => {
    refreshHealth();
    fetchAllProjects();
    fetchSettings();
  }, [refreshHealth, fetchAllProjects, fetchSettings]);

  // Real-time Server-Sent Events (SSE) stream for processing projects + polling fallback
  const processingProject = projects.find(
    (p) =>
      !p.isDemo &&
      ['queued', 'transcribing', 'analyzing', 'rendering'].includes(p.status)
  );

  useEffect(() => {
    if (!processingProject) return;

    let es: EventSource | null = null;
    try {
      es = new EventSource(`/api/projects/${encodeURIComponent(processingProject.id)}/events`);
      es.onmessage = (event) => {
        try {
          const updated = JSON.parse(event.data) as Project;
          if (updated && updated.id) {
            setProjects((prev) =>
              prev.map((p) => (p.id === updated.id ? { ...p, ...updated } : p))
            );
          }
        } catch {
          // ignore parse errors
        }
      };
      es.onerror = () => {
        es?.close();
      };
    } catch {
      // EventSource not supported in environment
    }

    const timer = setInterval(() => {
      void fetchAllProjects(true);
    }, 1500);

    return () => {
      if (es) es.close();
      clearInterval(timer);
    };
  }, [processingProject?.id, fetchAllProjects]);

  const activeProject: Project | null =
    projects.find((p) => p.id === activeProjectId) || projects[0] || null;

  const handleSelectProject = (project: Project, targetRoute: PageRoute) => {
    setActiveProjectId(project.id);
    navigate(targetRoute);
  };

  const handleLoadDemoProject = () => {
    const demo = DEMO_PROJECTS[0];
    setProjects((prev) => {
      const exists = prev.some((p) => p.id === demo.id);
      return exists ? prev : [demo, ...prev];
    });
    setActiveProjectId(demo.id);
    navigate('workspace');
  };

  const handleDeleteProject = async (projectId: string) => {
    const target = projects.find((p) => p.id === projectId);
    if (!target) return;
    const ok = await confirmDialog({
      title: `Hapus Proyek "${target.title}"?`,
      description: 'Proyek ini beserta seluruh klip, subtitle karaoke, dan berkas render akan dihapus secara permanen dari server. Tindakan ini tidak dapat dibatalkan.',
      confirmText: 'Ya, Hapus Proyek',
      cancelText: 'Batal',
      variant: 'danger',
      icon: 'trash',
      badge: 'Hapus Proyek',
    });
    if (!ok) return;
    if (!target.isDemo) {
      await mutateProject(() => api.deleteProject(projectId));
    }
    setProjects((prev) => prev.filter((p) => p.id !== projectId));
    if (activeProjectId === projectId) {
      setActiveProjectId('');
    }
    refreshHealth();
  };

  const handleDeleteSourceVideo = async (projectId: string) => {
    const res = await mutateProject(() => api.deleteProjectSourceVideo(projectId));
    setProjects((prev) => prev.map((p) => (p.id === projectId ? res.project : p)));
    await refreshHealth();
  };

  const handleDeleteClipFile = async (projectId: string, clipId: string) => {
    const res = await mutateProject(() => api.deleteRenderedClipFile(projectId, clipId));
    setProjects((prev) => prev.map((p) => (p.id === projectId ? res.project : p)));
    await refreshHealth();
  };

  const handleUploadSubmit = async (
    params: Parameters<typeof api.uploadVideoProject>[0]
  ) => {
    const created = await api.uploadVideoProject(params);
    if (params.signal?.aborted) return;
    projectVersion.current++;
    setProjects((prev) => [created, ...prev]);
    setActiveProjectId(created.id);
    navigate('processing');
  };

  const handleUrlSubmit = async (
    params: Parameters<typeof api.createUrlProject>[0]
  ) => {
    const created = await api.createUrlProject(params);
    if (params.signal?.aborted) return;
    projectVersion.current++;
    setProjects((prev) => [created, ...prev]);
    setActiveProjectId(created.id);
    navigate('processing');
  };

  const handleCancelJob = async (projectId: string) => {
    const updated = await mutateProject(() => api.cancelProjectJob(projectId));
    setProjects((prev) => prev.map((p) => (p.id === projectId ? updated : p)));
  };

  const handleRetryJob = async (projectId: string) => {
    const updated = await mutateProject(() => api.retryProjectJob(projectId));
    setProjects((prev) => prev.map((p) => (p.id === projectId ? updated : p)));
    setActiveProjectId(projectId);
    navigate('processing');
  };

  const handleUpdateClip = async (
    projectId: string,
    clipId: string,
    updates: Partial<ClipCandidate> & { transcript?: TranscriptSegment[]; activeClipId?: string }
  ) => {
    const target = projects.find((p) => p.id === projectId);
    if (target?.isDemo) {
      setProjects((prev) =>
        prev.map((p) => {
          if (p.id !== projectId) return p;
          return {
            ...p,
            activeClipId: updates.activeClipId || clipId,
            transcript: updates.transcript || p.transcript,
            clips: p.clips.map((c) => (c.id === clipId ? { ...c, ...updates } : c)),
          };
        })
      );
      return;
    }

    const updated = await mutateProject(() => api.updateClip(projectId, clipId, updates));
    setProjects((prev) => prev.map((p) => (p.id === projectId ? updated : p)));
  };

  const handleRerenderClip = async (projectId: string, clipId: string) => {
    const target = projects.find((p) => p.id === projectId);
    if (target?.isDemo) {
      return;
    }
    const updated = await mutateProject(() => api.rerenderClip(projectId, clipId));
    setProjects((prev) => prev.map((p) => (p.id === projectId ? updated : p)));
  };

  const handleRetrySegment = async (projectId: string, clipId: string) => {
    const target = projects.find((p) => p.id === projectId);
    if (target?.isDemo) {
      return;
    }
    const updated = await mutateProject(() => api.retryProjectSegment(projectId, clipId));
    setProjects((prev) => prev.map((p) => (p.id === projectId ? updated : p)));
  };

  const handleRenderAllClips = async (projectId: string) => {
    const target = projects.find((p) => p.id === projectId);
    if (target?.isDemo) {
      return;
    }
    const updated = await mutateProject(() => api.renderAllClips(projectId));
    setProjects((prev) => prev.map((p) => (p.id === projectId ? updated : p)));
  };

  const handleDownloadZip = async (projectId: string) => {
    const res = await mutateProject(() => api.downloadProjectZip(projectId, { renderMissing: true }));
    const updated = await api.getProject(projectId).catch(() => null);
    if (updated) {
      setProjects((prev) => prev.map((p) => (p.id === projectId ? updated : p)));
    }
    return res;
  };

  const handleSaveSettings = async (updated: Partial<AppSettings>) => {
    const saved = await api.updateSettings(updated);
    setSettings(saved);
    await refreshHealth();
  };

  const renderEmptyProjectFallback = () => (
    <div className="max-w-3xl mx-auto px-6 py-16 text-center space-y-4">
      <div className="bg-neutral-900 border border-neutral-800 rounded-md p-10 space-y-3">
        <Film className="w-8 h-8 text-neutral-500 mx-auto" />
        <h2 className="text-base font-semibold text-neutral-200">
          Belum Ada Proyek Video yang Dipilih
        </h2>
        <p className="text-xs text-neutral-400 max-w-md mx-auto">
          Unggah berkas video asli untuk memproses klip vertikal secara riil, atau muat proyek Sampel Demo untuk mencoba fitur editor.
        </p>
        <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => navigate('new-project')}
            className="px-4 py-2 text-xs font-semibold text-neutral-950 bg-lime-400 rounded hover:bg-lime-300 transition-colors cursor-pointer"
          >
            Buat Proyek Video Baru
          </button>
          <button
            type="button"
            onClick={handleLoadDemoProject}
            className="px-4 py-2 text-xs font-medium text-neutral-200 bg-neutral-800 rounded hover:bg-neutral-700 transition-colors cursor-pointer"
          >
            Muat Sampel Demo
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <MotionConfig reducedMotion="user">
    <NavigationGuardContext.Provider value={setNavigationGuard}>
    <div className="min-h-screen bg-neutral-950 text-neutral-100 flex flex-col">
      <a href="#main-content" className="sr-only focus:not-sr-only focus:p-3 focus:bg-neutral-900">Lewati navigasi</a>
      <Navbar
        currentRoute={currentRoute}
        onNavigate={navigate}
        onOpenHelpGuide={() => setShowHelpModal((v) => !v)}
      />

      {/* Animated HelpGuide Modal (Mobile Bottom-Sheet & Desktop Centered Modal) */}
      <AnimatePresence>
        {showHelpModal && (
          <Modal
            label="Panduan Klipin AI"
            onClose={() => setShowHelpModal(false)}
            className="max-w-4xl rounded-xl bg-neutral-900 p-0 border border-neutral-800"
          >
            <motion.div
              key="help-modal-sheet"
              initial={{ opacity: 0, y: 36, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 24, scale: 0.97 }}
              transition={{ type: 'spring', stiffness: 380, damping: 32 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-4xl max-h-[88vh] overflow-y-auto rounded-t-xl sm:rounded-md shadow-2xl"
            >
              <HelpGuide
                defaultTab={
                  currentRoute === 'export'
                    ? 'export'
                    : currentRoute === 'workspace'
                    ? 'duration'
                    : 'youtube'
                }
                onClose={() => setShowHelpModal(false)}
                onNavigate={(route) => { setShowHelpModal(false); navigate(route); }}
              />
            </motion.div>
          </Modal>
        )}
      </AnimatePresence>

      {/* Mobile Secondary Navigation Strip with Smooth Motion Indicator */}
      <nav aria-label="Navigasi halaman" className="flex xl:hidden items-center gap-1 px-3 py-2 bg-neutral-900 border-b border-neutral-800 overflow-x-auto no-scrollbar">
        {(
          [
            { id: 'dashboard', label: 'Dashboard' },
            { id: 'new-project', label: 'Proyek Baru' },
            { id: 'workspace', label: 'Workspace' },
            { id: 'export', label: 'Ekspor' },
            { id: 'publishing', label: 'Publishing Studio' },
            { id: 'settings', label: 'Pengaturan' },
          ] as { id: PageRoute; label: string }[]
        ).map((item) => {
          const isActive = currentRoute === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => navigate(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`relative px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                isActive ? 'text-lime-400' : 'text-neutral-400 hover:text-neutral-200'
              }`}
            >
              {isActive && (
                <motion.div
                  layoutId="mobileNavActiveBg"
                  className="absolute inset-0 bg-neutral-800 rounded border border-lime-400/30"
                  transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                />
              )}
              <span className="relative z-10">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <main id="main-content" tabIndex={-1} className="flex-1 min-w-0">
        {projectsError && (
          <div role="alert" className="max-w-6xl mx-auto m-4 p-3 bg-red-950/40 border border-red-800 rounded text-sm text-red-200">
            {projectsError} Data yang tampil mungkin belum terbaru.
            <button type="button" onClick={() => void fetchAllProjects()} disabled={projectsLoading} className="ml-3 underline">Coba lagi</button>
          </div>
        )}
        <AnimatePresence mode="wait">
          <motion.div
            key={currentRoute}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="w-full"
            onAnimationComplete={() => document.getElementById('main-content')?.focus({ preventScroll: true })}
          >
            {currentRoute === 'dashboard' && (
              <DashboardPage
                projects={projects}
                isLoading={projectsLoading}
                loadError={projectsError}
                health={health}
                onSelectProject={handleSelectProject}
                onDeleteProject={handleDeleteProject}
                onDeleteSourceVideo={handleDeleteSourceVideo}
                onRetryJob={handleRetryJob}
                onNavigate={navigate}
                onLoadDemoProject={handleLoadDemoProject}
                onRefreshHealth={refreshHealth}
              />
            )}

            {currentRoute === 'new-project' && (
              settingsLoading || settingsError ? (
                <div role={settingsError ? 'alert' : 'status'} className="p-6 text-sm">
                  {settingsError || 'Memuat pengaturan proyek...'}
                  {settingsError && <button type="button" onClick={fetchSettings} className="ml-3 underline">Coba lagi</button>}
                </div>
              ) : <NewProjectPage
                defaultAspectRatio={settings.defaultAspectRatio}
                defaultPreset={settings.defaultSubtitlePreset}
                defaultChunkSizeMb={settings.chunkSizeMb}
                storageConfig={health?.storageConfig}
                groqConfigured={health?.groqConfigured}
                onUploadSubmit={handleUploadSubmit}
                onUrlSubmit={handleUrlSubmit}
                onNavigate={navigate}
              />
            )}

            {currentRoute === 'processing' &&
              (activeProject ? (
                <ProcessingPage
                  key={activeProject.id}
                  project={activeProject}
                  onCancelJob={handleCancelJob}
                  onRetryJob={handleRetryJob}
                  onNavigate={navigate}
                />
              ) : (
                renderEmptyProjectFallback()
              ))}

            {currentRoute === 'workspace' &&
              (activeProject ? (
                <WorkspacePage
                  key={activeProject.id}
                  project={activeProject}
                  onUpdateClip={handleUpdateClip}
                  onRerenderClip={handleRerenderClip}
                  onRenderAllClips={handleRenderAllClips}
                  onGenerateTitles={(text) => api.generateIndonesianTitles(text)}
                  onNavigate={navigate}
                />
              ) : (
                renderEmptyProjectFallback()
              ))}

            {currentRoute === 'export' &&
              (activeProject ? (
                <ExportPage
                  key={activeProject.id}
                  project={activeProject}
                  onRerenderClip={handleRerenderClip}
                  onRetrySegment={handleRetrySegment}
                  onRenderAllClips={handleRenderAllClips}
                  onDownloadZip={handleDownloadZip}
                  onDeleteSourceVideo={handleDeleteSourceVideo}
                  onDeleteClipFile={handleDeleteClipFile}
                  onNavigate={navigate}
                />
              ) : (
                renderEmptyProjectFallback()
              ))}

            {currentRoute === 'publishing' && (
              <PublishingPage onNavigate={navigate} />
            )}

            {currentRoute === 'settings' && (
              <SettingsPage
                isLoading={settingsLoading}
                loadError={settingsError}
                onRetryLoad={fetchSettings}
                settings={settings}
                health={health}
                onSaveSettings={handleSaveSettings}
                onCleanupTemp={(clearCache, cleanOrphaned) => api.cleanupTempFiles(0, clearCache, cleanOrphaned)}
                onRefreshHealth={refreshHealth}
              />
            )}
          </motion.div>
        </AnimatePresence>
      </main>

      {/* PWA Mobile & Desktop Install Prompt */}
      <PwaInstallPrompt />
    </div>
    </NavigationGuardContext.Provider>
    </MotionConfig>
  );
}
