/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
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
  const [currentRoute, setCurrentRoute] = useState<PageRoute>('dashboard');
  const [projects, setProjects] = useState<Project[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string>('');
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [health, setHealth] = useState<BackendHealth | null>(null);
  const [showHelpModal, setShowHelpModal] = useState<boolean>(false);
  const isPollingRef = useRef<boolean>(false);

  const refreshHealth = useCallback(async () => {
    try {
      const h = await api.checkBackendHealth();
      setHealth(h);
    } catch {
      setHealth({
        connected: false,
        pythonServiceReachable: false,
        fasterWhisperAvailable: false,
        localFfmpegAvailable: true,
        ffprobeAvailable: true,
        pythonBackendUrl: settings.pythonBackendUrl,
        geminiConfigured: false,
        tempStorageBytes: 0,
        message: 'Mode Mandiri Aktif',
      });
    }
  }, [settings.pythonBackendUrl]);

  const fetchAllProjects = useCallback(async () => {
    try {
      const serverProjects = await api.listProjects();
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
      if (serverProjects.length > 0 && !activeProjectId) {
        setActiveProjectId(serverProjects[0].id);
      }
    } catch {
      // Keep current projects if transient error occurs
    }
  }, [activeProjectId]);

  useEffect(() => {
    refreshHealth();
    fetchAllProjects();
    api
      .getSettings()
      .then((s) => setSettings(s))
      .catch(() => {});
  }, [refreshHealth, fetchAllProjects]);

  // Poll any non-demo projects that are currently in an active processing state (race-condition safe)
  useEffect(() => {
    const hasProcessing = projects.some(
      (p) =>
        !p.isDemo &&
        ['queued', 'transcribing', 'analyzing', 'rendering'].includes(p.status)
    );
    if (!hasProcessing) return;

    const timer = setInterval(async () => {
      if (isPollingRef.current) return;
      isPollingRef.current = true;
      try {
        const serverProjects = await api.listProjects();
        setProjects((prev) => {
          const demos = prev.filter((p) => p.isDemo);
          return [...serverProjects, ...demos];
        });
      } catch {
        // ignore transient poll errors
      } finally {
        isPollingRef.current = false;
      }
    }, 1200);

    return () => clearInterval(timer);
  }, [projects]);

  const activeProject: Project | null =
    projects.find((p) => p.id === activeProjectId) || projects[0] || null;

  const handleSelectProject = (project: Project, targetRoute: PageRoute) => {
    setActiveProjectId(project.id);
    setCurrentRoute(targetRoute);
  };

  const handleLoadDemoProject = () => {
    const demo = DEMO_PROJECTS[0];
    setProjects((prev) => {
      const exists = prev.some((p) => p.id === demo.id);
      return exists ? prev : [demo, ...prev];
    });
    setActiveProjectId(demo.id);
    setCurrentRoute('workspace');
  };

  const handleDeleteProject = async (projectId: string) => {
    const target = projects.find((p) => p.id === projectId);
    if (target && !target.isDemo) {
      await api.deleteProject(projectId).catch(() => {});
    }
    setProjects((prev) => prev.filter((p) => p.id !== projectId));
    if (activeProjectId === projectId) {
      setActiveProjectId('');
    }
    refreshHealth();
  };

  const handleDeleteSourceVideo = async (projectId: string) => {
    const res = await api.deleteProjectSourceVideo(projectId);
    setProjects((prev) => prev.map((p) => (p.id === projectId ? res.project : p)));
    await refreshHealth();
  };

  const handleDeleteClipFile = async (projectId: string, clipId: string) => {
    const res = await api.deleteRenderedClipFile(projectId, clipId);
    setProjects((prev) => prev.map((p) => (p.id === projectId ? res.project : p)));
    await refreshHealth();
  };

  const handleUploadSubmit = async (
    params: Parameters<typeof api.uploadVideoProject>[0]
  ) => {
    const created = await api.uploadVideoProject(params);
    setProjects((prev) => [created, ...prev]);
    setActiveProjectId(created.id);
    setCurrentRoute('processing');
  };

  const handleUrlSubmit = async (
    params: Parameters<typeof api.createUrlProject>[0]
  ) => {
    const created = await api.createUrlProject(params);
    setProjects((prev) => [created, ...prev]);
    setActiveProjectId(created.id);
    setCurrentRoute('processing');
  };

  const handleCancelJob = async (projectId: string) => {
    const updated = await api.cancelProjectJob(projectId);
    setProjects((prev) => prev.map((p) => (p.id === projectId ? updated : p)));
  };

  const handleRetryJob = async (projectId: string) => {
    const updated = await api.retryProjectJob(projectId);
    setProjects((prev) => prev.map((p) => (p.id === projectId ? updated : p)));
    setActiveProjectId(projectId);
    setCurrentRoute('processing');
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

    const updated = await api.updateClip(projectId, clipId, updates);
    setProjects((prev) => prev.map((p) => (p.id === projectId ? updated : p)));
  };

  const handleRerenderClip = async (projectId: string, clipId: string) => {
    const target = projects.find((p) => p.id === projectId);
    if (target?.isDemo) {
      return;
    }
    const updated = await api.rerenderClip(projectId, clipId);
    setProjects((prev) => prev.map((p) => (p.id === projectId ? updated : p)));
  };

  const handleRetrySegment = async (projectId: string, clipId: string) => {
    const target = projects.find((p) => p.id === projectId);
    if (target?.isDemo) {
      return;
    }
    const updated = await api.retryProjectSegment(projectId, clipId);
    setProjects((prev) => prev.map((p) => (p.id === projectId ? updated : p)));
  };

  const handleRenderAllClips = async (projectId: string) => {
    const target = projects.find((p) => p.id === projectId);
    if (target?.isDemo) {
      return;
    }
    const updated = await api.renderAllClips(projectId);
    setProjects((prev) => prev.map((p) => (p.id === projectId ? updated : p)));
  };

  const handleDownloadZip = async (projectId: string) => {
    const res = await api.downloadProjectZip(projectId, { renderMissing: true });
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
            onClick={() => setCurrentRoute('new-project')}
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
    <div className="min-h-screen bg-neutral-950 text-neutral-100 flex flex-col">
      <Navbar
        currentRoute={currentRoute}
        onNavigate={setCurrentRoute}
        onOpenHelpGuide={() => setShowHelpModal((v) => !v)}
      />

      {/* Animated HelpGuide Modal (Mobile Bottom-Sheet & Desktop Centered Modal) */}
      <AnimatePresence>
        {showHelpModal && (
          <motion.div
            key="help-modal-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={() => setShowHelpModal(false)}
            className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 md:p-6"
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
                onNavigate={setCurrentRoute}
              />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Mobile Secondary Navigation Strip with Smooth Motion Indicator */}
      <div className="flex md:hidden items-center gap-1 px-3 py-2 bg-neutral-900 border-b border-neutral-800 overflow-x-auto no-scrollbar">
        {(
          [
            { id: 'dashboard', label: 'Dashboard' },
            { id: 'new-project', label: 'Proyek Baru' },
            { id: 'workspace', label: 'Workspace' },
            { id: 'export', label: 'Ekspor' },
            { id: 'settings', label: 'Pengaturan' },
          ] as { id: PageRoute; label: string }[]
        ).map((item) => {
          const isActive = currentRoute === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setCurrentRoute(item.id)}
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
      </div>

      <main className="flex-1 overflow-x-hidden">
        <AnimatePresence mode="wait">
          <motion.div
            key={currentRoute}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="w-full"
          >
            {currentRoute === 'dashboard' && (
              <DashboardPage
                projects={projects}
                health={health}
                onSelectProject={handleSelectProject}
                onDeleteProject={handleDeleteProject}
                onDeleteSourceVideo={handleDeleteSourceVideo}
                onRetryJob={handleRetryJob}
                onNavigate={setCurrentRoute}
                onLoadDemoProject={handleLoadDemoProject}
                onRefreshHealth={refreshHealth}
              />
            )}

            {currentRoute === 'new-project' && (
              <NewProjectPage
                defaultAspectRatio={settings.defaultAspectRatio}
                defaultPreset={settings.defaultSubtitlePreset}
                storageConfig={health?.storageConfig}
                groqConfigured={health?.groqConfigured}
                onUploadSubmit={handleUploadSubmit}
                onUrlSubmit={handleUrlSubmit}
                onNavigate={setCurrentRoute}
              />
            )}

            {currentRoute === 'processing' &&
              (activeProject ? (
                <ProcessingPage
                  project={activeProject}
                  onCancelJob={handleCancelJob}
                  onRetryJob={handleRetryJob}
                  onNavigate={setCurrentRoute}
                />
              ) : (
                renderEmptyProjectFallback()
              ))}

            {currentRoute === 'workspace' &&
              (activeProject ? (
                <WorkspacePage
                  project={activeProject}
                  onUpdateClip={handleUpdateClip}
                  onRerenderClip={handleRerenderClip}
                  onGenerateTitles={(text) => api.generateIndonesianTitles(text)}
                  onNavigate={setCurrentRoute}
                />
              ) : (
                renderEmptyProjectFallback()
              ))}

            {currentRoute === 'export' &&
              (activeProject ? (
                <ExportPage
                  project={activeProject}
                  onRerenderClip={handleRerenderClip}
                  onRetrySegment={handleRetrySegment}
                  onRenderAllClips={handleRenderAllClips}
                  onDownloadZip={handleDownloadZip}
                  onDeleteSourceVideo={handleDeleteSourceVideo}
                  onDeleteClipFile={handleDeleteClipFile}
                  onNavigate={setCurrentRoute}
                />
              ) : (
                renderEmptyProjectFallback()
              ))}

            {currentRoute === 'publishing' && (
              <PublishingPage onNavigate={setCurrentRoute} />
            )}

            {currentRoute === 'settings' && (
              <SettingsPage
                settings={settings}
                health={health}
                onSaveSettings={handleSaveSettings}
                onCleanupTemp={(clearCache) => api.cleanupTempFiles(0, clearCache)}
                onRefreshHealth={refreshHealth}
              />
            )}
          </motion.div>
        </AnimatePresence>
      </main>

      {/* PWA Mobile & Desktop Install Prompt */}
      <PwaInstallPrompt />
    </div>
  );
}
