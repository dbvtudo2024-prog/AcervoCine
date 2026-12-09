import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  FileVideo,
  FolderOpen,
  Info,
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

export function VideoPlayerModal({
  movie,
  videoFile,
  initialSubtitles = [],
  onClose,
  onSelectLocalFile,
  onReconnectFolder,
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

  const [subtitles, setSubtitles] = useState<LoadedSubtitleTrack[]>([]);
  const [activeSubId, setActiveSubId] = useState<string>('off');

  const videoRef = useRef<VideoElementWithAudioTracks | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const subtitleInputRef = useRef<HTMLInputElement>(null);
  const subtitleUrlsRef = useRef<string[]>([]);
  const autoSelectedPtRef = useRef(false);
  const mbPlayerRef = useRef<MediabunnyAudioSyncPlayer | null>(null);
  const selectedMbTrackRef = useRef(0);
  const engineVolumeRef = useRef(engineVolume);
  const engineMutedRef = useRef(engineMuted);

  engineVolumeRef.current = engineVolume;
  engineMutedRef.current = engineMuted;

  const revokeAllSubtitles = useCallback(() => {
    for (const url of subtitleUrlsRef.current) {
      URL.revokeObjectURL(url);
    }
    subtitleUrlsRef.current = [];
  }, []);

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
    autoSelectedPtRef.current = false;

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

      const recIdx = result.recommendedTrackIndex;
      selectedMbTrackRef.current = recIdx;
      setSelectedMbTrackIndex(recIdx);

      const recTrack = result.tracks[recIdx];
      const nativeAudioCount = videoRef.current?.audioTracks?.length ?? 0;
      const needsDecoderForCodec = Boolean(recTrack?.isBrowserUnsupportedCodec && recTrack.canDecode);
      const needsDecoderForPtDefault =
        result.tracks.length > 1 &&
        recIdx !== 0 &&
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

  // Sync HTML5 video textTracks whenever activeSubId or subtitles list changes
  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    const textTracks = videoEl.textTracks;
    if (!textTracks) return;

    const activeIndex = subtitles.findIndex((s) => s.id === activeSubId);
    for (let i = 0; i < textTracks.length; i++) {
      textTracks[i].mode = i === activeIndex ? 'showing' : 'disabled';
    }
  }, [activeSubId, subtitles, objectUrl]);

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

    const currentTime = videoEl.currentTime;
    for (let i = 0; i < list.length; i++) {
      list[i].enabled = i === index;
    }
    if (!videoEl.paused) {
      videoEl.currentTime = currentTime;
    }
    syncAudioTracks();
  };

  const handleSelectMbAudioTrack = (index: number) => {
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
    const clamped = Math.max(0, Math.min(1, nextVol));
    setEngineVolume(clamped);
    if (clamped > 0 && engineMuted) {
      setEngineMuted(false);
      mbPlayerRef.current?.setMuted(false);
    }
    mbPlayerRef.current?.setVolume(clamped);
    try {
      localStorage.setItem(VOLUME_STORAGE_KEY, String(clamped));
    } catch {
      // Ignore storage failures
    }
  };

  const handleToggleEngineMute = () => {
    const nextMuted = !engineMuted;
    setEngineMuted(nextMuted);
    mbPlayerRef.current?.setMuted(nextMuted);
  };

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

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/90 p-4"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl rounded-xl bg-[#0F1218] border border-white/[0.1] overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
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
        <div className="flex items-start justify-between px-5 py-3.5 border-b border-white/[0.08] gap-4">
          <div className="min-w-0">
            <h3 className="font-display text-base font-semibold text-white leading-snug break-words">
              {headerTitle}
            </h3>
            <p className="font-mono text-xs text-slate-400 break-all mt-0.5">{fullDisplayPath}</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleCopyPath}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs font-medium text-slate-200 transition-colors whitespace-nowrap shrink-0"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? 'Caminho copiado' : 'Copiar caminho'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.08] transition-colors shrink-0"
              aria-label="Fechar player"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Audio & Subtitle Control Bar */}
        {objectUrl && !playbackError && (
          <div className="px-5 py-2.5 bg-[#131720] border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-4">
              {/* Audio Track Control */}
              {mbTracks.length > 1 ? (
                <label className="inline-flex items-center gap-2 text-xs text-slate-300">
                  <Volume2 className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                  <span className="whitespace-nowrap">Áudio:</span>
                  <select
                    value={selectedMbTrackIndex}
                    onChange={(e) => handleSelectMbAudioTrack(Number(e.target.value))}
                    className="rounded-md bg-[#0B0D11] border border-white/[0.12] px-2.5 py-1 text-xs text-white focus:outline-none focus:border-amber-400 max-w-[260px]"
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
                <label className="inline-flex items-center gap-2 text-xs text-slate-300">
                  <Volume2 className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                  <span className="whitespace-nowrap">Áudio:</span>
                  <select
                    value={Math.max(
                      0,
                      audioTracks.findIndex((t) => t.enabled)
                    )}
                    onChange={(e) => handleSelectNativeAudioTrack(Number(e.target.value))}
                    className="rounded-md bg-[#0B0D11] border border-white/[0.12] px-2.5 py-1 text-xs text-white focus:outline-none focus:border-amber-400"
                  >
                    {audioTracks.map((t) => (
                      <option key={t.index} value={t.index}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </label>
              ) : activeMbTrack && useMediabunnyEngine ? (
                <div className="inline-flex items-center gap-2 text-xs text-slate-300 whitespace-nowrap">
                  <Volume2 className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                  <span>Áudio: {activeMbTrack.displayLabel}</span>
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

              {/* Built-in Decoder Volume & Mute Control when Web Audio engine is active */}
              {useMediabunnyEngine && (
                <div className="inline-flex items-center gap-2 text-xs text-slate-300">
                  <button
                    type="button"
                    onClick={handleToggleEngineMute}
                    className="p-1 rounded hover:bg-white/[0.08] text-slate-200 transition-colors"
                    aria-label={engineMuted ? 'Ativar áudio' : 'Silenciar áudio'}
                    title={engineMuted ? 'Ativar áudio' : 'Silenciar áudio'}
                  >
                    {engineMuted || engineVolume === 0 ? (
                      <VolumeX className="h-3.5 w-3.5 text-rose-400" />
                    ) : (
                      <Volume2 className="h-3.5 w-3.5 text-amber-400" />
                    )}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={engineMuted ? 0 : engineVolume}
                    onChange={(e) => handleVolumeSliderChange(Number(e.target.value))}
                    aria-label="Volume do áudio decodificado"
                    className="w-20 accent-amber-400 cursor-pointer"
                  />
                  <span className="font-mono tabular-nums text-[11px] text-slate-400 w-8">
                    {Math.round((engineMuted ? 0 : engineVolume) * 100)}%
                  </span>
                  {mbStatus === 'suspended' && (
                    <button
                      type="button"
                      onClick={() => void mbPlayerRef.current?.unlockAudio()}
                      className="px-2.5 py-1 rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs whitespace-nowrap shrink-0 transition-colors"
                    >
                      Ativar som
                    </button>
                  )}
                </div>
              )}

              {/* Subtitle Selector */}
              <div className="inline-flex items-center gap-2 text-xs text-slate-300">
                <Subtitles className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                <span className="whitespace-nowrap">Legenda:</span>
                <select
                  value={activeSubId}
                  onChange={(e) => setActiveSubId(e.target.value)}
                  className="rounded-md bg-[#0B0D11] border border-white/[0.12] px-2.5 py-1 text-xs text-white focus:outline-none focus:border-amber-400 max-w-[230px]"
                >
                  <option value="off">Desativada</option>
                  {subtitles.map((sub) => (
                    <option key={sub.id} value={sub.id}>
                      {sub.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => subtitleInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/[0.07] hover:bg-white/[0.14] text-xs font-medium text-slate-100 transition-colors whitespace-nowrap shrink-0"
              >
                <Subtitles className="h-3.5 w-3.5 text-amber-400" />
                Carregar Legenda (.srt / .vtt)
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
          <div className="px-5 py-2 bg-rose-500/10 border-b border-rose-500/20 text-xs text-rose-200">
            {mbErrorDetail}
          </div>
        )}

        {/* Fallback Dual Audio Flag tip only for containers Mediabunny cannot parse */}
        {objectUrl && !playbackError && showAudioFlagTip && !mbSupportedContainer && audioTracks.length <= 1 && (
          <div className="px-5 py-2.5 bg-amber-500/10 border-b border-amber-500/20 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-100">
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

        <div className="bg-black aspect-video flex items-center justify-center">
          {objectUrl && !playbackError ? (
            <video
              key={objectUrl}
              ref={videoRef}
              src={objectUrl}
              controls
              autoPlay
              playsInline
              preload="metadata"
              onLoadedMetadata={syncAudioTracks}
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
              className="w-full h-full max-h-[75vh] outline-none"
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
          ) : (
            <div className="max-w-lg text-center px-6 py-10 space-y-4">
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
      </div>
    </div>
  );
}
