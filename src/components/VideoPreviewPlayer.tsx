import React, { useEffect, useRef, useState } from 'react';
import { Play, Pause, RotateCcw, Volume2, VolumeX, Film, Layers, AlertCircle, Copy, Check } from 'lucide-react';
import { AspectRatio, CropMode, Hook3Lines, HookConfig, SubtitleStyle, TranscriptSegment, WatermarkConfig } from '../types';
import { resolveMediaUrl } from '../services/api';
import { resolveHookOverlay } from '../utils/hook';

interface VideoPreviewPlayerProps {
  sourceVideoUrl?: string;
  renderedClipUrl?: string;
  isRendered?: boolean;
  isDemo?: boolean;
  startTime: number;
  endTime: number;
  aspectRatio: AspectRatio;
  subtitleStyle: SubtitleStyle;
  transcript: TranscriptSegment[];
  clipTitle: string;
  currentTime: number;
  onTimeUpdate: (time: number) => void;
  onTriggerRender?: () => void;
  isRendering?: boolean;
  watermark?: WatermarkConfig;
  hookConfig?: HookConfig;
  /** Auto-generated hook lines used only where the user's hookConfig leaves a line unset (same rule as the renderer). */
  hookFallback?: { hook3Lines?: Hook3Lines; hookDefault?: string };
  /** Layout the renderer will apply; the live preview frames the source the same way. */
  cropMode?: CropMode;
}

export const VideoPreviewPlayer: React.FC<VideoPreviewPlayerProps> = ({
  sourceVideoUrl,
  renderedClipUrl,
  isRendered,
  isDemo,
  startTime,
  endTime,
  aspectRatio,
  subtitleStyle,
  transcript,
  clipTitle,
  currentTime,
  onTimeUpdate,
  onTriggerRender,
  isRendering,
  watermark,
  hookConfig,
  hookFallback,
  cropMode,
}) => {
  const hook = resolveHookOverlay(hookConfig, {
    hook3Lines: hookFallback?.hook3Lines,
    hookDefault: hookFallback?.hookDefault,
    title: clipTitle,
  });
  const liveLayout =
    cropMode === 'center_crop' || cropMode === 'smart_speaker_track' || cropMode === 'auto_speaker'
      ? 'crop'
      : cropMode === 'fit_bars' || cropMode === 'none'
      ? 'fit'
      : cropMode === 'split_screen'
      ? 'split'
      : 'blur';
  const blurCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [hasVideoError, setHasVideoError] = useState(false);
  const [isH264Supported, setIsH264Supported] = useState(true);
  const [copiedCommand, setCopiedCommand] = useState(false);
  const [previewMode, setPreviewMode] = useState<'rendered' | 'live'>(
    isRendered && renderedClipUrl && !isDemo ? 'rendered' : 'live'
  );
  const [hoverScrub, setHoverScrub] = useState<{
    percent: number;
    time: number;
    spokenText?: string;
  } | null>(null);
  const animRef = useRef<number | null>(null);
  const lastTickRef = useRef<number>(performance.now());
  const bufferingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearBufferingTimer = () => {
    if (bufferingTimerRef.current) {
      clearTimeout(bufferingTimerRef.current);
      bufferingTimerRef.current = null;
    }
  };

  const handleWaiting = () => {
    clearBufferingTimer();
    // Only display "Memuat video..." if buffering/stall lasts > 280ms.
    // This stops micro-decode waits and minor frame updates from flashing the loading badge repeatedly.
    bufferingTimerRef.current = setTimeout(() => {
      setIsBuffering(true);
    }, 280);
  };

  const handleCanPlay = () => {
    clearBufferingTimer();
    setIsBuffering(false);
    setHasVideoError(false);
  };

  const handlePlaying = () => {
    clearBufferingTimer();
    setIsBuffering(false);
    setIsPlaying(true);
    setHasVideoError(false);
  };

  const handleSeeked = () => {
    clearBufferingTimer();
    setIsBuffering(false);
  };

  useEffect(() => {
    return () => {
      clearBufferingTimer();
    };
  }, []);

  // Check browser codec capability (specifically Firefox ESR on Linux which lacks H.264 decoders by default)
  useEffect(() => {
    if (typeof document !== 'undefined') {
      const probe = document.createElement('video');
      const canH264 = probe.canPlayType('video/mp4; codecs="avc1.42E01E"') !== '';
      setIsH264Supported(canH264);
    }
  }, []);

  // Automatically switch to rendered preview when a new render finishes, or live mode when unrendered
  useEffect(() => {
    setHasVideoError(false);
    clearBufferingTimer();
    setIsBuffering(false);
    if (isRendered && renderedClipUrl && !isDemo) {
      setPreviewMode('rendered');
    } else {
      setPreviewMode('live');
    }
  }, [isRendered, renderedClipUrl, isDemo]);

  const rawVideoUrl =
    previewMode === 'rendered' && renderedClipUrl ? renderedClipUrl : sourceVideoUrl;
  const activeVideoUrl = resolveMediaUrl(rawVideoUrl);
  const activeWebmUrl = activeVideoUrl?.endsWith('.mp4')
    ? activeVideoUrl.replace(/\.mp4$/i, '.webm')
    : undefined;
  const isPlayingRenderedFile = Boolean(
    previewMode === 'rendered' && renderedClipUrl && !isDemo
  );

  const handleCopyCodecCommand = (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      navigator.clipboard.writeText('sudo apt update && sudo apt install -y libavcodec-extra ffmpeg');
      setCopiedCommand(true);
      setTimeout(() => setCopiedCommand(false), 3000);
    } catch {
      // fallback
    }
  };

  // Keep currentTime within [startTime, endTime]
  useEffect(() => {
    if (currentTime < startTime || currentTime > endTime) {
      onTimeUpdate(startTime);
      if (videoRef.current && activeVideoUrl && !isDemo) {
        videoRef.current.currentTime = isPlayingRenderedFile ? 0 : startTime;
      }
    }
  }, [startTime, endTime, isPlayingRenderedFile, activeVideoUrl, isDemo]);

  // Sync external currentTime (e.g. clicking transcript segment or trim handle) with <video> element
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || !activeVideoUrl || isDemo) return;

    const targetTime = isPlayingRenderedFile
      ? Math.max(0, currentTime - startTime)
      : currentTime;

    // Only seek if the difference is substantial (> 0.25s) to avoid fighting native playback
    if (Math.abs(vid.currentTime - targetTime) > 0.25) {
      vid.currentTime = targetTime;
    }
  }, [currentTime, startTime, isPlayingRenderedFile, activeVideoUrl, isDemo]);

  // Handle real <video> element playback sync
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || !activeVideoUrl || isDemo) return;

    const clipDur = Math.max(0.5, endTime - startTime);

    const handleTime = () => {
      clearBufferingTimer();
      setIsBuffering(false);

      if (isPlayingRenderedFile) {
        const mappedTime = startTime + vid.currentTime;
        if (vid.currentTime >= clipDur || vid.ended) {
          vid.pause();
          vid.currentTime = 0;
          setIsPlaying(false);
          onTimeUpdate(startTime);
        } else {
          onTimeUpdate(mappedTime);
        }
      } else {
        if (vid.currentTime >= endTime || vid.ended) {
          vid.pause();
          vid.currentTime = startTime;
          setIsPlaying(false);
          onTimeUpdate(startTime);
        } else {
          onTimeUpdate(vid.currentTime);
        }
      }
    };

    const handleEnded = () => {
      clearBufferingTimer();
      setIsBuffering(false);
      setIsPlaying(false);
      vid.currentTime = isPlayingRenderedFile ? 0 : startTime;
      onTimeUpdate(startTime);
    };

    vid.addEventListener('timeupdate', handleTime);
    vid.addEventListener('ended', handleEnded);
    return () => {
      vid.removeEventListener('timeupdate', handleTime);
      vid.removeEventListener('ended', handleEnded);
    };
  }, [activeVideoUrl, isDemo, isPlayingRenderedFile, startTime, endTime, onTimeUpdate]);

  // Handle Demo Mode synthetic studio playback loop + waveform visualizer
  useEffect(() => {
    if (activeVideoUrl && !isDemo) return;

    const step = (now: number) => {
      const dt = (now - lastTickRef.current) / 1000;
      lastTickRef.current = now;

      if (isPlaying) {
        const nextTime = currentTime + dt;
        if (nextTime >= endTime) {
          setIsPlaying(false);
          onTimeUpdate(startTime);
        } else {
          onTimeUpdate(nextTime);
        }
      }
      drawDemoCanvas(currentTime);
      animRef.current = requestAnimationFrame(step);
    };

    lastTickRef.current = performance.now();
    animRef.current = requestAnimationFrame(step);
    return () => {
      if (animRef.current) cancelAnimationFrame(animRef.current);
    };
  }, [isPlaying, currentTime, startTime, endTime, activeVideoUrl, isDemo, aspectRatio]);

  const drawDemoCanvas = (t: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;

    ctx.fillStyle = '#111315';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = 'rgba(255,255,255,0.04)';
    ctx.lineWidth = 1;
    const gridStep = 48;
    for (let x = 0; x < w; x += gridStep) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = 0; y < h; y += gridStep) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    const centerX = w / 2;
    const centerY = h * 0.42;

    const pulse = Math.sin(t * 9) * 0.5 + 0.5;
    ctx.strokeStyle = 'rgba(163, 230, 53, 0.22)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(centerX, centerY, 68 + pulse * 18, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(163, 230, 53, 0.45)';
    ctx.beginPath();
    ctx.arc(centerX, centerY, 54 + pulse * 8, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#1F2428';
    ctx.beginPath();
    ctx.arc(centerX, centerY, 48, 0, Math.PI * 2);
    ctx.fill();

    const barCount = 15;
    const barWidth = 6;
    const barGap = 5;
    const totalBarsWidth = barCount * barWidth + (barCount - 1) * barGap;
    const startX = centerX - totalBarsWidth / 2;
    const waveY = centerY + 95;

    for (let i = 0; i < barCount; i++) {
      const freq = Math.abs(Math.sin(t * 6 + i * 0.7) * Math.cos(t * 3 - i * 0.4));
      const barH = isPlaying ? Math.max(6, freq * 38) : 6;
      ctx.fillStyle = i % 3 === 0 ? '#A3E635' : '#52525B';
      ctx.fillRect(startX + i * (barWidth + barGap), waveY - barH / 2, barWidth, barH);
    }

    ctx.fillStyle = '#A1A1AA';
    ctx.font = '600 12px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText('PRATINJAU SAMPEL DEMO · 30 FPS', centerX, 34);
  };

  const togglePlay = () => {
    if (hasVideoError && videoRef.current) {
      setHasVideoError(false);
      videoRef.current.load();
    }
    if (activeVideoUrl && videoRef.current && !isDemo) {
      if (isPlaying) {
        videoRef.current.pause();
        setIsPlaying(false);
      } else {
        if (isPlayingRenderedFile) {
          const clipDur = Math.max(0.5, endTime - startTime);
          if (videoRef.current.currentTime < 0 || videoRef.current.currentTime >= clipDur) {
            videoRef.current.currentTime = 0;
          }
        } else {
          if (
            videoRef.current.currentTime < startTime ||
            videoRef.current.currentTime >= endTime
          ) {
            videoRef.current.currentTime = startTime;
          }
        }
        videoRef.current
          .play()
          .then(() => {
            setIsPlaying(true);
            setHasVideoError(false);
          })
          .catch((err) => {
            console.warn('[VideoPlay Error]:', err);
            // Fallback: If unmuted playback is blocked by browser gesture policies, retry muted
            if (videoRef.current && !videoRef.current.muted) {
              videoRef.current.muted = true;
              setIsMuted(true);
              videoRef.current
                .play()
                .then(() => {
                  setIsPlaying(true);
                  setHasVideoError(false);
                })
                .catch((muteErr) => {
                  console.warn('[VideoPlay Muted Error]:', muteErr);
                  setIsPlaying(false);
                });
            } else {
              setIsPlaying(false);
            }
          });
      }
    } else {
      setIsPlaying((prev) => !prev);
    }
  };

  const handleRestart = () => {
    onTimeUpdate(startTime);
    if (videoRef.current && activeVideoUrl && !isDemo) {
      videoRef.current.currentTime = isPlayingRenderedFile ? 0 : startTime;
    }
  };

  // User Comfort: Global keyboard shortcuts for effortless clip control
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target as HTMLElement)?.isContentEditable) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        const nextTime = Math.max(startTime, currentTime - 2);
        onTimeUpdate(nextTime);
        if (videoRef.current && activeVideoUrl && !isDemo) {
          videoRef.current.currentTime = isPlayingRenderedFile
            ? Math.max(0, videoRef.current.currentTime - 2)
            : nextTime;
        }
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        const nextTime = Math.min(endTime, currentTime + 2);
        onTimeUpdate(nextTime);
        if (videoRef.current && activeVideoUrl && !isDemo) {
          videoRef.current.currentTime = isPlayingRenderedFile
            ? Math.min(Math.max(0.5, endTime - startTime), videoRef.current.currentTime + 2)
            : nextTime;
        }
      } else if (e.key === 'm' || e.key === 'M') {
        setIsMuted((prev) => !prev);
      } else if (e.key === 'r' || e.key === 'R') {
        handleRestart();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [togglePlay, currentTime, startTime, endTime, onTimeUpdate, activeVideoUrl, isDemo, isPlayingRenderedFile]);

  const formatTimecode = (sec: number) => {
    const mins = Math.floor(sec / 60);
    const secs = Math.floor(sec % 60);
    const tenths = Math.floor((sec % 1) * 10);
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
  };

  const activeSegment = transcript.find(
    (seg) => currentTime >= seg.start && currentTime <= seg.end
  );

  const getActiveChunkWords = () => {
    if (!activeSegment) return [];
    const words =
      activeSegment.words && activeSegment.words.length > 0
        ? activeSegment.words
        : activeSegment.text.split(/\s+/).map((w, idx, arr) => {
            const step = (activeSegment.end - activeSegment.start) / arr.length;
            return {
              word: w,
              start: activeSegment.start + idx * step,
              end: activeSegment.start + (idx + 1) * step,
            };
          });

    const maxPerLine = subtitleStyle.maxWordsPerLine || 4;
    const activeIdx = words.findIndex((w) => currentTime >= w.start && currentTime <= w.end);
    const chunkStart = activeIdx >= 0 ? Math.floor(activeIdx / maxPerLine) * maxPerLine : 0;
    return words.slice(chunkStart, chunkStart + maxPerLine);
  };

  const chunkWords = getActiveChunkWords();

  // Live "blur background" layout: paint a tiny downscaled copy of the frame behind the fitted video.
  useEffect(() => {
    if (liveLayout !== 'blur' || isPlayingRenderedFile || isDemo) return;
    let raf = 0;
    const paint = () => {
      const v = videoRef.current;
      const c = blurCanvasRef.current;
      if (v && c && v.readyState >= 2) {
        try {
          c.getContext('2d')?.drawImage(v, 0, 0, c.width, c.height);
        } catch {}
      }
      raf = requestAnimationFrame(paint);
    };
    raf = requestAnimationFrame(paint);
    return () => cancelAnimationFrame(raf);
  }, [liveLayout, isPlayingRenderedFile, isDemo, activeVideoUrl]);

  const aspectContainerClasses =
    aspectRatio === '9:16'
      ? 'w-[280px] sm:w-[320px] aspect-[9/16]'
      : aspectRatio === '1:1'
      ? 'w-[290px] sm:w-[360px] aspect-square'
      : aspectRatio === '4:5'
      ? 'w-[280px] sm:w-[340px] aspect-[4/5]'
      : 'w-full max-w-[520px] aspect-video';

  const positionClass =
    subtitleStyle.position === 'top'
      ? 'top-14'
      : subtitleStyle.position === 'middle'
      ? 'top-1/2 -translate-y-1/2'
      : aspectRatio === '9:16' || aspectRatio === '4:5'
      ? 'bottom-16'
      : 'bottom-12';

  const clipProgress = Math.min(
    100,
    Math.max(0, ((currentTime - startTime) / Math.max(0.1, endTime - startTime)) * 100)
  );

  return (
    <div className="flex flex-col items-center w-full min-w-0">
      {/* Mode Switcher when Rendered File is Available, or Live Badge with One-Click Render */}
      {!isDemo && renderedClipUrl ? (
        <div className="w-full max-w-[380px] mb-2.5 flex items-center justify-between bg-neutral-950 border border-neutral-800 rounded-lg p-1 text-[11px] font-mono">
          <button
            type="button"
            onClick={() => {
              setIsPlaying(false);
              setPreviewMode('rendered');
            }}
            aria-pressed={previewMode === 'rendered'}
            className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded transition-colors cursor-pointer ${
              previewMode === 'rendered'
                ? 'bg-neutral-800 text-lime-400 font-semibold shadow-xs'
                : 'text-neutral-400 hover:text-neutral-200'
            }`}
          >
            <Film className="w-3.5 h-3.5" />
            <span>MP4 Siap ({aspectRatio})</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setIsPlaying(false);
              setPreviewMode('live');
            }}
            aria-pressed={previewMode === 'live'}
            className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded transition-colors cursor-pointer ${
              previewMode === 'live'
                ? 'bg-neutral-800 text-lime-400 font-semibold shadow-xs'
                : 'text-neutral-400 hover:text-neutral-200'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Pratinjau Live</span>
          </button>
        </div>
      ) : !isDemo && (
        <div className="w-full max-w-[380px] mb-2.5 flex items-center justify-between bg-neutral-950 border border-neutral-800 rounded-lg px-3 py-1.5 text-[11px] font-mono">
          <div className="flex items-center gap-1.5 text-neutral-300">
            <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
            <span>Pratinjau Live (Segmen Sumber)</span>
          </div>
          {onTriggerRender && (
            <button
              type="button"
              onClick={onTriggerRender}
              disabled={isRendering}
              className="px-2.5 py-1 text-[10px] font-bold text-neutral-950 bg-lime-400 hover:bg-lime-300 disabled:opacity-50 rounded transition-colors cursor-pointer flex items-center gap-1"
            >
              <span>{isRendering ? 'Rendering...' : '⚡ Render MP4'}</span>
            </button>
          )}
        </div>
      )}

      {/* Viewport Frame */}
      <div
        onClick={togglePlay}
        className={`relative bg-neutral-950 border border-neutral-800 rounded-xl overflow-hidden select-none flex items-center justify-center cursor-pointer group ${aspectContainerClasses}`}
      >
        {activeVideoUrl && !isDemo && !isPlayingRenderedFile && liveLayout === 'blur' && (
          <canvas
            ref={blurCanvasRef}
            width={36}
            height={64}
            aria-hidden="true"
            className="absolute inset-0 w-full h-full scale-110 blur-xl opacity-70 pointer-events-none"
          />
        )}
        {activeVideoUrl && !isDemo ? (
          <video
            key={`${activeVideoUrl}-${previewMode}`}
            ref={videoRef}
            muted={isMuted}
            playsInline
            preload="auto"
            onLoadedMetadata={() => {
              clearBufferingTimer();
              setIsBuffering(false);
              setHasVideoError(false);
              if (videoRef.current) {
                const targetTime = isPlayingRenderedFile ? 0 : startTime;
                videoRef.current.currentTime = targetTime;
              }
            }}
            onCanPlay={handleCanPlay}
            onWaiting={handleWaiting}
            onPlaying={handlePlaying}
            onSeeked={handleSeeked}
            onPause={() => {
              clearBufferingTimer();
              setIsPlaying(false);
            }}
            onError={() => {
              clearBufferingTimer();
              const mediaErr = videoRef.current?.error;
              setIsPlaying(false);
              setIsBuffering(false);
              if (previewMode === 'rendered' && sourceVideoUrl) {
                // Auto-fallback to live preview if rendered file is not found (e.g. 404 or not yet rendered)
                setPreviewMode('live');
                setHasVideoError(false);
                return;
              }
              if (mediaErr && mediaErr.code === 4) {
                setHasVideoError(true);
              }
            }}
            className={`relative z-[1] w-full h-full ${
              !isPlayingRenderedFile && liveLayout === 'crop' ? 'object-cover' : 'object-contain'
            }`}
          >
            {activeVideoUrl && <source src={activeVideoUrl} type="video/mp4" />}
            {activeWebmUrl && <source src={activeWebmUrl} type="video/webm" />}
          </video>
        ) : (
          <canvas
            ref={canvasRef}
            width={360}
            height={640}
            className="w-full h-full object-cover"
          />
        )}

        {/* Buffering Indicator */}
        {isBuffering && !hasVideoError && (
          <div className="absolute top-12 left-1/2 -translate-x-1/2 z-20 pointer-events-none flex items-center gap-2 px-3 py-1 rounded-full bg-black/85 backdrop-blur-md border border-white/10 text-[11px] text-neutral-200 font-mono shadow-lg transition-all duration-150 animate-in fade-in">
            <span className="w-2.5 h-2.5 rounded-full border-2 border-lime-400 border-t-transparent animate-spin" />
            <span>Memuat video...</span>
          </div>
        )}

        {/* Centered Play Button when Paused */}
        {!isPlaying && !hasVideoError && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none bg-black/25 transition-opacity">
            <div className="w-14 h-14 rounded-full bg-black/60 backdrop-blur-md border border-white/20 flex items-center justify-center shadow-xl text-white transform transition-transform group-hover:scale-110">
              <Play className="w-6 h-6 fill-white ml-0.5" />
            </div>
          </div>
        )}

        {/* Video Error Overlay */}
        {hasVideoError && (
          <div className="absolute inset-0 bg-neutral-950/95 backdrop-blur-md flex flex-col items-center justify-center p-5 text-center gap-2.5 z-20">
            <AlertCircle className="w-7 h-7 text-amber-400" />
            <p className="text-xs font-semibold text-neutral-100">
              {!isH264Supported
                ? 'Codec H.264 Belum Aktif di Firefox Linux'
                : 'Video Sedang Tidak Dapat Dimuat'}
            </p>
            <p className="text-[11px] text-neutral-400 max-w-[260px] leading-relaxed">
              {!isH264Supported
                ? 'Firefox di Linux (Kali/Debian) memerlukan paket libavcodec-extra untuk decoding MP4 secara native, atau gunakan Google Chrome.'
                : 'Koneksi berkas video terputus atau format belum didukung.'}
            </p>
            <div className="flex flex-col gap-1.5 w-full max-w-[240px] mt-1">
              {!isH264Supported && (
                <button
                  type="button"
                  onClick={handleCopyCodecCommand}
                  className="px-2.5 py-1.5 text-[11px] font-semibold text-neutral-950 bg-lime-400 rounded-lg hover:bg-lime-300 transition-colors cursor-pointer flex items-center justify-center gap-1.5 shadow-sm"
                >
                  {copiedCommand ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-neutral-950" />
                      <span>Tersalin ke Clipboard!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5 text-neutral-950" />
                      <span>Salin Perintah sudo apt</span>
                    </>
                  )}
                </button>
              )}
              {renderedClipUrl && previewMode === 'live' && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setPreviewMode('rendered');
                    setHasVideoError(false);
                  }}
                  className="px-2.5 py-1.5 text-[11px] font-semibold text-neutral-200 bg-neutral-800 border border-neutral-700 rounded-lg hover:bg-neutral-700 transition-colors cursor-pointer"
                >
                  🎬 Putar Berkas WebM / Rendered
                </button>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setHasVideoError(false);
                  if (videoRef.current) {
                    videoRef.current.load();
                  }
                }}
                className="px-2.5 py-1 text-[11px] text-neutral-400 hover:text-neutral-200 transition-colors cursor-pointer"
              >
                Coba Putar Ulang
              </button>
            </div>
          </div>
        )}

        {/* Top Safe-Zone Title Overlay */}
        <div className="absolute top-3 left-3 right-3 flex items-center justify-between text-[11px] font-mono text-neutral-300 bg-neutral-950/80 px-2.5 py-1 rounded border border-neutral-800/80 pointer-events-none">
          <span className="truncate max-w-[180px]">{clipTitle}</span>
          <span className="tabular-nums text-lime-400">
            {isPlayingRenderedFile ? `MP4 · ${aspectRatio}` : `LIVE · ${aspectRatio}`}
          </span>
        </div>

        {/* Hook overlay: same resolved text/style the FFmpeg renderer burns in */}
        {!isPlayingRenderedFile &&
          hook.enabled &&
          (currentTime - startTime <= 4.5 || !isPlaying) && (
            <div
              style={{
                top: `${hook.positionOffsetY * 100}%`,
                transform: 'translate(-50%, -50%)',
              }}
              className="absolute left-1/2 z-25 w-[90%] pointer-events-none transition-all duration-75 flex flex-col items-center justify-center text-center select-none"
            >
              {hook.style === 'default' ? (
                <div className="flex flex-col items-center gap-1.5 max-w-[280px]">
                  <div className="bg-neutral-950/90 border border-white/20 rounded-2xl p-3 shadow-2xl backdrop-blur-md flex flex-col items-center text-center ring-1 ring-white/10">
                    <span className="text-lg leading-none mb-1 text-lime-400 font-serif">“</span>
                    <span
                      style={{ fontSize: `${Math.round(15 * hook.scale)}px`, color: hook.primaryColorHex }}
                      className="font-black tracking-tight leading-snug uppercase text-center"
                    >
                      {hook.defaultText}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-0.5">
                  {hook.line1 && (
                    <span
                      style={{ fontSize: `${Math.round(12 * hook.scale)}px` }}
                      className="bg-neutral-950/90 backdrop-blur-md px-3.5 py-1 rounded-full text-white font-black tracking-wider uppercase border border-white/20 shadow-lg"
                    >
                      {hook.line1}
                    </span>
                  )}
                  {hook.line2 && (
                    <span
                      style={
                        hook.style === 'capcut_box'
                          ? { fontSize: `${Math.round(20 * hook.scale)}px`, color: hook.primaryColorHex }
                          : { fontSize: `${Math.round(21 * hook.scale)}px`, backgroundColor: hook.primaryColorHex, color: '#090A0F' }
                      }
                      className={
                        hook.style === 'capcut_box'
                          ? 'bg-black font-black px-4 py-1.5 rounded-lg uppercase tracking-tight shadow-xl border-2 border-neutral-800 my-0.5'
                          : 'font-black px-4 py-1.5 rounded-xl uppercase tracking-tight shadow-2xl my-1 inline-block ring-2 ring-black/40'
                      }
                    >
                      {hook.line2}
                    </span>
                  )}
                  {hook.line3 && (
                    <span
                      style={{ fontSize: `${Math.round(11 * hook.scale)}px` }}
                      className="bg-neutral-950/90 backdrop-blur-md text-neutral-100 font-extrabold px-3 py-0.5 rounded-lg text-center shadow-md border border-white/10"
                    >
                      {hook.line3}
                    </span>
                  )}
                </div>
              )}
            </div>
          )}

        {/* Synchronized Animated Subtitles Overlay (shown in Live Editor or Demo mode; hidden when playing burned-in MP4) */}
        {!isPlayingRenderedFile && activeSegment && chunkWords.length > 0 && (
          <div
            className={`absolute left-4 right-4 ${positionClass} flex justify-center pointer-events-none transition-all duration-100`}
          >
            <div
              style={{
                backgroundColor: subtitleStyle.bgColor,
                fontFamily: subtitleStyle.fontFamily,
                fontSize: `${Math.max(14, Math.min(26, subtitleStyle.fontSize))}px`,
              }}
              className="px-3.5 py-2 rounded-md text-center leading-snug font-extrabold tracking-tight flex flex-wrap items-center justify-center gap-x-1.5 gap-y-0.5 border border-white/10"
            >
              {chunkWords.map((w, idx) => {
                const isWordSpoken = currentTime >= w.start - 0.05;
                const isWordActive =
                  (subtitleStyle.karaokeEnabled || subtitleStyle.mode === 'karaoke') &&
                  currentTime >= w.start - 0.05 &&
                  currentTime <= w.end + 0.08;
                const displayWord = subtitleStyle.allCaps ? w.word.toUpperCase() : w.word;

                // Mode Cumulative: Kata baru muncul saat mulai diucapkan
                if (subtitleStyle.mode === 'cumulative' && !isWordSpoken) {
                  return null;
                }

                return (
                  <span
                    key={`${w.word}-${idx}`}
                    style={{
                      color: isWordActive
                        ? subtitleStyle.highlightColor
                        : subtitleStyle.primaryColor,
                      transform: isWordActive ? 'scale(1.06)' : 'scale(1)',
                    }}
                    className="inline-block transition-transform duration-75"
                  >
                    {displayWord}
                  </span>
                );
              })}
            </div>
          </div>
        )}

        {/* Custom User Watermark Overlay */}
        {watermark?.enabled && watermark?.text && (
          <div
            style={{ opacity: watermark.opacity ?? 0.75 }}
            className={`absolute z-20 pointer-events-none text-xs font-bold tracking-wider font-mono text-white/90 drop-shadow-[0_2px_4px_rgba(0,0,0,0.8)] px-2.5 py-1 ${
              watermark.position === 'top-left'
                ? 'top-3 left-3'
                : watermark.position === 'top-right'
                ? 'top-3 right-3'
                : watermark.position === 'bottom-left'
                ? 'bottom-4 left-3'
                : 'bottom-4 right-3'
            }`}
          >
            {watermark.text}
          </div>
        )}

        {/* Bottom Scrim */}
        <div className="absolute bottom-0 inset-x-0 h-10 bg-black/50 pointer-events-none" />
      </div>

      {/* Transport Controls */}
      <div className="w-full max-w-[380px] mt-3 bg-neutral-900 border border-neutral-800 rounded-md p-2.5 relative">
        {/* Floating Hover Thumbnail / Seeker Preview */}
        {hoverScrub && (
          <div
            style={{
              left: `${Math.max(14, Math.min(86, hoverScrub.percent))}%`,
            }}
            className="absolute -top-20 -translate-x-1/2 z-30 pointer-events-none flex flex-col items-center select-none"
          >
            <div className="w-36 bg-neutral-950/95 border border-lime-400/60 rounded-xl shadow-2xl p-2 flex flex-col justify-between backdrop-blur-md">
              <div className="flex items-center justify-between text-[10px] font-mono border-b border-neutral-800/80 pb-1 mb-1">
                <span className="text-lime-400 font-bold">{formatTimecode(hoverScrub.time)}</span>
                <span className="text-neutral-500 font-semibold">{aspectRatio}</span>
              </div>
              <p className="text-[10px] text-neutral-200 line-clamp-2 leading-tight font-medium text-center">
                {hoverScrub.spokenText || clipTitle}
              </p>
              <div className="w-full bg-neutral-800 h-1 rounded-full overflow-hidden mt-1.5">
                <div
                  style={{ width: `${hoverScrub.percent}%` }}
                  className="h-full bg-lime-400"
                />
              </div>
            </div>
            <div className="w-2 h-2 bg-neutral-950 border-r border-b border-lime-400/60 rotate-45 -mt-1" />
          </div>
        )}

        {/* Scrubbing Bar */}
        <button
          type="button"
          aria-label="Geser posisi video"
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
            const target = startTime + ratio * (endTime - startTime);
            const spoken = transcript.find((s) => target >= s.start && target <= s.end);
            setHoverScrub({
              percent: ratio * 100,
              time: target,
              spokenText: spoken?.text || clipTitle,
            });
          }}
          onMouseLeave={() => setHoverScrub(null)}
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
            const target = startTime + ratio * (endTime - startTime);
            onTimeUpdate(target);
            if (videoRef.current && activeVideoUrl && !isDemo) {
              videoRef.current.currentTime = isPlayingRenderedFile
                ? ratio * (endTime - startTime)
                : target;
            }
          }}
          className="w-full h-3 bg-neutral-800 rounded-sm overflow-hidden cursor-pointer mb-2.5 relative group"
        >
          <div
            style={{ width: `${clipProgress}%` }}
            className="h-full bg-lime-400 transition-all duration-75"
          />
        </button>

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={togglePlay}
              aria-label={isPlaying ? 'Jeda video' : 'Putar video'}
              className="p-1.5 rounded bg-lime-400 text-neutral-950 hover:bg-lime-300 transition-colors cursor-pointer"
              title={isPlaying ? 'Jeda' : 'Putar'}
            >
              {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={handleRestart}
              aria-label="Ulangi dari awal klip"
              className="p-1.5 rounded bg-neutral-800 text-neutral-300 hover:text-white hover:bg-neutral-700 transition-colors cursor-pointer"
              title="Ulang dari awal klip"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setIsMuted(!isMuted)}
              aria-label={isMuted ? 'Suarakan video' : 'Bisukan video'}
              className="p-1.5 rounded bg-neutral-800 text-neutral-300 hover:text-white hover:bg-neutral-700 transition-colors cursor-pointer"
              title={isMuted ? 'Suarakan' : 'Bisukan'}
            >
              {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>
          </div>

          <div className="text-xs font-mono tabular-nums text-neutral-300">
            <span className="text-lime-400 font-semibold">{formatTimecode(currentTime)}</span>
            <span className="mx-1 text-neutral-600">/</span>
            <span>{formatTimecode(endTime)}</span>
          </div>
        </div>
      </div>

      {/* Keyboard Shortcuts Hint for Maximum Comfort (Hidden on mobile touch screens) */}
      <div className="w-full max-w-[380px] mt-2 hidden sm:flex items-center justify-center text-[10px] text-neutral-500 font-mono gap-1.5 select-none">
        <span><kbd className="px-1 py-0.5 rounded bg-neutral-900 border border-neutral-800 text-neutral-400">Spasi</kbd> Putar</span>
        <span>·</span>
        <span><kbd className="px-1 py-0.5 rounded bg-neutral-900 border border-neutral-800 text-neutral-400">←/→</kbd> 2s</span>
        <span>·</span>
        <span><kbd className="px-1 py-0.5 rounded bg-neutral-900 border border-neutral-800 text-neutral-400">M</kbd> Mute</span>
        <span>·</span>
        <span><kbd className="px-1 py-0.5 rounded bg-neutral-900 border border-neutral-800 text-neutral-400">R</kbd> Ulang</span>
      </div>
    </div>
  );
};
