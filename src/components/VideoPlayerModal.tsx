import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import {
  AlertCircle,
  Check,
  Copy,
  FileVideo,
  FolderOpen,
  Info,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  RotateCw,
  Subtitles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { MovieEntry } from '../types/movie';
import { formatEpisodeCode } from '../utils/filenameParser';
import {
  inspectMediabunnyTracks,
  MediabunnyAudioSyncPlayer,
  primeAudioContext,
  type MediabunnyAudioStatus,
  type MediabunnyAudioTrackMeta,
} from '../utils/mediabunnyAudioPlayer';
import {
  createSubtitleVttUrl,
  formatTrackLanguage,
  inferSubtitleMeta,
  inspectMkvTracks,
  isSubtitleFileName,
  type EmbeddedTrackInfo,
  type LoadedSubtitleTrack,
} from '../utils/subtitleUtils';

interface BrowserAudioTrack {
  id: string;
  kind: string;
  label: string;
  language: string;
  enabled: boolean;
}

interface BrowserAudioTrackList {
  length: number;
  [index: number]: BrowserAudioTrack;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
}

interface VideoElementWithAudioTracks extends HTMLVideoElement {
  audioTracks?: BrowserAudioTrackList;
}

interface VideoPlayerModalProps {
  movie: MovieEntry | null;
  videoFile: File | null;
  initialSubtitles?: File[];
  onClose: () => void;
  onSelectLocalFile?: (movieId: string, file: File) => void;
  onReconnectFolder?: () => void;
  onProgressUpdate?: (
    movieId: string,
    positionSeconds: number,
    durationSeconds: number,
    markWatched?: boolean
  ) => void;
}

const VOLUME_STORAGE_KEY = 'acervocine_player_volume';

function getSavedVolume(): number {
  try {
    const raw = localStorage.getItem(VOLUME_STORAGE_KEY);
    if (raw !== null) {
      const parsed = Number(raw);
      if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 1) {
        return parsed;
      }
    }
  } catch {
    // Ignore storage failures
  }
  return 0.9;
}

function formatVideoTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

function detectOperaBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  if (/\b(OPR|Opera)\b/i.test(navigator.userAgent)) return true;
  const uaData = (
    navigator as unknown as {
      userAgentData?: { brands?: Array<{ brand: string }> };
    }
  ).userAgentData;
  return Boolean(uaData?.brands?.some((b) => /opera/i.test(b.brand)));
}

export function VideoPlayerModal({
  movie,
  videoFile,
  initialSubtitles = [],
  onClose,
  onSelectLocalFile,
  onReconnectFolder,
  onProgressUpdate,
}: VideoPlayerModalProps) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [playbackError, setPlaybackError] = useState(false);
  const [playbackErrorDetail, setPlaybackErrorDetail] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const [copiedFlag, setCopiedFlag] = useState(false);
  const [showAudioFlagTip, setShowAudioFlagTip] = useState(false);

  const [audioTracks, setAudioTracks] = useState<
    Array<{ index: number; label: string; enabled: boolean }>
  >([]);
  const [embeddedTracks, setEmbeddedTracks] = useState<EmbeddedTrackInfo[]>([]);
  const [mbTracks, setMbTracks] = useState<MediabunnyAudioTrackMeta[]>([]);
  const [mbSupportedContainer, setMbSupportedContainer] = useState(false);
  const [selectedMbTrackIndex, setSelectedMbTrackIndex] = useState(0);
  const [useMediabunnyEngine, setUseMediabunnyEngine] = useState(false);
  const [mbStatus, setMbStatus] = useState<MediabunnyAudioStatus>('idle');
  const [mbErrorDetail, setMbErrorDetail] = useState('');

  const [engineVolume, setEngineVolume] = useState<number>(() => getSavedVolume());
  const [engineMuted, setEngineMuted] = useState(false);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);

  const [subtitles, setSubtitles] = useState<LoadedSubtitleTrack[]>([]);
  const [activeSubId, setActiveSubId] = useState<string>('off');
  const [pipWindow, setPipWindow] = useState<Window | null>(null);
  const [pipContainer, setPipContainer] = useState<HTMLDivElement | null>(null);
  const [pipStageSlot, setPipStageSlot] = useState<HTMLDivElement | null>(null);
  const [pipMaximized, setPipMaximized] = useState(false);
  const [isNativePip, setIsNativePip] = useState(false);
  const [needsFullscreenTap, setNeedsFullscreenTap] = useState(false);
  const [resumedBannerTime, setResumedBannerTime] = useState<number | null>(null);
  const [stageHost] = useState<HTMLDivElement | null>(() =>
    typeof document !== 'undefined' ? document.createElement('div') : null
  );

  const videoRef = useRef<VideoElementWithAudioTracks | null>(null);
  const playerStageRef = useRef<HTMLDivElement>(null);
  const mainStageSlotRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const subtitleInputRef = useRef<HTMLInputElement>(null);
  const subtitleUrlsRef = useRef<string[]>([]);
  const autoSelectedPtRef = useRef(false);
  const mbPlayerRef = useRef<MediabunnyAudioSyncPlayer | null>(null);
  const selectedMbTrackRef = useRef(0);
  const engineVolumeRef = useRef(engineVolume);
  const engineMutedRef = useRef(engineMuted);
  const hideControlsTimerRef = useRef<number | null>(null);
  const savedResumeRef = useRef<{ time: number; shouldPlay: boolean } | null>(null);
  const pipTransferShouldPlayRef = useRef<boolean | null>(null);
  const pipPrevBoundsRef = useRef<{ x: number; y: number; w: number; h: number } | null>(null);
  const pendingFullscreenRef = useRef(false);
  const clickTimerRef = useRef<number | null>(null);
  const appliedInitialResumeRef = useRef<string | null>(null);
  const lastSavedProgressRef = useRef<{ movieId: string; pos: number; at: number } | null>(null);
  const lastFullscreenExitAtRef = useRef(0);
  const onProgressUpdateRef = useRef(onProgressUpdate);
  const currentMovieRef = useRef(movie);

  engineVolumeRef.current = engineVolume;
  engineMutedRef.current = engineMuted;
  onProgressUpdateRef.current = onProgressUpdate;
  currentMovieRef.current = movie;

  const scheduleHideControls = useCallback(() => {
    if (hideControlsTimerRef.current !== null) {
      window.clearTimeout(hideControlsTimerRef.current);
      hideControlsTimerRef.current = null;
    }
    setControlsVisible(true);
    hideControlsTimerRef.current = window.setTimeout(() => {
      if (videoRef.current && !videoRef.current.paused) {
        setControlsVisible(false);
      }
    }, 2800);
  }, []);

  useEffect(() => {
    return () => {
      if (hideControlsTimerRef.current !== null) {
        window.clearTimeout(hideControlsTimerRef.current);
      }
      if (clickTimerRef.current !== null) {
        window.clearTimeout(clickTimerRef.current);
      }
    };
  }, []);

  const revokeAllSubtitles = useCallback(() => {
    for (const url of subtitleUrlsRef.current) {
      URL.revokeObjectURL(url);
    }
    subtitleUrlsRef.current = [];
  }, []);

  const commitPlaybackProgress = useCallback(
    (force = false, markWatchedOverride?: boolean) => {
      const m = currentMovieRef.current;
      const v = videoRef.current;
      if (!m || !v) return;
      const pos = v.currentTime;
      const dur = v.duration;
      if (!Number.isFinite(pos) || !Number.isFinite(dur) || dur <= 0) return;

      const isNearEnd = dur > 30 ? pos / dur >= 0.94 || dur - pos <= 45 : pos / dur >= 0.96;
      const shouldMarkWatched = Boolean(markWatchedOverride || isNearEnd);

      // Avoid overwriting a saved timestamp with 0 before initial resume seek finishes
      if (!shouldMarkWatched && pos < 2) return;

      const last = lastSavedProgressRef.current;
      const now = Date.now();
      if (
        !force &&
        !shouldMarkWatched &&
        last &&
        last.movieId === m.id &&
        Math.abs(pos - last.pos) < 3 &&
        now - last.at < 4000
      ) {
        return;
      }

      lastSavedProgressRef.current = { movieId: m.id, pos, at: now };
      onProgressUpdateRef.current?.(m.id, shouldMarkWatched ? 0 : pos, dur, shouldMarkWatched);
    },
    []
  );

  const handleRequestClose = useCallback(() => {
    commitPlaybackProgress(true);
    if (pipWindow) {
      try {
        pipWindow.close();
      } catch {
        // Ignore close errors
      }
      setPipStageSlot(null);
      setPipContainer(null);
      setPipWindow(null);
      setPipMaximized(false);
    }
    onClose();
  }, [commitPlaybackProgress, pipWindow, onClose]);

  useEffect(() => {
    if (!movie) return;
    const onUnload = () => {
      commitPlaybackProgress(true);
    };
    window.addEventListener('pagehide', onUnload);
    window.addEventListener('beforeunload', onUnload);
    return () => {
      commitPlaybackProgress(true);
      window.removeEventListener('pagehide', onUnload);
      window.removeEventListener('beforeunload', onUnload);
    };
  }, [movie?.id, commitPlaybackProgress]);

  useEffect(() => {
    if (resumedBannerTime === null) return;
    const t = window.setTimeout(() => setResumedBannerTime(null), 6500);
    return () => window.clearTimeout(t);
  }, [resumedBannerTime]);

  useEffect(() => {
    setPlaybackError(false);
    setPlaybackErrorDetail('');
    setAudioTracks([]);
    setEmbeddedTracks([]);
    setMbTracks([]);
    setMbSupportedContainer(false);
    setSelectedMbTrackIndex(0);
    selectedMbTrackRef.current = 0;
    setUseMediabunnyEngine(false);
    setMbStatus('idle');
    setMbErrorDetail('');
    setShowAudioFlagTip(false);
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setControlsVisible(true);
    setResumedBannerTime(null);
    autoSelectedPtRef.current = false;
    appliedInitialResumeRef.current = null;
    lastSavedProgressRef.current = null;

    if (!videoFile) {
      setObjectUrl(null);
      return;
    }

    const url = URL.createObjectURL(videoFile);
    setObjectUrl(url);

    let cancelled = false;
    void inspectMkvTracks(videoFile).then((tracks) => {
      if (!cancelled) {
        setEmbeddedTracks(tracks);
      }
    });

    void inspectMediabunnyTracks(videoFile).then((result) => {
      if (cancelled) return;
      setMbSupportedContainer(result.supportedContainer);
      setMbTracks(result.tracks);
      if (result.tracks.length === 0) return;

      let chosenIdx = result.recommendedTrackIndex;
      let recTrack = result.tracks[chosenIdx];
      const nativeAudioCount = videoRef.current?.audioTracks?.length ?? 0;

      // If recommended track cannot decode in WebCodecs (e.g., Opera GX lacking proprietary AAC)
      // and primary track 0 uses AC-3/DTS/unsupported codec, fall back to a WASM-decodable track
      // instead of letting native <video> play silent track 0.
      if (recTrack && !recTrack.canDecode && result.tracks[0]?.isBrowserUnsupportedCodec) {
        const decodableAlt = result.tracks.find((t) => t.canDecode);
        if (decodableAlt) {
          chosenIdx = decodableAlt.index;
          recTrack = decodableAlt;
        }
      }

      selectedMbTrackRef.current = chosenIdx;
      setSelectedMbTrackIndex(chosenIdx);

      const needsDecoderForCodec = Boolean(recTrack?.isBrowserUnsupportedCodec && recTrack.canDecode);
      const needsDecoderForPtDefault =
        result.tracks.length > 1 &&
        chosenIdx !== 0 &&
        nativeAudioCount <= 1 &&
        Boolean(recTrack?.canDecode);

      if (needsDecoderForCodec || needsDecoderForPtDefault) {
        setUseMediabunnyEngine(true);
      } else if (recTrack?.isBrowserUnsupportedCodec && !recTrack.canDecode) {
        setMbStatus('error');
        setMbErrorDetail(
          `A faixa de áudio usa codec ${recTrack.codec?.toUpperCase() || recTrack.internalCodec}, sem suporte direto no navegador.`
        );
      }
    });

    return () => {
      cancelled = true;
      URL.revokeObjectURL(url);
    };
  }, [videoFile]);

  // Attach / dispose Mediabunny Web Audio decoder whenever activated for the current video
  useEffect(() => {
    if (!useMediabunnyEngine || !videoFile || !objectUrl || playbackError) {
      if (mbPlayerRef.current) {
        mbPlayerRef.current.dispose();
        mbPlayerRef.current = null;
      }
      if (!useMediabunnyEngine && videoRef.current) {
        videoRef.current.muted = false;
      }
      return;
    }

    const videoEl = videoRef.current;
    if (!videoEl) return;

    const player = new MediabunnyAudioSyncPlayer(
      videoFile,
      selectedMbTrackRef.current,
      videoEl,
      engineVolumeRef.current,
      engineMutedRef.current,
      {
        onStatusChange: (status, detail) => {
          setMbStatus(status);
          setMbErrorDetail(detail ?? '');
        },
        onVolumeChange: (vol, muted) => {
          setEngineVolume(vol);
          setEngineMuted(muted);
          try {
            localStorage.setItem(VOLUME_STORAGE_KEY, String(vol));
          } catch {
            // Ignore storage failures
          }
        },
      }
    );
    mbPlayerRef.current = player;

    void player.attach().catch((err) => {
      setMbStatus('error');
      setMbErrorDetail(err instanceof Error ? err.message : 'Erro ao iniciar decodificador de áudio.');
    });

    return () => {
      if (mbPlayerRef.current === player) {
        mbPlayerRef.current = null;
      }
      player.dispose();
    };
  }, [useMediabunnyEngine, videoFile, objectUrl, playbackError]);

  useEffect(() => {
    const onFullscreenChange = () => {
      const pipFs = pipWindow?.document?.fullscreenElement;
      const active = Boolean(document.fullscreenElement || pipFs);
      if (active) {
        setNeedsFullscreenTap(false);
      } else {
        lastFullscreenExitAtRef.current = Date.now();
      }
      setIsFullscreen(active);
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    pipWindow?.document?.addEventListener('fullscreenchange', onFullscreenChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      pipWindow?.document?.removeEventListener('fullscreenchange', onFullscreenChange);
    };
  }, [pipWindow]);

  // Track native Picture-in-Picture state on the <video> element
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const onEnterPip = () => setIsNativePip(true);
    const onLeavePip = () => setIsNativePip(false);
    v.addEventListener('enterpictureinpicture', onEnterPip);
    v.addEventListener('leavepictureinpicture', onLeavePip);
    setIsNativePip(document.pictureInPictureElement === v);
    return () => {
      v.removeEventListener('enterpictureinpicture', onEnterPip);
      v.removeEventListener('leavepictureinpicture', onLeavePip);
    };
  }, [objectUrl, playbackError]);

  // Move live stageHost DOM node seamlessly between main modal and Document PiP without unmounting <video>
  useLayoutEffect(() => {
    if (!movie || !stageHost) return;
    const targetSlot = pipStageSlot ?? mainStageSlotRef.current;
    if (!targetSlot) return;
    if (stageHost.parentElement === targetSlot) return;

    const wasAlreadyMounted = Boolean(stageHost.parentElement);
    const v = videoRef.current;
    const shouldResumePlay = Boolean(
      pipTransferShouldPlayRef.current ?? (v && !v.paused && !v.ended)
    );
    pipTransferShouldPlayRef.current = null;
    const savedTime = v ? v.currentTime : 0;

    stageHost.className = 'w-full flex-1 min-h-0 flex flex-col';
    targetSlot.appendChild(stageHost);

    if (wasAlreadyMounted && v) {
      if (Number.isFinite(savedTime) && Math.abs(v.currentTime - savedTime) > 0.5) {
        v.currentTime = savedTime;
      }
      if (shouldResumePlay && v.paused) {
        void v.play().catch(async () => {
          if (useMediabunnyEngine) {
            v.muted = true;
            await v.play().catch(() => {});
          }
        });
      }
    }
  }, [movie, stageHost, pipStageSlot, pipContainer, useMediabunnyEngine]);

  // Close floating window if modal closes or video changes
  useEffect(() => {
    if (!movie && pipWindow) {
      try {
        pipWindow.close();
      } catch {
        // Ignore close errors
      }
      setPipStageSlot(null);
      setPipContainer(null);
      setPipWindow(null);
    }
  }, [movie, pipWindow]);

  useEffect(() => {
    return () => {
      if (pipWindow) {
        try {
          pipWindow.close();
        } catch {
          // Ignore close errors
        }
      }
    };
  }, [pipWindow]);

  const appendSubtitleFiles = useCallback(async (files: File[], autoSelectFirst = false) => {
    if (files.length === 0) return;
    const loaded: LoadedSubtitleTrack[] = [];
    for (const f of files) {
      if (!isSubtitleFileName(f.name)) continue;
      try {
        const vttUrl = await createSubtitleVttUrl(f);
        subtitleUrlsRef.current.push(vttUrl);
        const meta = inferSubtitleMeta(f.name);
        loaded.push({
          id: `sub_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          label: `${meta.label} (${f.name})`,
          language: meta.language,
          vttUrl,
        });
      } catch {
        // Skip invalid subtitle file
      }
    }
    if (loaded.length === 0) return;

    setSubtitles((prev) => [...prev, ...loaded]);
    if (autoSelectFirst) {
      const ptPreferred = loaded.find((s) => s.language.startsWith('pt')) ?? loaded[0];
      setActiveSubId(ptPreferred.id);
    }
  }, []);

  useEffect(() => {
    revokeAllSubtitles();
    setSubtitles([]);
    setActiveSubId('off');

    if (movie && initialSubtitles.length > 0) {
      void appendSubtitleFiles(initialSubtitles, true);
    }

    return () => {
      revokeAllSubtitles();
    };
  }, [movie?.id, initialSubtitles, appendSubtitleFiles, revokeAllSubtitles]);

  // Sync HTML5 video textTracks whenever activeSubId, subtitles list, or PiP window changes
  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    const textTracks = videoEl.textTracks;
    if (!textTracks) return;

    const activeIndex = subtitles.findIndex((s) => s.id === activeSubId);
    for (let i = 0; i < textTracks.length; i++) {
      textTracks[i].mode = i === activeIndex ? 'showing' : 'disabled';
    }
  }, [activeSubId, subtitles, objectUrl, pipWindow]);

  const syncAudioTracks = useCallback(() => {
    const videoEl = videoRef.current;
    const list = videoEl?.audioTracks;
    if (!list || list.length === 0) {
      setAudioTracks([]);
      return;
    }

    const embeddedAudio = embeddedTracks.filter((t) => t.kind === 'audio');
    if (!autoSelectedPtRef.current && list.length > 1) {
      let ptIndex = -1;
      for (let i = 0; i < list.length; i++) {
        const t = list[i];
        const mkvMeta = embeddedAudio[i];
        const combined = `${t.language || ''} ${t.label || ''} ${mkvMeta?.language || ''} ${
          mkvMeta?.name || ''
        }`.toLowerCase();
        if (/\b(por|pt|pt-br|pob|bra|portug[uê]s|dublado|dub|nacional)\b/.test(combined)) {
          ptIndex = i;
          break;
        }
      }
      if (ptIndex >= 0) {
        autoSelectedPtRef.current = true;
        if (!list[ptIndex].enabled) {
          for (let i = 0; i < list.length; i++) {
            list[i].enabled = i === ptIndex;
          }
        }
      }
    }

    const parsed: Array<{ index: number; label: string; enabled: boolean }> = [];
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      const mkvMeta = embeddedAudio[i];
      const lang = t.language || mkvMeta?.language || '';
      const langName = lang ? formatTrackLanguage(lang) : '';
      const rawLabel = t.label || mkvMeta?.name || '';
      const label =
        rawLabel && langName && !rawLabel.toLowerCase().includes(langName.toLowerCase())
          ? `${langName} — ${rawLabel}`
          : rawLabel || langName || `Faixa ${i + 1}`;
      parsed.push({
        index: i,
        label,
        enabled: t.enabled,
      });
    }
    setAudioTracks(parsed);
  }, [embeddedTracks]);

  useEffect(() => {
    syncAudioTracks();
  }, [syncAudioTracks]);

  const handleSelectNativeAudioTrack = (index: number) => {
    const videoEl = videoRef.current;
    const list = videoEl?.audioTracks;
    if (!list || list.length === 0) return;

    const current = videoEl.currentTime;
    for (let i = 0; i < list.length; i++) {
      list[i].enabled = i === index;
    }
    if (!videoEl.paused) {
      videoEl.currentTime = current;
    }
    syncAudioTracks();
  };

  const handleSelectMbAudioTrack = (index: number) => {
    primeAudioContext();
    selectedMbTrackRef.current = index;
    setSelectedMbTrackIndex(index);

    const chosenTrack = mbTracks[index];
    if (useMediabunnyEngine && mbPlayerRef.current) {
      void mbPlayerRef.current.switchTrack(index);
      return;
    }

    const nativeCount = videoRef.current?.audioTracks?.length ?? 0;
    if (nativeCount > 1 && chosenTrack && !chosenTrack.isBrowserUnsupportedCodec) {
      handleSelectNativeAudioTrack(index);
      return;
    }

    if (chosenTrack?.canDecode) {
      setUseMediabunnyEngine(true);
    }
  };

  const handleVolumeSliderChange = (nextVol: number) => {
    primeAudioContext();
    const clamped = Math.max(0, Math.min(1, nextVol));
    setEngineVolume(clamped);
    if (clamped > 0 && engineMuted) {
      setEngineMuted(false);
      mbPlayerRef.current?.setMuted(false);
    }
    mbPlayerRef.current?.setVolume(clamped);
    void mbPlayerRef.current?.unlockAudio();
    try {
      localStorage.setItem(VOLUME_STORAGE_KEY, String(clamped));
    } catch {
      // Ignore storage failures
    }
  };

  const handleToggleEngineMute = useCallback(() => {
    primeAudioContext();
    setEngineMuted((prev) => {
      const next = !prev;
      mbPlayerRef.current?.setMuted(next);
      return next;
    });
    void mbPlayerRef.current?.unlockAudio();
  }, []);

  const handleTogglePlayPause = useCallback(() => {
    primeAudioContext();
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      void v.play().catch(() => {});
      void mbPlayerRef.current?.unlockAudio();
    } else {
      v.pause();
    }
    scheduleHideControls();
  }, [scheduleHideControls]);

  const handleSeekBy = useCallback(
    (deltaSeconds: number) => {
      const v = videoRef.current;
      if (!v) return;
      const target = Math.max(0, Math.min(v.duration || 0, v.currentTime + deltaSeconds));
      v.currentTime = target;
      setCurrentTime(target);
      scheduleHideControls();
    },
    [scheduleHideControls]
  );

  const handleExitFloatingToFullscreen = useCallback(async () => {
    const v = videoRef.current;
    if (v && document.pictureInPictureElement === v) {
      await document.exitPictureInPicture().catch(() => {});
      try {
        await playerStageRef.current?.requestFullscreen();
      } catch {
        setNeedsFullscreenTap(true);
      }
      return;
    }
    if (pipWindow && v) {
      const wasPlaying = !v.paused && !v.ended;
      pipTransferShouldPlayRef.current = wasPlaying;
      savedResumeRef.current = {
        time: v.currentTime || 0,
        shouldPlay: wasPlaying,
      };
      try {
        window.focus();
      } catch {
        // Ignore focus restrictions
      }
      flushSync(() => {
        setPipStageSlot(null);
        setPipContainer(null);
        setPipWindow(null);
        setPipMaximized(false);
      });
      try {
        pipWindow.close();
      } catch {
        // Ignore
      }
      try {
        window.focus();
      } catch {
        // Ignore focus restrictions
      }
      const stage = playerStageRef.current;
      if (stage) {
        try {
          await stage.requestFullscreen();
          setNeedsFullscreenTap(false);
        } catch {
          setNeedsFullscreenTap(true);
        }
      }
      return;
    }
    const stage = playerStageRef.current;
    if (!stage) return;
    const targetDoc = stage.ownerDocument || document;
    if (targetDoc.fullscreenElement) {
      await targetDoc.exitFullscreen().catch(() => {});
    } else {
      try {
        await stage.requestFullscreen();
      } catch {
        setNeedsFullscreenTap(true);
      }
    }
  }, [pipWindow]);

  const handleTogglePipMaximize = useCallback(() => {
    if (!pipWindow) return;
    if (!pipMaximized) {
      pipPrevBoundsRef.current = {
        x: pipWindow.screenX,
        y: pipWindow.screenY,
        w: pipWindow.outerWidth,
        h: pipWindow.outerHeight,
      };
      const scr = window.screen as Screen & { availLeft?: number; availTop?: number };
      const targetLeft = scr.availLeft ?? 0;
      const targetTop = scr.availTop ?? 0;
      const targetW = scr.availWidth || window.screen.width;
      const targetH = scr.availHeight || window.screen.height;
      try {
        pipWindow.moveTo(targetLeft, targetTop);
        pipWindow.resizeTo(targetW, targetH);
      } catch {
        // Ignore if browser limits resize/move
      }
      setPipMaximized(true);
    } else {
      const prev = pipPrevBoundsRef.current;
      const fallbackW = Math.min(854, Math.max(480, Math.floor(window.screen.availWidth * 0.72)));
      const fallbackH = Math.min(520, Math.max(320, Math.floor(window.screen.availHeight * 0.72)));
      try {
        if (prev && prev.w > 100 && prev.h > 100) {
          pipWindow.moveTo(prev.x, prev.y);
          pipWindow.resizeTo(prev.w, prev.h);
        } else {
          pipWindow.resizeTo(fallbackW, fallbackH);
        }
      } catch {
        // Ignore
      }
      setPipMaximized(false);
    }
    scheduleHideControls();
  }, [pipWindow, pipMaximized, scheduleHideControls]);

  const handleToggleFullscreen = useCallback(async () => {
    if (pipWindow) {
      handleTogglePipMaximize();
      return;
    }

    const stage = playerStageRef.current;
    if (!stage) return;

    const v = videoRef.current;
    if (v && document.pictureInPictureElement === v) {
      await handleExitFloatingToFullscreen();
      return;
    }

    const targetDoc = stage.ownerDocument || document;
    if (targetDoc.fullscreenElement) {
      await targetDoc.exitFullscreen().catch(() => {});
    } else {
      try {
        await stage.requestFullscreen();
        setNeedsFullscreenTap(false);
      } catch {
        setNeedsFullscreenTap(true);
      }
    }
  }, [pipWindow, handleTogglePipMaximize, handleExitFloatingToFullscreen]);

  useEffect(() => {
    if (!pipContainer && pendingFullscreenRef.current) {
      pendingFullscreenRef.current = false;
      window.focus();
      const stage = playerStageRef.current;
      if (stage) {
        void stage.requestFullscreen().catch(() => {
          setNeedsFullscreenTap(true);
        });
      }
    }
  }, [pipContainer]);

  const computedHeaderTitle = movie
    ? movie.mediaType === 'series'
      ? `${movie.title} · ${formatEpisodeCode(movie.seasonNumber, movie.episodeNumber)}${
          movie.episodeTitle ? ` — ${movie.episodeTitle}` : ''
        }`
      : `${movie.title}${movie.year ? ` (${movie.year})` : ''}`
    : 'Acervo Cine';

  useEffect(() => {
    if (!movie || !objectUrl || typeof navigator === 'undefined' || !('mediaSession' in navigator)) {
      return;
    }
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: computedHeaderTitle,
        artist: 'Acervo Cine',
        artwork: movie.posterUrl ? [{ src: movie.posterUrl }] : [],
      });
      navigator.mediaSession.setActionHandler('play', () => {
        primeAudioContext();
        void videoRef.current?.play().catch(() => {});
        void mbPlayerRef.current?.unlockAudio();
      });
      navigator.mediaSession.setActionHandler('pause', () => {
        videoRef.current?.pause();
      });
      navigator.mediaSession.setActionHandler('seekbackward', (details) => {
        handleSeekBy(-(details.seekOffset ?? 10));
      });
      navigator.mediaSession.setActionHandler('seekforward', (details) => {
        handleSeekBy(details.seekOffset ?? 10);
      });
      navigator.mediaSession.setActionHandler('seekto', (details) => {
        if (typeof details.seekTime === 'number' && videoRef.current) {
          videoRef.current.currentTime = details.seekTime;
          setCurrentTime(details.seekTime);
        }
      });
    } catch {
      // Ignore MediaSession errors
    }
  }, [movie, objectUrl, computedHeaderTitle, handleSeekBy]);

  const handleToggleFloatingWindow = useCallback(async () => {
    primeAudioContext();
    const v = videoRef.current;
    if (!v) return;

    if (pipWindow) {
      const wasPlaying = !v.paused && !v.ended;
      pipTransferShouldPlayRef.current = wasPlaying;
      savedResumeRef.current = {
        time: v.currentTime || 0,
        shouldPlay: wasPlaying,
      };
      try {
        pipWindow.close();
      } catch {
        // Ignore
      }
      setPipStageSlot(null);
      setPipContainer(null);
      setPipWindow(null);
      setPipMaximized(false);
      return;
    }

    if (document.pictureInPictureElement === v) {
      await document.exitPictureInPicture().catch(() => {});
      return;
    }

    const isOpera = detectOperaBrowser();
    const docPip = (
      window as unknown as {
        documentPictureInPicture?: {
          requestWindow: (opts?: { width?: number; height?: number }) => Promise<Window>;
        };
      }
    ).documentPictureInPicture;

    // Opera / Opera GX can crash & restart when calling documentPictureInPicture.requestWindow;
    // use native Picture-in-Picture directly on Opera browsers.
    if (docPip && !isOpera && window.self === window.top) {
      try {
        const wasPlaying = !v.paused && !v.ended;
        pipTransferShouldPlayRef.current = wasPlaying;
        savedResumeRef.current = {
          time: v.currentTime || 0,
          shouldPlay: wasPlaying,
        };
        const win = await docPip.requestWindow({
          width: Math.min(854, Math.max(480, Math.floor(window.screen.availWidth * 0.72))),
          height: Math.min(520, Math.max(320, Math.floor(window.screen.availHeight * 0.72))),
        });

        for (const node of Array.from(
          document.head.querySelectorAll('style, link[rel="stylesheet"]')
        )) {
          const clone = node.cloneNode(true) as HTMLElement;
          if (clone instanceof HTMLLinkElement && node instanceof HTMLLinkElement) {
            clone.href = node.href;
          }
          win.document.head.appendChild(clone);
        }
        win.document.title = computedHeaderTitle;
        win.document.documentElement.className = 'dark';
        win.document.body.className =
          'bg-[#0B0D11] text-white m-0 p-0 overflow-hidden select-none';

        const container = win.document.createElement('div');
        container.className = 'w-screen h-screen flex flex-col bg-black overflow-hidden';
        win.document.body.appendChild(container);

        win.addEventListener('pagehide', () => {
          const pipVideo = videoRef.current;
          if (pipVideo) {
            const playingNow = !pipVideo.paused && !pipVideo.ended;
            if (pipTransferShouldPlayRef.current === null) {
              pipTransferShouldPlayRef.current = playingNow;
            }
            if (pipVideo.currentTime > 0) {
              savedResumeRef.current = {
                time: pipVideo.currentTime,
                shouldPlay: playingNow,
              };
            }
          }
          setPipStageSlot(null);
          setPipContainer(null);
          setPipWindow(null);
          setPipMaximized(false);
        });

        try {
          win.focus();
        } catch {
          // Ignore focus errors
        }

        setPipMaximized(false);
        setPipContainer(container);
        setPipWindow(win);
        return;
      } catch {
        savedResumeRef.current = null;
        pipTransferShouldPlayRef.current = null;
        // Fall through to native video Picture-in-Picture
      }
    }

    if (document.pictureInPictureEnabled && typeof v.requestPictureInPicture === 'function') {
      try {
        v.disablePictureInPicture = false;
        if (v.readyState < 1) {
          await new Promise<void>((resolve) => {
            const onReady = () => {
              v.removeEventListener('loadedmetadata', onReady);
              resolve();
            };
            v.addEventListener('loadedmetadata', onReady, { once: true });
            window.setTimeout(onReady, 800);
          });
        }
        await v.requestPictureInPicture();
      } catch {
        // Ignore if PiP is blocked by browser
      }
    }
  }, [pipWindow, computedHeaderTitle]);

  useEffect(() => {
    if (!movie) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        const inFs = Boolean(
          document.fullscreenElement || pipWindow?.document?.fullscreenElement
        );
        if (inFs || Date.now() - lastFullscreenExitAtRef.current < 300) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        if (pipWindow && e.view === pipWindow) {
          void handleToggleFloatingWindow();
        } else {
          handleRequestClose();
        }
        return;
      }

      if (!useMediabunnyEngine || playbackError) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'SELECT' || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')
      ) {
        return;
      }
      if (e.code === 'Space' || e.key === 'k' || e.key === 'K') {
        e.preventDefault();
        handleTogglePlayPause();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handleSeekBy(-10);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleSeekBy(10);
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        handleToggleEngineMute();
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        void handleToggleFullscreen();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    pipWindow?.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      pipWindow?.removeEventListener('keydown', onKeyDown);
    };
  }, [
    movie,
    useMediabunnyEngine,
    playbackError,
    pipWindow,
    handleRequestClose,
    handleToggleFloatingWindow,
    handleTogglePlayPause,
    handleSeekBy,
    handleToggleEngineMute,
    handleToggleFullscreen,
  ]);

  if (!movie) return null;

  const fullDisplayPath = `${movie.driveName}/${movie.relativePath}`;
  const headerTitle =
    movie.mediaType === 'series'
      ? `${movie.title} · ${formatEpisodeCode(movie.seasonNumber, movie.episodeNumber)}${
          movie.episodeTitle ? ` — ${movie.episodeTitle}` : ''
        }`
      : `${movie.title}${movie.year ? ` (${movie.year})` : ''}`;

  const embeddedAudioTracks = embeddedTracks.filter((t) => t.kind === 'audio');
  const isLikelyDualAudio =
    mbTracks.length > 1 ||
    embeddedAudioTracks.length > 1 ||
    /\bdual\b/i.test(`${movie.fileName} ${movie.audioInfo ?? ''}`);
  const activeMbTrack = mbTracks[selectedMbTrackIndex];

  const handleCopyPath = async () => {
    try {
      await navigator.clipboard.writeText(fullDisplayPath);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleCopyFlagUrl = async () => {
    try {
      await navigator.clipboard.writeText('chrome://flags/#enable-experimental-web-platform-features');
      setCopiedFlag(true);
      setTimeout(() => setCopiedFlag(false), 2500);
    } catch {
      // Ignore clipboard failures
    }
  };

  const progressPct = duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;
  const isFloatingActive = Boolean(pipWindow || isNativePip);
  const isOperaBrowser = detectOperaBrowser();
  const canUsePip =
    typeof window !== 'undefined' &&
    Boolean(
      (!isOperaBrowser && 'documentPictureInPicture' in window && window.self === window.top) ||
        (typeof document !== 'undefined' && document.pictureInPictureEnabled)
    );

  const renderVideoStage = (inPip: boolean) => (
    <div
      ref={playerStageRef}
      onMouseMove={() => {
        if (useMediabunnyEngine) scheduleHideControls();
      }}
      onMouseLeave={() => {
        if (useMediabunnyEngine && isPlaying) setControlsVisible(false);
      }}
      className={`relative bg-black flex items-center justify-center select-none overflow-hidden ${
        isFullscreen ? 'w-screen h-screen' : 'flex-1 min-h-[180px] w-full'
      }`}
    >
      {objectUrl && !playbackError ? (
        <>
          <video
            key={objectUrl}
            ref={videoRef}
            src={objectUrl}
            controls={!useMediabunnyEngine}
            autoPlay
            playsInline
            preload="metadata"
            onClick={
              useMediabunnyEngine
                ? (e) => {
                    if (e.detail >= 2) {
                      if (clickTimerRef.current !== null) {
                        window.clearTimeout(clickTimerRef.current);
                        clickTimerRef.current = null;
                      }
                      return;
                    }
                    if (clickTimerRef.current !== null) {
                      window.clearTimeout(clickTimerRef.current);
                    }
                    clickTimerRef.current = window.setTimeout(() => {
                      clickTimerRef.current = null;
                      handleTogglePlayPause();
                    }, 180);
                  }
                : undefined
            }
            onDoubleClick={
              useMediabunnyEngine || inPip
                ? () => {
                    if (clickTimerRef.current !== null) {
                      window.clearTimeout(clickTimerRef.current);
                      clickTimerRef.current = null;
                    }
                    void handleToggleFullscreen();
                  }
                : undefined
            }
            onLoadedMetadata={(e) => {
              if (!useMediabunnyEngine && e.currentTarget.muted) {
                e.currentTarget.muted = false;
              }
              const vidDur = e.currentTarget.duration;
              const resume = savedResumeRef.current;
              const resumeKey = movie && objectUrl ? `${movie.id}::${objectUrl}` : null;
              if (resume) {
                savedResumeRef.current = null;
                if (resumeKey) appliedInitialResumeRef.current = resumeKey;
                if (resume.time > 0.25 && Number.isFinite(vidDur)) {
                  e.currentTarget.currentTime = Math.min(
                    resume.time,
                    Math.max(0, vidDur - 0.1)
                  );
                }
                if (resume.shouldPlay) {
                  void e.currentTarget.play().catch(() => {});
                } else {
                  e.currentTarget.pause();
                }
              } else if (resumeKey && appliedInitialResumeRef.current !== resumeKey) {
                appliedInitialResumeRef.current = resumeKey;
                const savedPos = movie?.playbackPositionSeconds ?? 0;
                if (
                  savedPos >= 2 &&
                  Number.isFinite(vidDur) &&
                  vidDur > 10 &&
                  savedPos < vidDur - 5
                ) {
                  e.currentTarget.currentTime = savedPos;
                  setCurrentTime(savedPos);
                  setResumedBannerTime(savedPos);
                }
              }
              syncAudioTracks();
              setDuration(vidDur || 0);
            }}
            onDurationChange={(e) => setDuration(e.currentTarget.duration || 0)}
            onTimeUpdate={(e) => {
              setCurrentTime(e.currentTarget.currentTime || 0);
              commitPlaybackProgress(false);
            }}
            onSeeked={() => {
              commitPlaybackProgress(true);
            }}
            onEnded={() => {
              commitPlaybackProgress(true, true);
            }}
            onPlay={() => {
              setIsPlaying(true);
              scheduleHideControls();
            }}
            onPause={() => {
              setIsPlaying(false);
              setControlsVisible(true);
              commitPlaybackProgress(true);
            }}
            onError={() => {
              const videoCodec = embeddedTracks.find((t) => t.kind === 'video')?.codecId || '';
              const audioCodecs = embeddedTracks
                .filter((t) => t.kind === 'audio')
                .map((t) => t.codecId.replace(/^A_/, ''))
                .filter(Boolean);
              const errCode = videoRef.current?.error?.code;
              const hints: string[] = [];
              if (videoCodec.includes('HEVC') || videoCodec.includes('H265')) {
                hints.push('vídeo em HEVC/x265');
              } else if (videoCodec) {
                hints.push(`vídeo ${videoCodec.replace(/^V_/, '')}`);
              }
              if (audioCodecs.length > 0) {
                hints.push(`áudio ${audioCodecs.join('/')}`);
              }
              const codecNote = hints.length > 0 ? ` (${hints.join(', ')})` : '';
              setPlaybackErrorDetail(
                `Este navegador não conseguiu reproduzir o formato ${movie.extension}${codecNote}${
                  errCode ? ` [cód. ${errCode}]` : ''
                }. Navegadores como o Opera GX costumam bloquear codecs proprietários de .mkv/H.264/HEVC — tente abrir este site no Google Chrome ou Microsoft Edge, ou copie o caminho acima.`
              );
              setPlaybackError(true);
            }}
            className={`w-full h-full object-contain outline-none ${
              isFullscreen || inPip ? 'max-h-screen' : 'max-h-[calc(100dvh-10.5rem)]'
            }`}
          >
            {subtitles.map((sub, idx) => (
              <track
                key={sub.id}
                kind="subtitles"
                src={sub.vttUrl}
                srcLang={sub.language}
                label={sub.label}
                default={sub.id === activeSubId || (activeSubId === 'off' && idx === -1)}
              />
            ))}
          </video>

          {/* Resume from where user left off toast */}
          {resumedBannerTime !== null && !isNativePip && (
            <div
              className="absolute top-3 left-3 z-20 flex items-center gap-2.5 rounded-lg bg-[#0F1218]/90 border border-amber-400/35 px-3 py-1.5 text-xs text-slate-100 shadow-lg backdrop-blur-sm"
              onClick={(e) => e.stopPropagation()}
            >
              <span>
                Retomando de{' '}
                <strong className="font-mono text-amber-300">
                  {formatVideoTime(resumedBannerTime)}
                </strong>
              </span>
              <button
                type="button"
                onClick={() => {
                  const v = videoRef.current;
                  if (v) {
                    v.currentTime = 0;
                    setCurrentTime(0);
                    onProgressUpdateRef.current?.(movie.id, 0, v.duration || 0, false);
                  }
                  setResumedBannerTime(null);
                }}
                className="px-2 py-0.5 rounded bg-white/[0.1] hover:bg-white/[0.2] text-[11px] font-medium text-white transition-colors"
              >
                Do início
              </button>
            </div>
          )}

          {/* Fallback Fullscreen prompt if browser blocked cross-window fullscreen activation */}
          {needsFullscreenTap && !isFullscreen && !inPip && (
            <div
              className="absolute top-3 right-3 z-20 flex items-center gap-2 rounded-lg bg-[#0F1218]/95 border border-amber-400/40 px-3 py-2 text-xs text-white shadow-xl backdrop-blur-sm"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={() => {
                  setNeedsFullscreenTap(false);
                  void playerStageRef.current?.requestFullscreen().catch(() => {});
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold transition-colors"
              >
                <Maximize className="h-3.5 w-3.5" />
                Clique para Tela cheia
              </button>
              <button
                type="button"
                onClick={() => setNeedsFullscreenTap(false)}
                className="p-1 text-slate-400 hover:text-white"
                aria-label="Dispensar"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Clear action strip below native browser popup (e.g., Opera GX Video Popout) */}
          {!inPip && isNativePip && (
            <div
              className="absolute inset-x-0 bottom-14 sm:bottom-16 z-10 flex flex-col items-center justify-center px-4 pointer-events-none"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="pointer-events-auto max-w-xl rounded-xl bg-[#0F1218]/95 border border-white/[0.12] px-4 py-3 shadow-2xl flex flex-col sm:flex-row items-center gap-3 text-center sm:text-left">
                <p className="text-xs text-slate-300 leading-relaxed">
                  No popup nativo deste navegador, o próprio navegador bloqueia tela cheia e duplo clique dentro da minijanela.
                </p>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      void handleToggleFloatingWindow();
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs whitespace-nowrap transition-colors"
                  >
                    <PictureInPicture2 className="h-3.5 w-3.5" />
                    Trazer de volta
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void handleExitFloatingToFullscreen();
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.1] hover:bg-white/[0.18] text-white font-medium text-xs whitespace-nowrap transition-colors"
                  >
                    <Maximize className="h-3.5 w-3.5 text-amber-400" />
                    Tela cheia
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Unified Cinema Controls when Mediabunny Web Audio decoder is active */}
          {useMediabunnyEngine && (
            <div
              className={`absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/95 via-black/75 to-transparent pt-8 pb-2.5 px-3 sm:px-4 transition-opacity duration-200 ${
                controlsVisible || !isPlaying || mbStatus === 'suspended'
                  ? 'opacity-100'
                  : 'opacity-0 pointer-events-none'
              }`}
              onClick={(e) => e.stopPropagation()}
            >
              {/* Scrubber */}
              <div className="mb-2 flex items-center">
                <input
                  type="range"
                  min={0}
                  max={duration || 0}
                  step={0.25}
                  value={currentTime}
                  onChange={(e) => {
                    const target = Number(e.target.value);
                    setCurrentTime(target);
                    if (videoRef.current) {
                      videoRef.current.currentTime = target;
                    }
                    scheduleHideControls();
                  }}
                  aria-label="Linha do tempo do vídeo"
                  style={{
                    background: `linear-gradient(to right, #f59e0b ${progressPct}%, rgba(255,255,255,0.22) ${progressPct}%)`,
                  }}
                  className="w-full h-1.5 rounded-full appearance-none cursor-pointer accent-amber-400"
                />
              </div>

              {/* Action row */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1 sm:gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={handleTogglePlayPause}
                    className="p-1.5 rounded-md text-white hover:bg-white/15 transition-colors shrink-0"
                    aria-label={isPlaying ? 'Pausar' : 'Reproduzir'}
                    title={isPlaying ? 'Pausar (Espaço)' : 'Reproduzir (Espaço)'}
                  >
                    {isPlaying ? (
                      <Pause className="h-4 w-4 fill-current" />
                    ) : (
                      <Play className="h-4 w-4 fill-current" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => handleSeekBy(-10)}
                    className="p-1.5 rounded-md text-slate-200 hover:text-white hover:bg-white/15 transition-colors shrink-0"
                    aria-label="Voltar 10 segundos"
                    title="Voltar 10s"
                  >
                    <RotateCcw className="h-4 w-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => handleSeekBy(10)}
                    className="p-1.5 rounded-md text-slate-200 hover:text-white hover:bg-white/15 transition-colors shrink-0"
                    aria-label="Avançar 10 segundos"
                    title="Avançar 10s"
                  >
                    <RotateCw className="h-4 w-4" />
                  </button>

                  {/* Unified Volume & Mute */}
                  <div className="inline-flex items-center gap-1.5 pl-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={handleToggleEngineMute}
                      className="p-1.5 rounded-md text-white hover:bg-white/15 transition-colors"
                      aria-label={engineMuted ? 'Ativar áudio' : 'Silenciar áudio'}
                      title={engineMuted ? 'Ativar áudio (M)' : 'Silenciar áudio (M)'}
                    >
                      {engineMuted || engineVolume === 0 ? (
                        <VolumeX className="h-4 w-4 text-rose-400" />
                      ) : (
                        <Volume2 className="h-4 w-4 text-amber-400" />
                      )}
                    </button>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={engineMuted ? 0 : engineVolume}
                      onChange={(e) => handleVolumeSliderChange(Number(e.target.value))}
                      aria-label="Volume"
                      className="w-14 sm:w-20 h-1 accent-amber-400 cursor-pointer"
                    />
                    <span className="hidden sm:inline-block font-mono tabular-nums text-[11px] text-slate-300 w-8">
                      {Math.round((engineMuted ? 0 : engineVolume) * 100)}%
                    </span>
                  </div>

                  <span className="font-mono tabular-nums text-[11px] sm:text-xs text-slate-200 pl-1 whitespace-nowrap truncate">
                    {formatVideoTime(currentTime)} / {formatVideoTime(duration)}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {mbStatus === 'suspended' && (
                    <button
                      type="button"
                      onClick={() => {
                        primeAudioContext();
                        void mbPlayerRef.current?.unlockAudio();
                      }}
                      className="px-2.5 py-1 rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs whitespace-nowrap shrink-0 transition-colors"
                    >
                      Ativar som
                    </button>
                  )}
                  {canUsePip && (
                    <button
                      type="button"
                      onClick={() => {
                        void handleToggleFloatingWindow();
                      }}
                      className={`p-1.5 rounded-md transition-colors ${
                        isFloatingActive
                          ? 'bg-amber-500 text-slate-950 hover:bg-amber-400'
                          : 'text-slate-200 hover:text-white hover:bg-white/15'
                      }`}
                      aria-label={isFloatingActive ? 'Voltar para o navegador' : 'Abrir em janela flutuante'}
                      title={
                        isFloatingActive
                          ? 'Voltar para o navegador'
                          : 'Janela flutuante (permite minimizar o navegador)'
                      }
                    >
                      <PictureInPicture2 className="h-4 w-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      void handleToggleFullscreen();
                    }}
                    className="p-1.5 rounded-md text-slate-200 hover:text-white hover:bg-white/15 transition-colors"
                    aria-label={
                      inPip
                        ? pipMaximized
                          ? 'Restaurar tamanho da janela'
                          : 'Expandir janela flutuante'
                        : isFullscreen
                          ? 'Sair da tela cheia'
                          : 'Tela cheia'
                    }
                    title={
                      inPip
                        ? pipMaximized
                          ? 'Restaurar tamanho da janela (F)'
                          : 'Expandir janela ao máximo (F)'
                        : isFullscreen
                          ? 'Sair da tela cheia (F)'
                          : 'Tela cheia (F)'
                    }
                  >
                    {(inPip ? pipMaximized : isFullscreen) ? (
                      <Minimize className="h-4 w-4" />
                    ) : (
                      <Maximize className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>
            </div>
          )}
        </>
      ) : (
        <div className="max-w-lg text-center px-6 py-8 space-y-4 overflow-y-auto max-h-full">
          <AlertCircle className="h-10 w-10 text-amber-400 mx-auto" />
          <h4 className="font-display text-base font-semibold text-white">
            {playbackError
              ? 'Formato de áudio/vídeo não suportado por este navegador'
              : 'Arquivo local indisponível nesta sessão'}
          </h4>
          <p className="text-sm text-slate-400 leading-relaxed">
            {playbackError
              ? playbackErrorDetail ||
                `O navegador não conseguiu decodificar o áudio/vídeo deste ${movie.extension} (comum em faixas DTS/AC3, HEVC ou no Opera). Tente abrir no Google Chrome / Microsoft Edge ou copie o caminho no topo.`
              : 'Para reproduzir aqui dentro do app, selecione a pasta do seu HD abaixo (o navegador zera a permissão de pastas ao recarregar a página dentro desta janela). Se abrir o app em uma aba própria fora da janela embutida, a conexão direta com o HD fica salva.'}
          </p>

          {!playbackError && (
            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
              {onReconnectFolder && (
                <button
                  type="button"
                  onClick={onReconnectFolder}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition-colors"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  Reconectar Pasta do HD
                </button>
              )}
              {onSelectLocalFile && (
                <>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-slate-100 font-medium text-xs transition-colors"
                  >
                    <FileVideo className="h-3.5 w-3.5" />
                    Selecionar Só Este Vídeo
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="video/*,.mkv,.avi,.mov,.m4v,.wmv,.webm,.ts,.m2ts,.mpg,.mpeg,.flv,.vob"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) {
                        onSelectLocalFile(movie.id, f);
                        e.target.value = '';
                      }
                    }}
                  />
                </>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );

  return (
    <>
      <div
        className="fixed inset-0 z-[60] flex items-center justify-center bg-black/90 p-2 sm:p-4"
        role="dialog"
        aria-modal="true"
        onClick={handleRequestClose}
      >
        <div
          className="w-full max-w-5xl max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)] flex flex-col rounded-xl bg-[#0F1218] border border-white/[0.1] overflow-hidden shadow-2xl"
          onClick={(e) => e.stopPropagation()}
          onPointerDownCapture={() => {
            primeAudioContext();
            void mbPlayerRef.current?.unlockAudio();
          }}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes('Files')) {
              e.preventDefault();
            }
          }}
          onDrop={(e) => {
            e.preventDefault();
            const droppedSubs = Array.from(e.dataTransfer.files).filter((f) =>
              isSubtitleFileName(f.name)
            );
            if (droppedSubs.length > 0) {
              void appendSubtitleFiles(droppedSubs, true);
            }
          }}
        >
          <div className="flex items-center justify-between px-3.5 py-2.5 sm:px-5 sm:py-3 border-b border-white/[0.08] gap-3 shrink-0">
            <div className="min-w-0">
              <h3 className="font-display text-sm sm:text-base font-semibold text-white leading-snug truncate">
                {headerTitle}
              </h3>
              <p className="font-mono text-[11px] sm:text-xs text-slate-400 truncate mt-0.5">
                {fullDisplayPath}
              </p>
            </div>
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCopyPath}
                className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs font-medium text-slate-200 transition-colors whitespace-nowrap shrink-0"
                title="Copiar caminho do arquivo"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                <span className="hidden sm:inline">{copied ? 'Caminho copiado' : 'Copiar caminho'}</span>
              </button>
              <button
                type="button"
                onClick={handleRequestClose}
                className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.08] transition-colors shrink-0"
                aria-label="Fechar player"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Audio & Subtitle Control Bar */}
          {objectUrl && !playbackError && (
            <div className="px-3.5 py-2 sm:px-5 sm:py-2.5 bg-[#131720] border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-2 sm:gap-3 shrink-0 max-h-[26dvh] overflow-y-auto">
              <div className="flex flex-wrap items-center gap-2.5 sm:gap-4 min-w-0">
                {/* Audio Track Control */}
                {mbTracks.length > 1 ? (
                  <label className="inline-flex items-center gap-1.5 sm:gap-2 text-xs text-slate-300 min-w-0">
                    <Volume2 className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                    <span className="whitespace-nowrap hidden sm:inline">Áudio:</span>
                    <select
                      value={selectedMbTrackIndex}
                      onChange={(e) => handleSelectMbAudioTrack(Number(e.target.value))}
                      className="rounded-md bg-[#0B0D11] border border-white/[0.12] px-2 sm:px-2.5 py-1 text-xs text-white focus:outline-none focus:border-amber-400 max-w-[175px] sm:max-w-[260px]"
                    >
                      {mbTracks.map((t) => (
                        <option key={t.id} value={t.index} disabled={!t.canDecode}>
                          {t.displayLabel}
                          {!t.canDecode ? ' (sem suporte)' : ''}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : audioTracks.length > 1 ? (
                  <label className="inline-flex items-center gap-1.5 sm:gap-2 text-xs text-slate-300 min-w-0">
                    <Volume2 className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                    <span className="whitespace-nowrap hidden sm:inline">Áudio:</span>
                    <select
                      value={Math.max(
                        0,
                        audioTracks.findIndex((t) => t.enabled)
                      )}
                      onChange={(e) => handleSelectNativeAudioTrack(Number(e.target.value))}
                      className="rounded-md bg-[#0B0D11] border border-white/[0.12] px-2 sm:px-2.5 py-1 text-xs text-white focus:outline-none focus:border-amber-400 max-w-[175px] sm:max-w-[260px]"
                    >
                      {audioTracks.map((t) => (
                        <option key={t.index} value={t.index}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : activeMbTrack && useMediabunnyEngine ? (
                  <div className="inline-flex items-center gap-1.5 text-xs text-slate-300 whitespace-nowrap">
                    <Volume2 className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                    <span className="truncate max-w-[190px] sm:max-w-none">
                      Áudio: {activeMbTrack.displayLabel}
                    </span>
                  </div>
                ) : isLikelyDualAudio && !mbSupportedContainer ? (
                  <button
                    type="button"
                    onClick={() => setShowAudioFlagTip((v) => !v)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs text-slate-300 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Volume2 className="h-3.5 w-3.5 text-amber-400" />
                    <span>
                      {embeddedAudioTracks.length > 1
                        ? `Dual Áudio (${embeddedAudioTracks
                            .map((t) => formatTrackLanguage(t.language))
                            .join(' / ')})`
                        : 'Dual Áudio detectado'}
                    </span>
                    <Info className="h-3.5 w-3.5 text-slate-400" />
                  </button>
                ) : null}

                {/* Subtitle Selector */}
                <div className="inline-flex items-center gap-1.5 sm:gap-2 text-xs text-slate-300 min-w-0">
                  <Subtitles className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                  <span className="whitespace-nowrap hidden sm:inline">Legenda:</span>
                  <select
                    value={activeSubId}
                    onChange={(e) => setActiveSubId(e.target.value)}
                    className="rounded-md bg-[#0B0D11] border border-white/[0.12] px-2 sm:px-2.5 py-1 text-xs text-white focus:outline-none focus:border-amber-400 max-w-[145px] sm:max-w-[230px]"
                  >
                    <option value="off">Sem legenda</option>
                    {subtitles.map((sub) => (
                      <option key={sub.id} value={sub.id}>
                        {sub.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                {useMediabunnyEngine && mbStatus === 'suspended' && (
                  <button
                    type="button"
                    onClick={() => {
                      primeAudioContext();
                      void mbPlayerRef.current?.unlockAudio();
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-md bg-amber-500 hover:bg-amber-400 text-xs font-semibold text-slate-950 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Volume2 className="h-3.5 w-3.5" />
                    Ativar som
                  </button>
                )}
                {canUsePip && (
                  <button
                    type="button"
                    onClick={() => {
                      void handleToggleFloatingWindow();
                    }}
                    className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      isFloatingActive
                        ? 'bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold'
                        : 'bg-white/[0.07] hover:bg-white/[0.14] text-slate-100'
                    }`}
                    title="Abrir em janela separada para poder minimizar o navegador"
                  >
                    <PictureInPicture2 className="h-3.5 w-3.5 text-current" />
                    <span>{isFloatingActive ? 'Trazer de volta' : 'Janela flutuante'}</span>
                  </button>
                )}
                {isFloatingActive && (
                  <button
                    type="button"
                    onClick={() => {
                      void handleExitFloatingToFullscreen();
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-md bg-white/[0.07] hover:bg-white/[0.14] text-xs font-medium text-slate-100 transition-colors whitespace-nowrap shrink-0"
                    title="Abrir o vídeo em tela cheia no player"
                  >
                    <Maximize className="h-3.5 w-3.5 text-amber-400" />
                    <span>Tela cheia</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => subtitleInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-md bg-white/[0.07] hover:bg-white/[0.14] text-xs font-medium text-slate-100 transition-colors whitespace-nowrap shrink-0"
                >
                  <Subtitles className="h-3.5 w-3.5 text-amber-400" />
                  <span className="hidden sm:inline">Carregar Legenda (.srt / .vtt)</span>
                  <span className="sm:hidden">Legenda (.srt)</span>
                </button>
                <input
                  ref={subtitleInputRef}
                  type="file"
                  accept=".srt,.vtt,.ass,.ssa"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files && e.target.files.length > 0) {
                      void appendSubtitleFiles(Array.from(e.target.files), true);
                      e.target.value = '';
                    }
                  }}
                />
              </div>
            </div>
          )}

          {/* Inline decoder notice only if an unsupported codec error happens */}
          {objectUrl && !playbackError && mbStatus === 'error' && mbErrorDetail && (
            <div className="px-4 sm:px-5 py-2 bg-rose-500/10 border-b border-rose-500/20 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-200 shrink-0">
              <span>{mbErrorDetail}</span>
              {useMediabunnyEngine && (
                <button
                  type="button"
                  onClick={() => setUseMediabunnyEngine(false)}
                  className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/20 text-white font-medium whitespace-nowrap shrink-0"
                >
                  Voltar ao áudio padrão
                </button>
              )}
            </div>
          )}

          {/* Fallback Dual Audio Flag tip only for containers Mediabunny cannot parse */}
          {objectUrl && !playbackError && showAudioFlagTip && !mbSupportedContainer && audioTracks.length <= 1 && (
            <div className="px-4 sm:px-5 py-2.5 bg-amber-500/10 border-b border-amber-500/20 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-100 shrink-0">
              <p className="leading-relaxed">
                Para este formato antigo, o navegador oculta faixas extras por padrão. Você pode habilitar{' '}
                <code className="px-1.5 py-0.5 rounded bg-black/40 text-amber-300">
                  chrome://flags/#enable-experimental-web-platform-features
                </code>{' '}
                ou carregar uma legenda <code>.srt</code> ao lado.
              </p>
              <button
                type="button"
                onClick={handleCopyFlagUrl}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold whitespace-nowrap shrink-0 transition-colors"
              >
                {copiedFlag ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                {copiedFlag ? 'Link copiado' : 'Copiar link da opção'}
              </button>
            </div>
          )}

          {pipContainer ? (
            <div className="flex-1 min-h-[200px] bg-black flex flex-col items-center justify-center px-6 py-10 text-center space-y-4">
              <PictureInPicture2 className="h-10 w-10 text-amber-400" />
              <div className="space-y-1.5 max-w-md">
                <h4 className="font-display text-base font-semibold text-white">
                  Reproduzindo em janela flutuante
                </h4>
                <p className="text-sm text-slate-400 leading-relaxed">
                  Você já pode minimizar o navegador — o vídeo continua na janela separada com áudio e controles ativos.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    void handleToggleFloatingWindow();
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition-colors"
                >
                  <PictureInPicture2 className="h-3.5 w-3.5" />
                  Trazer vídeo de volta
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void handleExitFloatingToFullscreen();
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] text-white font-medium text-xs transition-colors"
                >
                  <Maximize className="h-3.5 w-3.5 text-amber-400" />
                  Tela cheia
                </button>
              </div>
            </div>
          ) : (
            <div
              ref={mainStageSlotRef}
              className="flex-1 min-h-[180px] w-full flex flex-col bg-black overflow-hidden"
            />
          )}
        </div>
      </div>

      {stageHost && createPortal(renderVideoStage(Boolean(pipWindow)), stageHost)}

      {pipContainer &&
        createPortal(
          <div
            className="relative w-full h-full flex flex-col bg-black overflow-hidden"
            onClick={(e) => e.stopPropagation()}
            onPointerDownCapture={() => {
              primeAudioContext();
              void mbPlayerRef.current?.unlockAudio();
            }}
          >
            <div
              className={`px-3 py-1.5 bg-[#131720]/95 backdrop-blur-sm border-b border-white/[0.08] flex items-center justify-between gap-2 shrink-0 transition-opacity duration-200 ${
                pipMaximized
                  ? `absolute top-0 inset-x-0 z-20 ${
                      controlsVisible || !isPlaying
                        ? 'opacity-100'
                        : 'opacity-0 pointer-events-none'
                    }`
                  : ''
              }`}
            >
              <span className="font-display text-xs font-semibold text-white truncate">
                {headerTitle}
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                {mbTracks.length > 1 && (
                  <select
                    value={selectedMbTrackIndex}
                    onChange={(e) => handleSelectMbAudioTrack(Number(e.target.value))}
                    aria-label="Selecionar faixa de áudio"
                    className="rounded bg-[#0B0D11] border border-white/[0.12] px-2 py-0.5 text-[11px] text-white focus:outline-none focus:border-amber-400 max-w-[140px]"
                  >
                    {mbTracks.map((t) => (
                      <option key={t.id} value={t.index} disabled={!t.canDecode}>
                        {t.displayLabel}
                      </option>
                    ))}
                  </select>
                )}
                {subtitles.length > 0 && (
                  <select
                    value={activeSubId}
                    onChange={(e) => setActiveSubId(e.target.value)}
                    aria-label="Selecionar legenda"
                    className="rounded bg-[#0B0D11] border border-white/[0.12] px-2 py-0.5 text-[11px] text-white focus:outline-none focus:border-amber-400 max-w-[110px]"
                  >
                    <option value="off">Sem legenda</option>
                    {subtitles.map((sub) => (
                      <option key={sub.id} value={sub.id}>
                        {sub.label}
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  onClick={handleTogglePipMaximize}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white/[0.08] hover:bg-white/[0.16] text-[11px] font-medium text-white whitespace-nowrap transition-colors"
                  title={
                    pipMaximized
                      ? 'Restaurar tamanho da janela flutuante'
                      : 'Expandir janela flutuante ao máximo permitido pelo navegador'
                  }
                >
                  {pipMaximized ? (
                    <Minimize className="h-3 w-3 text-amber-400" />
                  ) : (
                    <Maximize className="h-3 w-3 text-amber-400" />
                  )}
                  <span>{pipMaximized ? 'Restaurar' : 'Expandir'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void handleToggleFloatingWindow();
                  }}
                  className="px-2.5 py-1 rounded bg-white/[0.08] hover:bg-white/[0.16] text-[11px] font-medium text-white whitespace-nowrap transition-colors"
                >
                  Voltar ao app
                </button>
              </div>
            </div>
            <div
              ref={setPipStageSlot}
              className="flex-1 min-h-0 w-full flex flex-col bg-black overflow-hidden"
            />
          </div>,
          pipContainer
        )}
    </>
  );
}
