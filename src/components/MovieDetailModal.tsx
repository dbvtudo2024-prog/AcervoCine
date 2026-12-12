import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Edit3,
  Eye,
  EyeOff,
  HardDrive,
  Heart,
  ImagePlus,
  Link2,
  Play,
  RefreshCw,
  Search,
  Star,
  Trash2,
  Tv,
  Upload,
  X,
} from 'lucide-react';
import type { CatalogCandidate, MovieEntry } from '../types/movie';
import {
  formatBytes,
  formatPlaybackTime,
  formatRuntime,
  getPlaybackProgressPct,
  makeSeriesKey,
} from '../utils/filenameParser';
import { PosterArtwork } from './PosterArtwork';

async function readImageFileAsPosterDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const maxWidth = 600;
        const maxHeight = 900;
        let width = img.naturalWidth || maxWidth;
        let height = img.naturalHeight || maxHeight;
        const scale = Math.min(1, maxWidth / width, maxHeight / height);
        width = Math.max(1, Math.round(width * scale));
        height = Math.max(1, Math.round(height * scale));

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(objectUrl);
          reject(new Error('Não foi possível processar a imagem no navegador.'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
        URL.revokeObjectURL(objectUrl);
        resolve(dataUrl);
      } catch (err) {
        URL.revokeObjectURL(objectUrl);
        reject(err instanceof Error ? err : new Error('Erro ao processar imagem.'));
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Arquivo de imagem inválido ou não suportado.'));
    };
    img.src = objectUrl;
  });
}

function normalizeCoverUrlForCompare(url: string): string {
  return url.trim();
}

interface MovieDetailModalProps {
  movie: MovieEntry | null;
  initialTab?: 'details' | 'cover';
  onClose: () => void;
  onUpdateMovie: (updated: MovieEntry) => void;
  onChangeCover: (movie: MovieEntry, posterUrl: string | null) => void | Promise<void>;
  onDeleteMovie: (movieId: string) => void;
  onPlayMovie: (movie: MovieEntry) => void;
  onApplyCandidate: (movie: MovieEntry, candidate: CatalogCandidate) => void;
  onConvertToSeries?: (movie: MovieEntry) => void;
  escapeEnabled?: boolean;
}

export function MovieDetailModal({
  movie,
  initialTab = 'details',
  onClose,
  onUpdateMovie,
  onChangeCover,
  onDeleteMovie,
  onPlayMovie,
  onApplyCandidate,
  onConvertToSeries,
  escapeEnabled = true,
}: MovieDetailModalProps) {
  const [tab, setTab] = useState<'details' | 'cover' | 'rematch' | 'edit'>(initialTab);
  const [renamingInline, setRenamingInline] = useState(false);
  const [inlineTitleDraft, setInlineTitleDraft] = useState('');

  const [searchQuery, setSearchQuery] = useState('');
  const [searchYear, setSearchYear] = useState('');
  const [searching, setSearching] = useState(false);
  const [candidates, setCandidates] = useState<CatalogCandidate[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);

  const [coverSearchQuery, setCoverSearchQuery] = useState('');
  const [coverSearchYear, setCoverSearchYear] = useState('');
  const [coverSearching, setCoverSearching] = useState(false);
  const [coverCandidates, setCoverCandidates] = useState<CatalogCandidate[]>([]);
  const [coverSearchError, setCoverSearchError] = useState<string | null>(null);
  const [coverUrlDraft, setCoverUrlDraft] = useState('');
  const [coverUrlError, setCoverUrlError] = useState<string | null>(null);
  const [uploadingCover, setUploadingCover] = useState(false);
  const coverFileInputRef = useRef<HTMLInputElement | null>(null);
  const coverLoadedForMovieIdRef = useRef<string | null>(null);

  const [editTitle, setEditTitle] = useState('');
  const [editOriginalTitle, setEditOriginalTitle] = useState('');
  const [editYear, setEditYear] = useState('');
  const [editDirector, setEditDirector] = useState('');
  const [editGenres, setEditGenres] = useState('');
  const [editRuntime, setEditRuntime] = useState('');
  const [editSynopsis, setEditSynopsis] = useState('');
  const [editPosterUrl, setEditPosterUrl] = useState('');

  const runCoverSearch = useCallback(async (queries: string[], yearVal: number | null) => {
    const cleanQueries = Array.from(
      new Set(queries.map((q) => q.trim()).filter((q) => q.length > 0))
    );
    if (cleanQueries.length === 0) return;

    setCoverSearching(true);
    setCoverSearchError(null);
    try {
      const results = await Promise.all(
        cleanQueries.map(async (q) => {
          const res = await fetch('/api/catalog/search', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              query: q,
              year: yearVal,
              mediaType: 'movie',
            }),
          });
          const data = (await res.json()) as { candidates?: CatalogCandidate[]; error?: string };
          if (!res.ok) {
            throw new Error(data.error || 'Falha ao buscar capas.');
          }
          return data.candidates || [];
        })
      );

      const seenUrls = new Set<string>();
      const uniqueWithPoster: CatalogCandidate[] = [];
      for (const list of results) {
        for (const cand of list) {
          if (!cand.posterUrl) continue;
          const normUrl = normalizeCoverUrlForCompare(cand.posterUrl);
          if (seenUrls.has(normUrl)) continue;
          seenUrls.add(normUrl);
          uniqueWithPoster.push(cand);
        }
      }

      setCoverCandidates(uniqueWithPoster);
      if (uniqueWithPoster.length === 0) {
        setCoverSearchError(
          'Nenhuma capa encontrada com esse termo. Tente buscar pelo título original ou envie uma imagem do seu computador.'
        );
      }
    } catch (err) {
      setCoverSearchError(
        err instanceof Error ? err.message : 'Erro ao buscar capas na internet.'
      );
    } finally {
      setCoverSearching(false);
    }
  }, []);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab, movie?.id]);

  useEffect(() => {
    if (!movie || tab !== 'cover') return;
    setCoverUrlDraft(movie.posterUrl || '');
    setCoverUrlError(null);
    if (coverLoadedForMovieIdRef.current === movie.id) return;
    coverLoadedForMovieIdRef.current = movie.id;
    const primaryQuery = movie.title || movie.parsedTitle;
    const yearVal = movie.year ?? movie.parsedYear ?? null;
    setCoverSearchQuery(primaryQuery);
    setCoverSearchYear(yearVal ? String(yearVal) : '');
    const queries = [primaryQuery];
    if (
      movie.originalTitle &&
      movie.originalTitle.trim().toLowerCase() !== primaryQuery.trim().toLowerCase()
    ) {
      queries.push(movie.originalTitle);
    }
    void runCoverSearch(queries, yearVal);
  }, [movie, tab, runCoverSearch]);

  useEffect(() => {
    if (!movie || !escapeEnabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      if (renamingInline) {
        setRenamingInline(false);
        return;
      }
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [movie, escapeEnabled, renamingInline, onClose]);

  if (!movie) return null;

  const openCoverTab = () => {
    setCoverUrlDraft(movie.posterUrl || '');
    setCoverUrlError(null);
    setTab('cover');
  };

  const openRematchTab = () => {
    setSearchQuery(movie.title || movie.parsedTitle);
    setSearchYear(movie.year ? String(movie.year) : movie.parsedYear ? String(movie.parsedYear) : '');
    setCandidates([]);
    setSearchError(null);
    setTab('rematch');
  };

  const openEditTab = () => {
    setEditTitle(movie.title);
    setEditOriginalTitle(movie.originalTitle);
    setEditYear(movie.year ? String(movie.year) : '');
    setEditDirector(movie.director);
    setEditGenres(movie.genres.join(', '));
    setEditRuntime(movie.runtimeMinutes ? String(movie.runtimeMinutes) : '');
    setEditSynopsis(movie.synopsis);
    setEditPosterUrl(movie.posterUrl || '');
    setTab('edit');
  };

  const handleSaveInlineRename = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = inlineTitleDraft.trim();
    if (cleaned) {
      onUpdateMovie({
        ...movie,
        title: cleaned,
        catalogStatus: movie.catalogStatus === 'pending' ? 'manual' : movie.catalogStatus,
      });
    }
    setRenamingInline(false);
  };

  const handleCoverSearchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!coverSearchQuery.trim()) return;
    const yearVal = coverSearchYear ? Number(coverSearchYear) : null;
    await runCoverSearch([coverSearchQuery.trim()], Number.isFinite(yearVal) ? yearVal : null);
  };

  const handleApplyCoverCandidate = async (posterUrl: string) => {
    await onChangeCover(movie, posterUrl);
    setTab('details');
  };

  const handleApplyCoverUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = coverUrlDraft.trim();
    if (!trimmed) {
      setCoverUrlError('Cole o link de uma imagem ou use o botão para remover a capa.');
      return;
    }
    if (!/^https?:\/\//i.test(trimmed) && !/^data:image\//i.test(trimmed)) {
      setCoverUrlError('Informe um link válido começando com http:// ou https://.');
      return;
    }
    setCoverUrlError(null);
    await onChangeCover(movie, trimmed);
    setTab('details');
  };

  const handleCoverFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingCover(true);
    setCoverUrlError(null);
    try {
      const dataUrl = await readImageFileAsPosterDataUrl(file);
      await onChangeCover(movie, dataUrl);
      setTab('details');
    } catch (err) {
      setCoverUrlError(err instanceof Error ? err.message : 'Erro ao carregar imagem.');
    } finally {
      setUploadingCover(false);
    }
  };

  const handleManualSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    setSearching(true);
    setSearchError(null);
    try {
      const res = await fetch('/api/catalog/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: searchQuery.trim(),
          year: searchYear ? Number(searchYear) : null,
          mediaType: 'movie',
        }),
      });
      const data = (await res.json()) as { candidates?: CatalogCandidate[]; error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Falha ao buscar alternativas.');
      }
      setCandidates(data.candidates || []);
      if (!data.candidates?.length) {
        setSearchError('Nenhum filme encontrado com esse termo. Tente o título em inglês ou original.');
      }
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Erro ao pesquisar na internet.');
    } finally {
      setSearching(false);
    }
  };

  const handleSaveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateMovie({
      ...movie,
      title: editTitle.trim() || movie.title,
      originalTitle: editOriginalTitle.trim() || editTitle.trim() || movie.originalTitle,
      year: editYear ? Number(editYear) : null,
      director: editDirector.trim(),
      genres: editGenres
        .split(',')
        .map((g) => g.trim())
        .filter(Boolean),
      runtimeMinutes: editRuntime ? Number(editRuntime) : null,
      synopsis: editSynopsis.trim(),
      posterUrl: editPosterUrl.trim() || null,
      catalogStatus: 'manual',
    });
    setTab('details');
  };

  const handleMoveToSeries = () => {
    const updated: MovieEntry = {
      ...movie,
      mediaType: 'series',
      seriesKey: makeSeriesKey(movie.title),
      seasonNumber: movie.seasonNumber ?? 1,
      episodeNumber: movie.episodeNumber ?? 1,
      episodeTitle: movie.episodeTitle || 'Episódio 01',
    };
    onUpdateMovie(updated);
    onConvertToSeries?.(updated);
    onClose();
  };

  const techFacts = [
    movie.extension,
    movie.resolution,
    movie.sourceType,
    movie.codec,
    movie.audioInfo,
  ].filter(Boolean);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-xl bg-[#13161D] border border-white/[0.1] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Top Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.08] shrink-0">
          <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#0B0D11]">
            <button
              type="button"
              onClick={() => setTab('details')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                tab === 'details'
                  ? 'bg-[#1F2533] text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Ficha do Filme
            </button>
            <button
              type="button"
              onClick={openCoverTab}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                tab === 'cover'
                  ? 'bg-[#1F2533] text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <ImagePlus className="h-3.5 w-3.5 text-amber-400" />
              Trocar Capa
            </button>
            <button
              type="button"
              onClick={openRematchTab}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                tab === 'rematch'
                  ? 'bg-[#1F2533] text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Corrigir Ficha / Título
            </button>
            <button
              type="button"
              onClick={openEditTab}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                tab === 'edit'
                  ? 'bg-[#1F2533] text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Editar Manualmente
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors"
            aria-label="Fechar detalhes"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="overflow-y-auto p-6">
          {tab === 'details' && (
            <div className="grid grid-cols-1 md:grid-cols-[240px_1fr] gap-7 items-start">
              {/* Left Column: Poster + Quick Actions */}
              <div className="space-y-4">
                <div className="relative">
                  <PosterArtwork
                    posterUrl={movie.posterUrl}
                    title={movie.title}
                    year={movie.year}
                    extension={movie.extension}
                    status={movie.catalogStatus}
                    className="aspect-[2/3] w-full rounded-lg"
                  />
                  {getPlaybackProgressPct(movie.playbackPositionSeconds, movie.playbackDurationSeconds) >
                    0 && (
                    <div className="absolute inset-x-0 bottom-0 h-1.5 bg-black/70 rounded-b-lg overflow-hidden">
                      <div
                        className="h-full bg-amber-400"
                        style={{
                          width: `${getPlaybackProgressPct(
                            movie.playbackPositionSeconds,
                            movie.playbackDurationSeconds
                          )}%`,
                        }}
                      />
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={openCoverTab}
                  className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-[#191D26] hover:bg-[#222836] border border-white/[0.08] text-xs font-medium text-slate-200 hover:text-white transition-colors"
                >
                  <ImagePlus className="h-3.5 w-3.5 text-amber-400" />
                  Trocar Capa
                </button>

                <button
                  type="button"
                  onClick={() => onPlayMovie(movie)}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm transition-colors"
                >
                  <Play className="h-4 w-4 fill-current" />
                  {movie.playbackPositionSeconds && movie.playbackPositionSeconds >= 2
                    ? `Continuar (${formatPlaybackTime(movie.playbackPositionSeconds)})`
                    : 'Assistir Filme'}
                </button>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => onUpdateMovie({ ...movie, watched: !movie.watched })}
                    className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-medium transition-colors ${
                      movie.watched
                        ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                        : 'bg-[#191D26] border-white/[0.08] text-slate-300 hover:text-white'
                    }`}
                  >
                    {movie.watched ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                    {movie.watched ? 'Assistido' : 'Não visto'}
                  </button>

                  <button
                    type="button"
                    onClick={() => onUpdateMovie({ ...movie, favorite: !movie.favorite })}
                    className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-medium transition-colors ${
                      movie.favorite
                        ? 'bg-amber-500/15 border-amber-500/30 text-amber-300'
                        : 'bg-[#191D26] border-white/[0.08] text-slate-300 hover:text-white'
                    }`}
                  >
                    <Heart className={`h-3.5 w-3.5 ${movie.favorite ? 'fill-current' : ''}`} />
                    Favorito
                  </button>
                </div>

                {/* Personal Star Rating */}
                <div className="pt-2 border-t border-white/[0.06] flex items-center justify-between">
                  <span className="text-xs text-slate-400">Sua nota</span>
                  <div className="flex items-center gap-1">
                    {[1, 2, 3, 4, 5].map((star) => (
                      <button
                        key={star}
                        type="button"
                        onClick={() =>
                          onUpdateMovie({
                            ...movie,
                            userRating: movie.userRating === star ? 0 : star,
                          })
                        }
                        aria-label={`Avaliar com ${star} estrelas`}
                        className="p-0.5 text-slate-600 hover:text-amber-400 transition-colors"
                      >
                        <Star
                          className={`h-4 w-4 ${
                            star <= movie.userRating ? 'fill-amber-400 text-amber-400' : ''
                          }`}
                        />
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Right Column: Synopsis, Cast, Technical HD File Info */}
              <div className="space-y-6 min-w-0">
                <div>
                  {renamingInline ? (
                    <form onSubmit={handleSaveInlineRename} className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={inlineTitleDraft}
                        onChange={(e) => setInlineTitleDraft(e.target.value)}
                        autoFocus
                        placeholder="Nome do filme"
                        className="flex-1 min-w-[200px] rounded-lg bg-[#0B0D11] border border-amber-400 px-3 py-1.5 font-display text-xl font-bold text-white focus:outline-none"
                      />
                      <button
                        type="submit"
                        className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold"
                      >
                        <Check className="h-3.5 w-3.5" />
                        Salvar
                      </button>
                      <button
                        type="button"
                        onClick={() => setRenamingInline(false)}
                        className="px-3 py-2 rounded-lg text-xs text-slate-400 hover:text-white hover:bg-white/[0.06]"
                      >
                        Cancelar
                      </button>
                    </form>
                  ) : (
                    <div className="flex items-start gap-2.5">
                      <h1 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight text-balance">
                        {movie.title}
                      </h1>
                      <button
                        type="button"
                        onClick={() => {
                          setInlineTitleDraft(movie.title);
                          setRenamingInline(true);
                        }}
                        title="Editar nome do filme"
                        className="mt-1.5 inline-flex items-center gap-1 px-2 py-1 rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-xs text-slate-300 hover:text-white transition-colors shrink-0"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        Editar nome
                      </button>
                    </div>
                  )}

                  {movie.originalTitle &&
                    movie.originalTitle.toLowerCase() !== movie.title.toLowerCase() && (
                      <p className="text-sm text-slate-400 mt-1">{movie.originalTitle}</p>
                    )}

                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-slate-400 mt-3 tabular-nums">
                    {movie.year && <span>{movie.year}</span>}
                    {movie.runtimeMinutes && (
                      <>
                        {movie.year && <span aria-hidden="true">·</span>}
                        <span>{formatRuntime(movie.runtimeMinutes)}</span>
                      </>
                    )}
                    {movie.genres.length > 0 && (
                      <>
                        {(movie.year || movie.runtimeMinutes) && <span aria-hidden="true">·</span>}
                        <span className="text-slate-300">{movie.genres.join(', ')}</span>
                      </>
                    )}
                  </div>
                </div>

                <div>
                  <h2 className="text-xs font-medium text-slate-400 mb-2">Sinopse</h2>
                  {movie.synopsis ? (
                    <p className="text-sm sm:text-[15px] leading-relaxed text-slate-200 max-w-[68ch]">
                      {movie.synopsis}
                    </p>
                  ) : (
                    <div className="p-4 rounded-lg bg-[#0E1117] border border-white/[0.06] flex items-center justify-between gap-4">
                      <p className="text-sm text-slate-400">
                        Sinopse ainda não encontrada para este arquivo.
                      </p>
                      <button
                        type="button"
                        onClick={openRematchTab}
                        className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/[0.08] hover:bg-white/[0.14] text-xs font-medium text-white transition-colors"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        Buscar na Internet
                      </button>
                    </div>
                  )}
                </div>

                {(movie.director || movie.cast.length > 0) && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4 border-t border-white/[0.07]">
                    {movie.director && (
                      <div>
                        <div className="text-xs text-slate-400">Direção</div>
                        <div className="text-sm font-medium text-slate-100 mt-0.5">
                          {movie.director}
                        </div>
                      </div>
                    )}
                    {movie.cast.length > 0 && (
                      <div>
                        <div className="text-xs text-slate-400">Elenco Principal</div>
                        <div className="text-sm text-slate-200 mt-0.5 leading-snug">
                          {movie.cast.join(', ')}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Franchise / Division Selector */}
                <div className="pt-4 border-t border-white/[0.07] flex flex-wrap items-center justify-between gap-3">
                  <span className="text-xs font-medium text-slate-400">Divisão do Catálogo</span>
                  <div className="flex items-center gap-1 p-1 rounded-lg bg-[#0B0D11] border border-white/[0.07]">
                    {(
                      [
                        { id: null, label: 'Geral' },
                        { id: 'dc', label: 'DCU (DC)' },
                        { id: 'marvel', label: 'MCU (Marvel)' },
                      ] as const
                    ).map((opt) => {
                      const active = (movie.franchise ?? null) === opt.id;
                      return (
                        <button
                          key={opt.label}
                          type="button"
                          onClick={() =>
                            onUpdateMovie({
                              ...movie,
                              franchise: opt.id,
                              franchiseVersion: 5,
                            })
                          }
                          className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                            active
                              ? 'bg-[#1F2533] text-white'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Local HD File Information */}
                <div className="pt-5 border-t border-white/[0.07] space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-400">
                      Arquivo no Disco Local
                    </span>
                    {movie.catalogSource && (
                      <span className="text-xs text-slate-500">
                        Catalogado via {movie.catalogSource}
                      </span>
                    )}
                  </div>

                  <div className="rounded-lg bg-[#0B0D11] border border-white/[0.07] p-4 space-y-2.5">
                    <div className="flex items-start gap-2 text-xs text-slate-300">
                      <HardDrive className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
                      <div className="min-w-0 leading-relaxed">
                        <span className="font-medium">{movie.driveName}</span>
                        <span aria-hidden="true" className="text-slate-600 mx-1.5">
                          /
                        </span>
                        <span className="font-mono text-slate-400 break-all">
                          {movie.relativePath}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono text-slate-400 tabular-nums">
                      <span>{formatBytes(movie.fileSizeBytes)}</span>
                      {techFacts.map((fact) => (
                        <span key={fact} className="inline-flex items-center gap-3">
                          <span aria-hidden="true" className="text-slate-600">
                            ·
                          </span>
                          <span>{fact}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Footer Actions */}
                <div className="pt-2 flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-4">
                    <button
                      type="button"
                      onClick={openEditTab}
                      className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-white transition-colors"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      Editar ficha completa
                    </button>

                    <button
                      type="button"
                      onClick={handleMoveToSeries}
                      className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-amber-300 transition-colors"
                    >
                      <Tv className="h-3.5 w-3.5" />
                      Mover para Séries
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      onDeleteMovie(movie.id);
                      onClose();
                    }}
                    className="inline-flex items-center gap-1.5 text-xs text-red-400/80 hover:text-red-300 transition-colors"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Remover da biblioteca
                  </button>
                </div>
              </div>
            </div>
          )}

          {tab === 'cover' && (
            <div className="space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-white/[0.08]">
                <div className="min-w-0">
                  <h3 className="font-display text-base font-semibold text-white">
                    Trocar capa de &ldquo;{movie.title}&rdquo;
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Apenas a imagem da capa será alterada. O título, ano e sinopse do filme continuam intactos.
                  </p>
                </div>
                {movie.posterUrl && (
                  <button
                    type="button"
                    onClick={async () => {
                      await onChangeCover(movie, null);
                      setTab('details');
                    }}
                    className="self-start sm:self-auto shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.1] bg-[#0B0D11] hover:border-red-400/40 text-xs text-slate-300 hover:text-red-300 transition-colors"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Remover capa atual
                  </button>
                )}
              </div>

              {/* Upload local image or paste image URL */}
              <div className="grid grid-cols-1 md:grid-cols-[110px_1fr] gap-4 p-4 rounded-xl bg-[#0B0D11] border border-white/[0.08] items-start">
                <PosterArtwork
                  posterUrl={coverUrlDraft.trim() || movie.posterUrl}
                  title={movie.title}
                  year={movie.year}
                  extension={movie.extension}
                  className="w-24 sm:w-[110px] aspect-[2/3] rounded-lg mx-auto md:mx-0 shrink-0"
                />

                <div className="space-y-3 min-w-0">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <input
                      ref={coverFileInputRef}
                      type="file"
                      accept="image/*"
                      onChange={handleCoverFilePicked}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={uploadingCover}
                      onClick={() => coverFileInputRef.current?.click()}
                      className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#191D26] hover:bg-[#232938] border border-white/[0.1] text-xs font-semibold text-white transition-colors disabled:opacity-60"
                    >
                      <Upload className="h-3.5 w-3.5 text-amber-400" />
                      {uploadingCover ? 'Carregando imagem...' : 'Escolher imagem do computador'}
                    </button>
                    <span className="text-[11px] text-slate-500">
                      JPG, PNG ou WebP direto do seu PC
                    </span>
                  </div>

                  <form onSubmit={handleApplyCoverUrl} className="flex flex-col sm:flex-row gap-2">
                    <div className="relative flex-1 min-w-0">
                      <Link2 className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-500" />
                      <input
                        type="url"
                        value={coverUrlDraft}
                        onChange={(e) => {
                          setCoverUrlDraft(e.target.value);
                          if (coverUrlError) setCoverUrlError(null);
                        }}
                        placeholder="Ou cole o link (URL) da imagem de capa..."
                        className="w-full rounded-lg bg-[#13161D] border border-white/[0.12] pl-9 pr-3 py-2 text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
                      />
                    </div>
                    <button
                      type="submit"
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition-colors whitespace-nowrap"
                    >
                      <Check className="h-3.5 w-3.5" />
                      Aplicar Link
                    </button>
                  </form>

                  {coverUrlError && (
                    <p className="text-xs text-red-300">{coverUrlError}</p>
                  )}
                </div>
              </div>

              {/* Search online posters */}
              <div className="space-y-4">
                <div>
                  <h4 className="font-display text-sm font-semibold text-white">
                    Ou escolha outra capa encontrada na internet
                  </h4>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Pesquise por qualquer termo (ex.: título em inglês ou ano) para ver mais pôsteres sem mudar o nome do filme.
                  </p>
                </div>

                <form onSubmit={handleCoverSearchSubmit} className="flex flex-col sm:flex-row gap-2.5">
                  <input
                    type="text"
                    value={coverSearchQuery}
                    onChange={(e) => setCoverSearchQuery(e.target.value)}
                    placeholder="Buscar capa (ex: The Avengers)..."
                    className="flex-1 rounded-lg bg-[#0B0D11] border border-white/[0.12] px-3.5 py-2 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
                  />
                  <input
                    type="number"
                    value={coverSearchYear}
                    onChange={(e) => setCoverSearchYear(e.target.value)}
                    placeholder="Ano"
                    className="w-full sm:w-28 rounded-lg bg-[#0B0D11] border border-white/[0.12] px-3.5 py-2 text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
                  />
                  <button
                    type="submit"
                    disabled={coverSearching}
                    className="inline-flex items-center justify-center gap-2 px-5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-semibold text-sm transition-colors whitespace-nowrap"
                  >
                    <Search className="h-4 w-4" />
                    {coverSearching ? 'Buscando...' : 'Buscar Capas'}
                  </button>
                </form>

                {coverSearchError && (
                  <p className="text-sm text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded-lg px-4 py-3">
                    {coverSearchError}
                  </p>
                )}

                {coverSearching && coverCandidates.length === 0 ? (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
                    {[0, 1, 2, 3].map((idx) => (
                      <div
                        key={idx}
                        className="aspect-[2/3] rounded-lg bg-white/[0.04] border border-white/[0.06] animate-pulse"
                      />
                    ))}
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3.5">
                    {coverCandidates.map((cand) => {
                      const isCurrent =
                        Boolean(movie.posterUrl) &&
                        Boolean(cand.posterUrl) &&
                        normalizeCoverUrlForCompare(movie.posterUrl!) ===
                          normalizeCoverUrlForCompare(cand.posterUrl!);
                      return (
                        <button
                          key={`${cand.id}-${cand.posterUrl}`}
                          type="button"
                          onClick={() => {
                            if (cand.posterUrl) {
                              void handleApplyCoverCandidate(cand.posterUrl);
                            }
                          }}
                          className={`group flex flex-col text-left rounded-lg p-2 border transition-colors ${
                            isCurrent
                              ? 'bg-amber-500/10 border-amber-400/60'
                              : 'bg-[#0E1117] hover:bg-[#191E29] border-white/[0.08] hover:border-amber-400/50'
                          }`}
                        >
                          <div className="relative w-full aspect-[2/3] rounded overflow-hidden">
                            <PosterArtwork
                              posterUrl={cand.posterUrl}
                              title={cand.title}
                              year={cand.year}
                              className="h-full w-full rounded"
                            />
                            <div className="absolute inset-0 bg-black/65 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center p-2 text-center">
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-amber-500 text-slate-950 font-semibold text-[11px]">
                                <Check className="h-3 w-3" />
                                Usar esta capa
                              </span>
                            </div>
                            {isCurrent && (
                              <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-amber-500 text-slate-950 font-bold text-[10px]">
                                Capa atual
                              </span>
                            )}
                          </div>
                          <div className="mt-2 min-w-0">
                            <div className="text-xs font-medium text-slate-100 truncate">
                              {cand.title}
                            </div>
                            <div className="text-[11px] text-slate-400 truncate tabular-nums">
                              {[cand.year, cand.source].filter(Boolean).join(' · ')}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'rematch' && (
            <div className="space-y-5">
              <div>
                <h3 className="font-display text-base font-semibold text-white">
                  Buscar correspondência correta na internet
                </h3>
                <p className="text-xs text-slate-400 mt-0.5 font-mono truncate">
                  Arquivo: {movie.fileName}
                </p>
              </div>

              <form onSubmit={handleManualSearch} className="flex flex-col sm:flex-row gap-2.5">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Digite o título do filme..."
                  className="flex-1 rounded-lg bg-[#0B0D11] border border-white/[0.12] px-3.5 py-2 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
                />
                <input
                  type="number"
                  value={searchYear}
                  onChange={(e) => setSearchYear(e.target.value)}
                  placeholder="Ano"
                  className="w-full sm:w-28 rounded-lg bg-[#0B0D11] border border-white/[0.12] px-3.5 py-2 text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
                />
                <button
                  type="submit"
                  disabled={searching}
                  className="inline-flex items-center justify-center gap-2 px-5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-semibold text-sm transition-colors whitespace-nowrap"
                >
                  <Search className="h-4 w-4" />
                  {searching ? 'Buscando...' : 'Pesquisar'}
                </button>
              </form>

              {searchError && (
                <p className="text-sm text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded-lg px-4 py-3">
                  {searchError}
                </p>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {candidates.map((cand) => (
                  <div
                    key={cand.id}
                    className="flex gap-3.5 p-3 rounded-lg bg-[#0E1117] border border-white/[0.08] hover:border-amber-400/40 transition-colors"
                  >
                    <PosterArtwork
                      posterUrl={cand.posterUrl}
                      title={cand.title}
                      year={cand.year}
                      className="w-16 aspect-[2/3] rounded shrink-0"
                    />
                    <div className="min-w-0 flex-1 flex flex-col justify-between gap-2">
                      <div className="space-y-1">
                        <div className="font-display text-sm font-semibold text-white leading-snug break-words">
                          {cand.title}
                        </div>
                        <div className="text-xs text-slate-400 tabular-nums">
                          {[cand.year, cand.director, cand.source].filter(Boolean).join(' · ')}
                        </div>
                        {cand.synopsis && (
                          <p className="text-xs text-slate-400 line-clamp-2 leading-relaxed">
                            {cand.synopsis}
                          </p>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            onApplyCandidate(movie, cand);
                            setTab('details');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-[11px] transition-colors"
                        >
                          <Check className="h-3 w-3" />
                          Aplicar ficha e capa
                        </button>
                        {cand.posterUrl && (
                          <button
                            type="button"
                            onClick={() => {
                              if (cand.posterUrl) {
                                void handleApplyCoverCandidate(cand.posterUrl);
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white/[0.07] hover:bg-white/[0.14] text-slate-200 font-medium text-[11px] transition-colors"
                          >
                            <ImagePlus className="h-3 w-3 text-amber-400" />
                            Usar só a capa
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'edit' && (
            <form onSubmit={handleSaveEdit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs text-slate-400 mb-1.5">Título em Português</label>
                  <input
                    type="text"
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    required
                    className="w-full rounded-lg bg-[#0B0D11] border border-white/[0.12] px-3 py-2 text-sm text-white focus:outline-none focus:border-amber-400"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1.5">Título Original</label>
                  <input
                    type="text"
                    value={editOriginalTitle}
                    onChange={(e) => setEditOriginalTitle(e.target.value)}
                    className="w-full rounded-lg bg-[#0B0D11] border border-white/[0.12] px-3 py-2 text-sm text-white focus:outline-none focus:border-amber-400"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1.5">Ano</label>
                  <input
                    type="number"
                    value={editYear}
                    onChange={(e) => setEditYear(e.target.value)}
                    className="w-full rounded-lg bg-[#0B0D11] border border-white/[0.12] px-3 py-2 text-sm font-mono text-white focus:outline-none focus:border-amber-400"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1.5">Duração (minutos)</label>
                  <input
                    type="number"
                    value={editRuntime}
                    onChange={(e) => setEditRuntime(e.target.value)}
                    className="w-full rounded-lg bg-[#0B0D11] border border-white/[0.12] px-3 py-2 text-sm font-mono text-white focus:outline-none focus:border-amber-400"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1.5">Direção</label>
                  <input
                    type="text"
                    value={editDirector}
                    onChange={(e) => setEditDirector(e.target.value)}
                    className="w-full rounded-lg bg-[#0B0D11] border border-white/[0.12] px-3 py-2 text-sm text-white focus:outline-none focus:border-amber-400"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1.5">
                    Gêneros (separados por vírgula)
                  </label>
                  <input
                    type="text"
                    value={editGenres}
                    onChange={(e) => setEditGenres(e.target.value)}
                    className="w-full rounded-lg bg-[#0B0D11] border border-white/[0.12] px-3 py-2 text-sm text-white focus:outline-none focus:border-amber-400"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1.5">URL da Capa (opcional)</label>
                <input
                  type="url"
                  value={editPosterUrl}
                  onChange={(e) => setEditPosterUrl(e.target.value)}
                  className="w-full rounded-lg bg-[#0B0D11] border border-white/[0.12] px-3 py-2 text-sm font-mono text-white focus:outline-none focus:border-amber-400"
                />
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1.5">Sinopse</label>
                <textarea
                  rows={4}
                  value={editSynopsis}
                  onChange={(e) => setEditSynopsis(e.target.value)}
                  className="w-full rounded-lg bg-[#0B0D11] border border-white/[0.12] px-3 py-2 text-sm text-white focus:outline-none focus:border-amber-400"
                />
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setTab('details')}
                  className="px-4 py-2 rounded-lg text-xs font-medium text-slate-300 hover:text-white hover:bg-white/[0.06]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm transition-colors"
                >
                  <Check className="h-4 w-4" />
                  Salvar Alterações
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
