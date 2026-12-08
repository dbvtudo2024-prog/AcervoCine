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
  X,
} from 'lucide-react';
import type { MovieEntry } from '../types/movie';
import { formatEpisodeCode } from '../utils/filenameParser';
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
  const [subtitles, setSubtitles] = useState<LoadedSubtitleTrack[]>([]);
  const [activeSubId, setActiveSubId] = useState<string>('off');

  const videoRef = useRef<VideoElementWithAudioTracks | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const subtitleInputRef = useRef<HTMLInputElement>(null);
  const subtitleUrlsRef = useRef<string[]>([]);
  const autoSelectedPtRef = useRef(false);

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

    return () => {
      cancelled = true;
      URL.revokeObjectURL(url);
    };
  }, [videoFile]);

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

  const handleSelectAudioTrack = (index: number) => {
    const videoEl = videoRef.current;
    const list = videoEl?.audioTracks;
    if (!list || list.length === 0) return;

    const currentTime = videoEl.currentTime;
    for (let i = 0; i < list.length; i++) {
      list[i].enabled = i === index;
    }
    // Small seek nudge helps Chromium/Safari flush audio decoder cleanly on track switch
    if (!videoEl.paused) {
      videoEl.currentTime = currentTime;
    }
    syncAudioTracks();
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
    embeddedAudioTracks.length > 1 ||
    /\bdual\b/i.test(`${movie.fileName} ${movie.audioInfo ?? ''}`);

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
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs font-medium text-slate-200 transition-colors whitespace-nowrap"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? 'Caminho copiado' : 'Copiar caminho'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.08] transition-colors"
              aria-label="Fechar player"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Audio & Subtitle Control Bar */}
        {objectUrl && !playbackError && (
          <div className="px-5 py-2.5 bg-[#131720] border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              {/* Audio Track Control */}
              {audioTracks.length > 1 ? (
                <label className="inline-flex items-center gap-2 text-xs text-slate-300">
                  <Volume2 className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                  <span>Áudio:</span>
                  <select
                    value={Math.max(
                      0,
                      audioTracks.findIndex((t) => t.enabled)
                    )}
                    onChange={(e) => handleSelectAudioTrack(Number(e.target.value))}
                    className="rounded-md bg-[#0B0D11] border border-white/[0.12] px-2.5 py-1 text-xs text-white focus:outline-none focus:border-amber-400"
                  >
                    {audioTracks.map((t) => (
                      <option key={t.index} value={t.index}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </label>
              ) : isLikelyDualAudio ? (
                <button
                  type="button"
                  onClick={() => setShowAudioFlagTip((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs text-slate-300 transition-colors"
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
              <div className="inline-flex items-center gap-2 text-xs text-slate-300">
                <Subtitles className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                <span>Legenda:</span>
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
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/[0.07] hover:bg-white/[0.14] text-xs font-medium text-slate-100 transition-colors"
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

        {/* Helpful Dual Audio Flag Explanation when browser blocks audioTracks API */}
        {objectUrl && !playbackError && showAudioFlagTip && audioTracks.length <= 1 && (
          <div className="px-5 py-2.5 bg-amber-500/10 border-b border-amber-500/20 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-100">
            <p className="leading-relaxed">
              Por padrão, o Chrome/Edge bloqueia a troca de faixas de áudio internas de arquivos{' '}
              <code>.mkv/.mp4</code>. Para habilitar o seletor de idioma (Português/Inglês) aqui no
              player, cole{' '}
              <code className="px-1.5 py-0.5 rounded bg-black/40 text-amber-300">
                chrome://flags/#enable-experimental-web-platform-features
              </code>{' '}
              na barra do navegador, mude para <strong>Enabled</strong> e reinicie o navegador — ou
              carregue uma legenda <code>.srt</code> ao lado.
            </p>
            <button
              type="button"
              onClick={handleCopyFlagUrl}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold whitespace-nowrap transition-colors"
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
