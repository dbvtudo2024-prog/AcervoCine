import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Edit3,
  Eye,
  EyeOff,
  Film,
  HardDrive,
  Heart,
  Play,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { CatalogCandidate, MovieEntry, SeriesGroup } from '../types/movie';
import {
  formatBytes,
  formatEpisodeCode,
  formatPlaybackTime,
  getPlaybackProgressPct,
} from '../utils/filenameParser';
import { PosterArtwork } from './PosterArtwork';

interface SeriesDetailModalProps {
  series: SeriesGroup | null;
  onClose: () => void;
  onPlayEpisode: (episode: MovieEntry) => void;
  onUpdateEpisode: (updated: MovieEntry) => void;
  onDeleteEpisode: (episodeId: string) => void;
  onRenameSeries: (seriesKey: string, newTitle: string) => void;
  onApplySeriesCandidate: (seriesKey: string, candidate: CatalogCandidate) => void;
  onUpdateSeriesFields: (
    seriesKey: string,
    fields: Partial<
      Pick<
        MovieEntry,
        | 'title'
        | 'originalTitle'
        | 'year'
        | 'director'
        | 'genres'
        | 'synopsis'
        | 'posterUrl'
        | 'favorite'
        | 'franchise'
        | 'franchiseVersion'
      >
    >
  ) => void;
  onConvertEpisodeToMovie: (episode: MovieEntry) => void;
  escapeEnabled?: boolean;
}

export function SeriesDetailModal({
  series,
  onClose,
  onPlayEpisode,
  onUpdateEpisode,
  onDeleteEpisode,
  onRenameSeries,
  onApplySeriesCandidate,
  onUpdateSeriesFields,
  onConvertEpisodeToMovie,
  escapeEnabled = true,
}: SeriesDetailModalProps) {
  const [tab, setTab] = useState<'episodes' | 'rematch' | 'edit'>('episodes');
  const [selectedSeason, setSelectedSeason] = useState<number | 'all'>('all');

  // Inline series rename
  const [renamingSeries, setRenamingSeries] = useState(false);
  const [seriesNameDraft, setSeriesNameDraft] = useState('');

  // Inline episode rename
  const [editingEpId, setEditingEpId] = useState<string | null>(null);
  const [epTitleDraft, setEpTitleDraft] = useState('');
  const [epSeasonDraft, setEpSeasonDraft] = useState('');
  const [epNumberDraft, setEpNumberDraft] = useState('');

  // Rematch state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchYear, setSearchYear] = useState('');
  const [searching, setSearching] = useState(false);
  const [candidates, setCandidates] = useState<CatalogCandidate[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);

  // Full series edit form
  const [editTitle, setEditTitle] = useState('');
  const [editOriginalTitle, setEditOriginalTitle] = useState('');
  const [editYear, setEditYear] = useState('');
  const [editDirector, setEditDirector] = useState('');
  const [editGenres, setEditGenres] = useState('');
  const [editSynopsis, setEditSynopsis] = useState('');
  const [editPosterUrl, setEditPosterUrl] = useState('');

  const sortedEpisodes = useMemo(() => {
    if (!series) return [];
    return [...series.episodes]
      .filter((ep) => selectedSeason === 'all' || (ep.seasonNumber ?? 1) === selectedSeason)
      .sort((a, b) => {
        const sA = a.seasonNumber ?? 1;
        const sB = b.seasonNumber ?? 1;
        if (sA !== sB) return sA - sB;
        const eA = a.episodeNumber ?? 9999;
        const eB = b.episodeNumber ?? 9999;
        if (eA !== eB) return eA - eB;
        return a.fileName.localeCompare(b.fileName, 'pt-BR');
      });
  }, [series, selectedSeason]);

  const resumeEpisode = useMemo(() => {
    if (!series) return null;
    const inProgress = series.episodes.filter(
      (ep) => (ep.playbackPositionSeconds ?? 0) >= 2 && !ep.watched
    );
    if (inProgress.length === 0) return null;
    return [...inProgress].sort((a, b) => (b.lastPlayedAt ?? 0) - (a.lastPlayedAt ?? 0))[0];
  }, [series]);

  useEffect(() => {
    if (!series || !escapeEnabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      if (editingEpId) {
        setEditingEpId(null);
        return;
      }
      if (renamingSeries) {
        setRenamingSeries(false);
        return;
      }
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [series, escapeEnabled, editingEpId, renamingSeries, onClose]);

  if (!series) return null;

  const openRematchTab = () => {
    setSearchQuery(series.title);
    setSearchYear(series.year ? String(series.year) : '');
    setCandidates([]);
    setSearchError(null);
    setTab('rematch');
  };

  const openEditTab = () => {
    setEditTitle(series.title);
    setEditOriginalTitle(series.originalTitle);
    setEditYear(series.year ? String(series.year) : '');
    setEditDirector(series.director);
    setEditGenres(series.genres.join(', '));
    setEditSynopsis(series.synopsis);
    setEditPosterUrl(series.posterUrl || '');
    setTab('edit');
  };

  const handleSaveSeriesRename = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = seriesNameDraft.trim();
    if (cleaned) {
      onRenameSeries(series.seriesKey, cleaned);
    }
    setRenamingSeries(false);
  };

  const startEditingEpisode = (ep: MovieEntry) => {
    setEditingEpId(ep.id);
    setEpTitleDraft(ep.episodeTitle || ep.fileName);
    setEpSeasonDraft(ep.seasonNumber !== null ? String(ep.seasonNumber) : '1');
    setEpNumberDraft(ep.episodeNumber !== null ? String(ep.episodeNumber) : '1');
  };

  const handleSaveEpisodeEdit = (ep: MovieEntry) => {
    const cleanTitle = epTitleDraft.trim();
    const parsedSeason = epSeasonDraft ? Math.max(0, Number(epSeasonDraft)) : ep.seasonNumber;
    const parsedEpisode = epNumberDraft ? Math.max(0, Number(epNumberDraft)) : ep.episodeNumber;
    onUpdateEpisode({
      ...ep,
      episodeTitle: cleanTitle || ep.episodeTitle,
      seasonNumber: Number.isFinite(parsedSeason) ? parsedSeason : ep.seasonNumber,
      episodeNumber: Number.isFinite(parsedEpisode) ? parsedEpisode : ep.episodeNumber,
    });
    setEditingEpId(null);
  };

  const handleSearchSeries = async (e: React.FormEvent) => {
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
          mediaType: 'series',
        }),
      });
      const data = (await res.json()) as { candidates?: CatalogCandidate[]; error?: string };
      if (!res.ok) throw new Error(data.error || 'Falha ao buscar série.');
      setCandidates(data.candidates || []);
      if (!data.candidates?.length) {
        setSearchError('Nenhuma série encontrada com esse termo. Tente o nome original em inglês.');
      }
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Erro ao buscar na internet.');
    } finally {
      setSearching(false);
    }
  };

  const handleSaveFullEdit = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateSeriesFields(series.seriesKey, {
      title: editTitle.trim() || series.title,
      originalTitle: editOriginalTitle.trim() || editTitle.trim() || series.originalTitle,
      year: editYear ? Number(editYear) : null,
      director: editDirector.trim(),
      genres: editGenres
        .split(',')
        .map((g) => g.trim())
        .filter(Boolean),
      synopsis: editSynopsis.trim(),
      posterUrl: editPosterUrl.trim() || null,
    });
    setTab('episodes');
  };

  const allWatched = series.episodes.length > 0 && series.watchedCount === series.episodes.length;

  const toggleAllWatched = () => {
    const nextState = !allWatched;
    for (const ep of series.episodes) {
      if (ep.watched !== nextState) {
        onUpdateEpisode({ ...ep, watched: nextState });
      }
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl max-h-[92vh] flex flex-col rounded-xl bg-[#13161D] border border-white/[0.1] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Modal Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.08] shrink-0">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-[#0B0D11]">
            <button
              type="button"
              onClick={() => setTab('episodes')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                tab === 'episodes'
                  ? 'bg-[#1F2533] text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Episódios ({series.episodes.length})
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
              Corrigir Capa / Série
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
              Editar Ficha
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors"
            aria-label="Fechar janela da série"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="overflow-y-auto p-6 space-y-6">
          {tab === 'episodes' && (
            <>
              {/* Series Overview Header */}
              <div className="grid grid-cols-1 md:grid-cols-[200px_1fr] gap-6 items-start">
                <div className="space-y-3">
                  <PosterArtwork
                    posterUrl={series.posterUrl}
                    title={series.title}
                    year={series.year}
                    extension="SÉRIE"
                    status={series.catalogStatus}
                    className="aspect-[2/3] w-full rounded-lg"
                  />

                  {resumeEpisode && (
                    <button
                      type="button"
                      onClick={() => onPlayEpisode(resumeEpisode)}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition-colors"
                    >
                      <Play className="h-3.5 w-3.5 fill-current shrink-0" />
                      <span className="truncate">
                        Continuar{' '}
                        {formatEpisodeCode(
                          resumeEpisode.seasonNumber,
                          resumeEpisode.episodeNumber
                        )}{' '}
                        ({formatPlaybackTime(resumeEpisode.playbackPositionSeconds ?? 0)})
                      </span>
                    </button>
                  )}

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateSeriesFields(series.seriesKey, { favorite: !series.favorite })
                      }
                      className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-medium transition-colors ${
                        series.favorite
                          ? 'bg-amber-500/15 border-amber-500/30 text-amber-300'
                          : 'bg-[#191D26] border-white/[0.08] text-slate-300 hover:text-white'
                      }`}
                    >
                      <Heart className={`h-3.5 w-3.5 ${series.favorite ? 'fill-current' : ''}`} />
                      Favorita
                    </button>

                    <button
                      type="button"
                      onClick={toggleAllWatched}
                      className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-medium transition-colors ${
                        allWatched
                          ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                          : 'bg-[#191D26] border-white/[0.08] text-slate-300 hover:text-white'
                      }`}
                    >
                      <Check className="h-3.5 w-3.5" />
                      {allWatched ? 'Tudo visto' : 'Marcar tudo'}
                    </button>
                  </div>
                </div>

                <div className="space-y-4 min-w-0">
                  {/* Series Title + Inline Edit */}
                  <div>
                    {renamingSeries ? (
                      <form onSubmit={handleSaveSeriesRename} className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={seriesNameDraft}
                          onChange={(e) => setSeriesNameDraft(e.target.value)}
                          autoFocus
                          placeholder="Nome da série"
                          className="flex-1 min-w-[220px] rounded-lg bg-[#0B0D11] border border-amber-400 px-3 py-1.5 font-display text-xl font-bold text-white focus:outline-none"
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
                          onClick={() => setRenamingSeries(false)}
                          className="px-3 py-2 rounded-lg text-xs text-slate-400 hover:text-white hover:bg-white/[0.06]"
                        >
                          Cancelar
                        </button>
                      </form>
                    ) : (
                      <div className="flex items-start gap-2.5">
                        <h1 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight text-balance">
                          {series.title}
                        </h1>
                        <button
                          type="button"
                          onClick={() => {
                            setSeriesNameDraft(series.title);
                            setRenamingSeries(true);
                          }}
                          title="Editar nome da série"
                          className="mt-1.5 inline-flex items-center gap-1 px-2 py-1 rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-xs text-slate-300 hover:text-white transition-colors shrink-0"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          Editar nome
                        </button>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs sm:text-sm text-slate-400 mt-2.5 tabular-nums">
                      {series.year && <span>{series.year}</span>}
                      {series.seasonNumbers.length > 0 && (
                        <>
                          {series.year && <span aria-hidden="true">·</span>}
                          <span>
                            {series.seasonNumbers.length}{' '}
                            {series.seasonNumbers.length === 1 ? 'temporada' : 'temporadas'}
                          </span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span>
                        {series.watchedCount} de {series.episodes.length} episódios assistidos
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{formatBytes(series.totalBytes)}</span>
                    </div>
                  </div>

                  {series.genres.length > 0 && (
                    <div className="text-xs text-slate-300">{series.genres.join(' · ')}</div>
                  )}

                  {series.synopsis ? (
                    <p className="text-sm leading-relaxed text-slate-200 max-w-[70ch]">
                      {series.synopsis}
                    </p>
                  ) : (
                    <div className="p-3.5 rounded-lg bg-[#0E1117] border border-white/[0.06] flex items-center justify-between gap-4">
                      <p className="text-xs text-slate-400">
                        Sinopse da série ainda não encontrada na internet.
                      </p>
                      <button
                        type="button"
                        onClick={openRematchTab}
                        className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/[0.08] hover:bg-white/[0.14] text-xs font-medium text-white"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        Buscar na Internet
                      </button>
                    </div>
                  )}

                  {(series.director || series.cast.length > 0) && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-white/[0.06] text-xs">
                      {series.director && (
                        <div>
                          <span className="text-slate-400">Emissora / Criação: </span>
                          <span className="text-slate-200 font-medium">{series.director}</span>
                        </div>
                      )}
                      {series.cast.length > 0 && (
                        <div>
                          <span className="text-slate-400">Elenco: </span>
                          <span className="text-slate-200">{series.cast.join(', ')}</span>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Franchise / Division Selector */}
                  <div className="pt-3 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
                    <span className="text-xs font-medium text-slate-400">Divisão do Catálogo</span>
                    <div className="flex items-center gap-1 p-1 rounded-lg bg-[#0B0D11] border border-white/[0.07]">
                      {(
                        [
                          { id: null, label: 'Geral' },
                          { id: 'dc', label: 'DCU (DC)' },
                          { id: 'marvel', label: 'MCU (Marvel)' },
                        ] as const
                      ).map((opt) => {
                        const active = (series.franchise ?? null) === opt.id;
                        return (
                          <button
                            key={opt.label}
                            type="button"
                            onClick={() =>
                              onUpdateSeriesFields(series.seriesKey, {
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
                </div>
              </div>

              {/* Season Tabs & Complete Episode List */}
              <div className="pt-5 border-t border-white/[0.08] space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="font-display text-base font-semibold text-white">
                    Todos os Episódios
                  </h2>

                  {series.seasonNumbers.length > 1 && (
                    <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#0B0D11] border border-white/[0.07]">
                      <button
                        type="button"
                        onClick={() => setSelectedSeason('all')}
                        className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                          selectedSeason === 'all'
                            ? 'bg-[#1F2533] text-white'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        Todas ({series.episodes.length})
                      </button>
                      {series.seasonNumbers.map((sNum) => {
                        const sCount = series.episodes.filter(
                          (ep) => (ep.seasonNumber ?? 1) === sNum
                        ).length;
                        return (
                          <button
                            key={sNum}
                            type="button"
                            onClick={() => setSelectedSeason(sNum)}
                            className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap tabular-nums ${
                              selectedSeason === sNum
                                ? 'bg-[#1F2533] text-white'
                                : 'text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            Temporada {sNum} ({sCount})
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="rounded-xl border border-white/[0.08] bg-[#0E1117] divide-y divide-white/[0.06]">
                  {sortedEpisodes.map((ep) => {
                    const isEditing = editingEpId === ep.id;
                    const code = formatEpisodeCode(ep.seasonNumber, ep.episodeNumber);
                    const displayEpTitle = ep.episodeTitle || ep.fileName;

                    return (
                      <div
                        key={ep.id}
                        className="p-3.5 sm:px-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-white/[0.02] transition-colors"
                      >
                        <div className="flex items-start sm:items-center gap-3.5 min-w-0 flex-1">
                          <span className="font-mono text-xs font-medium text-amber-400 tabular-nums shrink-0 mt-0.5 sm:mt-0 w-14">
                            {code}
                          </span>

                          {isEditing ? (
                            <div className="flex-1 flex flex-wrap items-center gap-2">
                              <input
                                type="number"
                                min={0}
                                value={epSeasonDraft}
                                onChange={(e) => setEpSeasonDraft(e.target.value)}
                                title="Temporada"
                                className="w-16 rounded-md bg-[#13161D] border border-white/[0.15] px-2 py-1 text-xs font-mono text-white focus:outline-none focus:border-amber-400"
                              />
                              <input
                                type="number"
                                min={0}
                                value={epNumberDraft}
                                onChange={(e) => setEpNumberDraft(e.target.value)}
                                title="Episódio"
                                className="w-16 rounded-md bg-[#13161D] border border-white/[0.15] px-2 py-1 text-xs font-mono text-white focus:outline-none focus:border-amber-400"
                              />
                              <input
                                type="text"
                                value={epTitleDraft}
                                onChange={(e) => setEpTitleDraft(e.target.value)}
                                autoFocus
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    handleSaveEpisodeEdit(ep);
                                  } else if (e.key === 'Escape') {
                                    setEditingEpId(null);
                                  }
                                }}
                                placeholder="Nome do episódio"
                                className="flex-1 min-w-[180px] rounded-md bg-[#13161D] border border-amber-400 px-2.5 py-1 text-sm text-white focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => handleSaveEpisodeEdit(ep)}
                                className="px-2.5 py-1 rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold"
                              >
                                Salvar
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingEpId(null)}
                                className="px-2 py-1 rounded-md text-xs text-slate-400 hover:text-white"
                              >
                                Cancelar
                              </button>
                            </div>
                          ) : (
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className={`text-sm font-medium leading-snug break-words ${
                                    ep.watched ? 'text-slate-400' : 'text-slate-100'
                                  }`}
                                >
                                  {displayEpTitle}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => startEditingEpisode(ep)}
                                  title="Editar nome e número do episódio"
                                  className="p-1 rounded text-slate-500 hover:text-amber-300 hover:bg-white/[0.06] transition-colors shrink-0"
                                >
                                  <Edit3 className="h-3.5 w-3.5" />
                                </button>
                              </div>

                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono text-slate-500 tabular-nums mt-0.5">
                                <span className="inline-flex items-center gap-1 text-slate-400">
                                  <HardDrive className="h-3 w-3" />
                                  {ep.driveName}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span className="truncate max-w-[260px]" title={ep.relativePath}>
                                  {ep.fileName}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span>
                                  {[ep.resolution, ep.extension, formatBytes(ep.fileSizeBytes)]
                                    .filter(Boolean)
                                    .join(' · ')}
                                </span>
                                {ep.playbackPositionSeconds && ep.playbackPositionSeconds >= 2 && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="text-amber-400">
                                      Parou em {formatPlaybackTime(ep.playbackPositionSeconds)}
                                    </span>
                                  </>
                                )}
                              </div>
                              {getPlaybackProgressPct(
                                ep.playbackPositionSeconds,
                                ep.playbackDurationSeconds
                              ) > 0 && (
                                <div className="mt-1.5 h-1 w-full max-w-[240px] rounded-full bg-white/[0.08] overflow-hidden">
                                  <div
                                    className="h-full bg-amber-400"
                                    style={{
                                      width: `${getPlaybackProgressPct(
                                        ep.playbackPositionSeconds,
                                        ep.playbackDurationSeconds
                                      )}%`,
                                    }}
                                  />
                                </div>
                              )}
                            </div>
                          )}
                        </div>

                        {!isEditing && (
                          <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
                            <button
                              type="button"
                              onClick={() => onUpdateEpisode({ ...ep, watched: !ep.watched })}
                              title={ep.watched ? 'Marcar como não visto' : 'Marcar como assistido'}
                              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border text-xs transition-colors ${
                                ep.watched
                                  ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                                  : 'bg-[#141821] border-white/[0.08] text-slate-400 hover:text-white'
                              }`}
                            >
                              {ep.watched ? (
                                <Eye className="h-3.5 w-3.5" />
                              ) : (
                                <EyeOff className="h-3.5 w-3.5" />
                              )}
                              <span className="hidden md:inline">
                                {ep.watched ? 'Visto' : 'Não visto'}
                              </span>
                            </button>

                            <button
                              type="button"
                              onClick={() => onConvertEpisodeToMovie(ep)}
                              title="Mover este arquivo para Filmes"
                              className="p-1.5 rounded-md bg-[#141821] border border-white/[0.08] text-slate-400 hover:text-white transition-colors"
                            >
                              <Film className="h-3.5 w-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={() => onDeleteEpisode(ep.id)}
                              title="Remover episódio da biblioteca"
                              className="p-1.5 rounded-md bg-[#141821] border border-white/[0.08] text-slate-400 hover:text-red-400 transition-colors"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={() => onPlayEpisode(ep)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition-colors"
                            >
                              <Play className="h-3 w-3 fill-current" />
                              {ep.playbackPositionSeconds && ep.playbackPositionSeconds >= 2
                                ? 'Continuar'
                                : 'Assistir'}
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {tab === 'rematch' && (
            <div className="space-y-5">
              <div>
                <h3 className="font-display text-base font-semibold text-white">
                  Buscar série correta na internet
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  A capa e sinopse escolhidas serão aplicadas a todos os {series.episodes.length}{' '}
                  episódios desta série.
                </p>
              </div>

              <form onSubmit={handleSearchSeries} className="flex flex-col sm:flex-row gap-2.5">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Digite o nome da série..."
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
                  <button
                    key={cand.id}
                    type="button"
                    onClick={() => {
                      onApplySeriesCandidate(series.seriesKey, cand);
                      setTab('episodes');
                    }}
                    className="flex gap-3.5 p-3 rounded-lg bg-[#0E1117] hover:bg-[#191E29] border border-white/[0.08] hover:border-amber-400/50 text-left transition-colors"
                  >
                    <PosterArtwork
                      posterUrl={cand.posterUrl}
                      title={cand.title}
                      year={cand.year}
                      className="w-16 aspect-[2/3] rounded shrink-0"
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="font-display text-sm font-semibold text-white leading-snug break-words">
                        {cand.title}
                      </div>
                      <div className="text-xs text-slate-400 tabular-nums">
                        {[cand.year, cand.director, cand.source].filter(Boolean).join(' · ')}
                      </div>
                      {cand.synopsis && (
                        <p className="text-xs text-slate-400 line-clamp-3 leading-relaxed">
                          {cand.synopsis}
                        </p>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {tab === 'edit' && (
            <form onSubmit={handleSaveFullEdit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs text-slate-400 mb-1.5">Nome da Série</label>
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
                  <label className="block text-xs text-slate-400 mb-1.5">Ano de Estreia</label>
                  <input
                    type="number"
                    value={editYear}
                    onChange={(e) => setEditYear(e.target.value)}
                    className="w-full rounded-lg bg-[#0B0D11] border border-white/[0.12] px-3 py-2 text-sm font-mono text-white focus:outline-none focus:border-amber-400"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1.5">Emissora / Criador</label>
                  <input
                    type="text"
                    value={editDirector}
                    onChange={(e) => setEditDirector(e.target.value)}
                    className="w-full rounded-lg bg-[#0B0D11] border border-white/[0.12] px-3 py-2 text-sm text-white focus:outline-none focus:border-amber-400"
                  />
                </div>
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
                <label className="block text-xs text-slate-400 mb-1.5">Sinopse da Série</label>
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
                  onClick={() => setTab('episodes')}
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
