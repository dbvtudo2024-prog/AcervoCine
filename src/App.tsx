import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  Check,
  Clock,
  Download,
  Edit3,
  Eye,
  Film,
  FolderPlus,
  HardDrive,
  Heart,
  ImagePlus,
  LayoutGrid,
  List,
  Menu,
  Play,
  RefreshCw,
  Search,
  Shield,
  Sparkles,
  Star,
  Trash2,
  Tv,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import { MovieDetailModal } from './components/MovieDetailModal';
import { PosterArtwork } from './components/PosterArtwork';
import { ScanDriveModal } from './components/ScanDriveModal';
import { SeriesDetailModal } from './components/SeriesDetailModal';
import { VideoPlayerModal } from './components/VideoPlayerModal';
import { primeAudioContext } from './utils/mediabunnyAudioPlayer';
import type {
  CatalogCandidate,
  DriveSource,
  MovieEntry,
  ScannedVideoFile,
  SeriesGroup,
} from './types/movie';
import {
  createSampleDriveScan,
  makeDriveId,
  scanDataTransfer,
  scanDirectoryHandle,
  scanFileList,
} from './utils/driveScanner';
import {
  detectFranchise,
  formatBytes,
  formatEpisodeCode,
  formatPlaybackTime,
  formatRuntime,
  getPlaybackProgressPct,
  makeSeriesKey,
  parseMovieFilename,
} from './utils/filenameParser';
import {
  clearPlaybackProgressSnapshot,
  deleteDrive,
  deleteMovie,
  deleteMoviesBatch,
  getAllDrives,
  getAllMovies,
  getDirectoryHandle,
  getPlayableFile,
  getPlayableSubtitles,
  getStoredPlaybackProgressMap,
  normalizeRelativePathForDrive,
  saveDirectoryHandle,
  saveDrive,
  saveFileHandle,
  saveMovie,
  saveMoviesBatch,
  savePlaybackProgressSnapshot,
  saveSubtitleHandles,
  setSessionFile,
  setSessionSubtitles,
} from './utils/libraryDb';
import {
  buildOrderedUniverseList,
  getDcuOrderMetadata,
  getMcuOrderMetadata,
  type McuOrderMode,
} from './utils/mcuOrder';

type NavFilter =
  | 'movies'
  | 'dc'
  | 'marvel'
  | 'series'
  | 'watched'
  | 'unwatched'
  | 'favorites'
  | 'pending';
type SortOption = 'added' | 'title' | 'year' | 'size' | 'rating';
type ViewMode = 'grid' | 'table';

interface NoticeState {
  type: 'info' | 'error';
  message: string;
}

function isMissingCoverOrPending(item: {
  catalogStatus: MovieEntry['catalogStatus'];
  posterUrl: string | null;
}): boolean {
  if (item.catalogStatus === 'manual') return false;
  if (item.catalogStatus === 'pending') return true;
  return !item.posterUrl;
}

function needsCatalogEnrichment(item: {
  catalogStatus: MovieEntry['catalogStatus'];
  posterUrl: string | null;
  synopsis: string;
}): boolean {
  if (item.catalogStatus === 'manual') return false;
  if (item.catalogStatus === 'pending' || item.catalogStatus === 'unmatched') return true;
  if (!item.posterUrl || !item.synopsis.trim()) return true;
  const s = item.synopsis;
  const hasEnglishHints =
    /\b(the|and|with|from|into|when|after|follows|story of|directed by|his|her|their)\b/i.test(s) &&
    !/\b(é um|é uma|uma|para|com|entre|após|quando|história|sobre|pelo|pela)\b/i.test(s);
  const hasPtPtHints =
    /\b(rapariga|equipa|telemóvel|ecrã|comboio|ficheiro|rasto|autocarro|vê-se no meio|mais célebre de sempre|tem de descobrir)\b/i.test(
      s
    );
  return hasEnglishHints || hasPtPtHints;
}

function normalizeForSearch(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function titlesShareSignificantWords(a: string, b: string): boolean {
  const wordsA = normalizeForSearch(a)
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2);
  const wordsB = new Set(
    normalizeForSearch(b)
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 2)
  );
  if (wordsA.length === 0 || wordsB.size === 0) return true;
  const hits = wordsA.filter((w) => wordsB.has(w)).length;
  return hits / wordsA.length >= 0.5;
}

function migrateEntry(raw: MovieEntry): {
  entry: MovieEntry;
  migrated: boolean;
  needsPtRefresh: boolean;
} {
  const parsed = parseMovieFilename(raw.fileName, raw.relativePath);
  const baseMediaType = raw.mediaType ?? 'movie';
  const wasPreMcuDcu = raw.franchiseVersion !== 5;
  const wasPrePtBr = raw.ptBrVerified !== true || (raw.ptBrTitleVersion ?? 0) < 3;
  const needsUnmatchedRetry =
    (raw.ptBrTitleVersion ?? 0) < 5 &&
    raw.catalogStatus === 'unmatched' &&
    !raw.posterUrl;
  const effectiveYear = raw.year ?? parsed.parsedYear;

  const detectedFranchise = detectFranchise({
    title: raw.title || parsed.parsedTitle,
    originalTitle: raw.originalTitle,
    fileName: raw.fileName,
    relativePath: raw.relativePath,
    synopsis: raw.synopsis,
    year: effectiveYear,
    mediaType: baseMediaType,
  });

  const resolvedFranchise =
    !wasPreMcuDcu
      ? raw.franchise ?? null
      : raw.catalogStatus === 'manual'
        ? raw.franchise ?? detectedFranchise
        : detectedFranchise;

  const englishOverwrotePortuguese =
    raw.catalogStatus !== 'manual' &&
    Boolean(raw.originalTitle) &&
    raw.title.toLowerCase() === raw.originalTitle.toLowerCase() &&
    Boolean(raw.parsedTitle) &&
    !titlesShareSignificantWords(raw.parsedTitle, raw.originalTitle);

  const isWikiSource = raw.catalogSource === 'Wikipédia PT' || raw.catalogSource === 'Wikipédia';
  const bogusWikiOverwrite =
    raw.catalogStatus !== 'manual' &&
    isWikiSource &&
    Boolean(raw.parsedTitle) &&
    !titlesShareSignificantWords(raw.parsedTitle, raw.title);

  const looksLikeComicBookFilm =
    /\b(marvel|mcu|dc|dcu|homem|aranha|spider|iron|ferro|thor|hulk|vingadores|avengers|capit|guerra|guardi|formiga|estranho|strange|pantera|vi[uú]va|black|shang|eternos|eternals|deadpool|quarteto|fantastic|thunderbolts|batman|superman|supergirl|flash|aquaman|shazam|mulher|wonder|liga|justice|esquadr|suicide|aves|ad[aã]o|besouro|blue|beetle|coringa|joker|x[- ]?men|venom|wolverine|wandavision|loki|gavi[aã]o|hawkeye|cavaleiro|moon\s+knight|groot|demolidor|daredevil|justiceiro|punisher|shield|carter|jessica\s+jones|luke\s+cage|defensores|defenders|inumanos|inhumans|fugitivos|runaways|manto|cloak|helstrom|agatha|pacificador|peacemaker|criaturas|commandos)\b/i.test(
      `${raw.title} ${raw.originalTitle} ${raw.fileName}`
    );

  const needsPtRefresh =
    needsUnmatchedRetry ||
    (raw.catalogStatus === 'cataloged' &&
      raw.catalogSource !== 'manual' &&
      ((wasPrePtBr &&
        (raw.catalogSource !== 'JustWatch PT-BR' ||
          englishOverwrotePortuguese ||
          bogusWikiOverwrite ||
          isWikiSource)) ||
        (wasPreMcuDcu && !resolvedFranchise && looksLikeComicBookFilm)));

  if (raw.catalogStatus === 'manual') {
    return {
      migrated: wasPreMcuDcu || wasPrePtBr,
      needsPtRefresh: false,
      entry: {
        ...raw,
        mediaType: baseMediaType,
        franchise: resolvedFranchise,
        franchiseVersion: 5,
        ptBrVerified: true,
        ptBrTitleVersion: 5,
        seriesKey:
          baseMediaType === 'series'
            ? raw.seriesKey || makeSeriesKey(raw.title || raw.parsedTitle)
            : null,
        seasonNumber: raw.seasonNumber ?? null,
        episodeNumber: raw.episodeNumber ?? null,
        episodeTitle: raw.episodeTitle ?? '',
      },
    };
  }

  const looksLikeUnparsedSeriesTitle = /\b[ST]\d{1,2}\s*[-–.]?\s*E(?:P)?\d{1,3}\b/i.test(
    raw.title
  );

  if (
    parsed.mediaType === 'series' &&
    (baseMediaType !== 'series' || !raw.seriesKey || looksLikeUnparsedSeriesTitle)
  ) {
    const cleanSeriesTitle = parsed.parsedTitle;
    return {
      migrated: true,
      needsPtRefresh: false,
      entry: {
        ...raw,
        mediaType: 'series',
        franchise: detectFranchise({
          title: cleanSeriesTitle,
          originalTitle: raw.originalTitle,
          fileName: raw.fileName,
          relativePath: raw.relativePath,
          synopsis: raw.synopsis,
          year: effectiveYear,
          mediaType: 'series',
        }),
        franchiseVersion: 5,
        ptBrVerified: true,
        ptBrTitleVersion: 5,
        seriesKey: makeSeriesKey(cleanSeriesTitle),
        seasonNumber: parsed.seasonNumber ?? raw.seasonNumber ?? 1,
        episodeNumber: parsed.episodeNumber ?? raw.episodeNumber ?? 1,
        episodeTitle: raw.episodeTitle || parsed.episodeTitle,
        parsedTitle: cleanSeriesTitle,
        parsedYear: parsed.parsedYear ?? raw.parsedYear,
        title: raw.catalogStatus === 'cataloged' && !looksLikeUnparsedSeriesTitle ? raw.title : cleanSeriesTitle,
        originalTitle:
          raw.catalogStatus === 'cataloged' && !looksLikeUnparsedSeriesTitle
            ? raw.originalTitle
            : cleanSeriesTitle,
        catalogStatus:
          raw.catalogStatus === 'cataloged' && !looksLikeUnparsedSeriesTitle
            ? 'cataloged'
            : 'pending',
      },
    };
  }

  if (
    baseMediaType === 'series' &&
    parsed.mediaType === 'movie'
  ) {
    const recoveredMovieTitle =
      raw.catalogStatus === 'cataloged' && raw.title && !looksLikeUnparsedSeriesTitle
        ? raw.title
        : parsed.parsedTitle;
    const recoveredFranchise = detectFranchise({
      title: recoveredMovieTitle,
      originalTitle: raw.originalTitle,
      fileName: raw.fileName,
      relativePath: raw.relativePath,
      synopsis: raw.synopsis,
      year: effectiveYear,
      mediaType: 'movie',
    });
    const mcuRule =
      recoveredFranchise === 'marvel'
        ? getMcuOrderMetadata({
            title: recoveredMovieTitle,
            originalTitle: raw.originalTitle,
            fileName: raw.fileName,
            year: effectiveYear,
          })
        : recoveredFranchise === 'dc'
          ? getDcuOrderMetadata({
              title: recoveredMovieTitle,
              originalTitle: raw.originalTitle,
              fileName: raw.fileName,
              year: effectiveYear,
            })
          : null;
    const finalRecoveredTitle =
      mcuRule?.ruleTitle &&
      mcuRule.ruleMediaType === 'movie' &&
      normalizeForSearch(recoveredMovieTitle) ===
        normalizeForSearch(raw.originalTitle || recoveredMovieTitle) &&
      normalizeForSearch(mcuRule.ruleTitle) !== normalizeForSearch(recoveredMovieTitle)
        ? mcuRule.ruleTitle
        : recoveredMovieTitle;

    return {
      migrated: true,
      needsPtRefresh: false,
      entry: {
        ...raw,
        mediaType: 'movie',
        franchise: recoveredFranchise,
        franchiseVersion: 5,
        ptBrVerified: true,
        ptBrTitleVersion: 5,
        seriesKey: null,
        seasonNumber: null,
        episodeNumber: null,
        episodeTitle: '',
        parsedTitle: parsed.parsedTitle,
        parsedYear: parsed.parsedYear ?? raw.parsedYear,
        title: finalRecoveredTitle,
        originalTitle: raw.originalTitle || parsed.parsedTitle,
        catalogStatus:
          raw.catalogStatus === 'cataloged' && !looksLikeUnparsedSeriesTitle
            ? 'cataloged'
            : 'pending',
      },
    };
  }

  if (
    baseMediaType === 'movie' &&
    raw.catalogStatus === 'unmatched' &&
    parsed.parsedTitle &&
    parsed.parsedTitle !== raw.parsedTitle
  ) {
    return {
      migrated: true,
      needsPtRefresh: false,
      entry: {
        ...raw,
        mediaType: 'movie',
        franchise: resolvedFranchise,
        franchiseVersion: 5,
        ptBrVerified: true,
        ptBrTitleVersion: 5,
        seriesKey: null,
        seasonNumber: null,
        episodeNumber: null,
        episodeTitle: '',
        parsedTitle: parsed.parsedTitle,
        title: parsed.parsedTitle,
        originalTitle: parsed.parsedTitle,
        catalogStatus: 'pending',
      },
    };
  }

  const baseTitle = bogusWikiOverwrite || englishOverwrotePortuguese ? raw.parsedTitle : raw.title;
  const baseOriginalTitle = bogusWikiOverwrite ? raw.parsedTitle : raw.originalTitle;
  const mcuMeta =
    resolvedFranchise === 'marvel'
      ? getMcuOrderMetadata({
          title: baseTitle,
          originalTitle: baseOriginalTitle,
          fileName: raw.fileName,
          year: effectiveYear,
        })
      : resolvedFranchise === 'dc'
        ? getDcuOrderMetadata({
            title: baseTitle,
            originalTitle: baseOriginalTitle,
            fileName: raw.fileName,
            year: effectiveYear,
          })
        : null;
  const localizedMcuTitle =
    mcuMeta?.ruleTitle &&
    mcuMeta.ruleMediaType === baseMediaType &&
    normalizeForSearch(baseTitle) === normalizeForSearch(baseOriginalTitle || baseTitle) &&
    normalizeForSearch(mcuMeta.ruleTitle) !== normalizeForSearch(baseTitle)
      ? mcuMeta.ruleTitle
      : baseTitle;
  const mcuTitleChanged = localizedMcuTitle !== raw.title;

  return {
    migrated:
      raw.mediaType === undefined ||
      wasPreMcuDcu ||
      wasPrePtBr ||
      needsUnmatchedRetry ||
      englishOverwrotePortuguese ||
      bogusWikiOverwrite ||
      mcuTitleChanged,
    needsPtRefresh,
    entry: {
      ...raw,
      mediaType: baseMediaType,
      title: localizedMcuTitle,
      originalTitle: baseOriginalTitle,
      synopsis: bogusWikiOverwrite ? '' : raw.synopsis,
      posterUrl: bogusWikiOverwrite ? null : raw.posterUrl,
      catalogSource: bogusWikiOverwrite ? '' : raw.catalogSource,
      franchise: resolvedFranchise,
      franchiseVersion: 5,
      ptBrVerified: true,
      ptBrTitleVersion: 5,
      seriesKey:
        baseMediaType === 'series'
          ? raw.seriesKey || makeSeriesKey(localizedMcuTitle || raw.parsedTitle)
          : null,
      seasonNumber: raw.seasonNumber ?? null,
      episodeNumber: raw.episodeNumber ?? null,
      episodeTitle: raw.episodeTitle ?? '',
    },
  };
}

function scoreMovieEntry(m: MovieEntry): number {
  let score = 0;
  if (m.catalogStatus === 'manual') score += 100;
  else if (m.catalogStatus === 'cataloged') score += 50;
  else if (m.catalogStatus === 'unmatched') score += 10;
  if (m.posterUrl) score += 20;
  if (m.synopsis.trim()) score += 15;
  if (m.hasFileHandle) score += 8;
  if (m.franchise) score += 5;
  if (m.watched) score += 3;
  if (m.favorite) score += 3;
  if (m.userRating > 0) score += 2;
  return score;
}

function mergeDuplicateMoviePair(existing: MovieEntry, incoming: MovieEntry): MovieEntry {
  const existingScore = scoreMovieEntry(existing);
  const incomingScore = scoreMovieEntry(incoming);
  const metaPrimary = existingScore >= incomingScore ? existing : incoming;
  const metaSecondary = metaPrimary === existing ? incoming : existing;

  // Prefer the file identity of whichever entry holds a valid handle or newer scan info
  const locationSource =
    incoming.hasFileHandle && !existing.hasFileHandle
      ? incoming
      : existing.hasFileHandle && !incoming.hasFileHandle
        ? existing
        : existing.addedAt >= incoming.addedAt
          ? existing
          : incoming;

  const latestPlayed =
    (existing.lastPlayedAt ?? 0) >= (incoming.lastPlayedAt ?? 0) ? existing : incoming;

  return {
    ...metaPrimary,
    id: locationSource.id,
    driveId: locationSource.driveId,
    driveName: locationSource.driveName,
    relativePath: locationSource.relativePath,
    fileName: locationSource.fileName,
    fileSizeBytes: locationSource.fileSizeBytes || metaPrimary.fileSizeBytes,
    extension: locationSource.extension || metaPrimary.extension,
    lastModified: Math.max(existing.lastModified, incoming.lastModified),
    hasFileHandle: existing.hasFileHandle || incoming.hasFileHandle,
    posterUrl: metaPrimary.posterUrl || metaSecondary.posterUrl,
    synopsis: metaPrimary.synopsis.trim() ? metaPrimary.synopsis : metaSecondary.synopsis,
    director: metaPrimary.director || metaSecondary.director,
    cast: metaPrimary.cast.length > 0 ? metaPrimary.cast : metaSecondary.cast,
    genres: metaPrimary.genres.length > 0 ? metaPrimary.genres : metaSecondary.genres,
    runtimeMinutes: metaPrimary.runtimeMinutes ?? metaSecondary.runtimeMinutes,
    franchise: metaPrimary.franchise ?? metaSecondary.franchise ?? null,
    watched: existing.watched || incoming.watched,
    favorite: existing.favorite || incoming.favorite,
    userRating: Math.max(existing.userRating, incoming.userRating),
    notes: existing.notes.trim() ? existing.notes : incoming.notes,
    addedAt: Math.min(existing.addedAt, incoming.addedAt),
    playbackPositionSeconds: latestPlayed.playbackPositionSeconds,
    playbackDurationSeconds: latestPlayed.playbackDurationSeconds,
    lastPlayedAt: latestPlayed.lastPlayedAt,
  };
}

function isSameMediaDuplicate(a: MovieEntry, b: MovieEntry): boolean {
  if (a.id === b.id) return true;
  const pathA = normalizeRelativePathForDrive(a.relativePath, a.driveName).toLowerCase();
  const pathB = normalizeRelativePathForDrive(b.relativePath, b.driveName).toLowerCase();
  if (a.driveId === b.driveId && pathA === pathB) return true;

  const nameA = a.fileName.normalize('NFC').toLowerCase();
  const nameB = b.fileName.normalize('NFC').toLowerCase();
  if (a.fileSizeBytes > 0 && a.fileSizeBytes === b.fileSizeBytes && nameA === nameB) {
    return true;
  }

  if (a.fileSizeBytes > 1_048_576 && a.fileSizeBytes === b.fileSizeBytes && a.mediaType === b.mediaType) {
    if (a.mediaType === 'series') {
      return (
        Boolean(a.seriesKey) &&
        a.seriesKey === b.seriesKey &&
        a.seasonNumber === b.seasonNumber &&
        a.episodeNumber === b.episodeNumber
      );
    }
    if (
      a.driveId === b.driveId ||
      titlesShareSignificantWords(a.title || a.parsedTitle, b.title || b.parsedTitle)
    ) {
      return true;
    }
  }

  return false;
}

function deduplicateMovies(entries: MovieEntry[]): {
  unique: MovieEntry[];
  updated: MovieEntry[];
  removedIds: string[];
} {
  const unique: MovieEntry[] = [];
  const byId = new Map<string, number>();
  const byDrivePath = new Map<string, number>();
  const byNameSize = new Map<string, number>();
  const byLargeSize = new Map<number, number[]>();
  const updatedIds = new Set<string>();
  const removedIds = new Set<string>();

  const registerIndex = (item: MovieEntry, idx: number) => {
    byId.set(item.id, idx);
    const norm = normalizeRelativePathForDrive(item.relativePath, item.driveName).toLowerCase();
    byDrivePath.set(`${item.driveId}::${norm}`, idx);
    if (item.fileSizeBytes > 0) {
      byNameSize.set(
        `${item.fileName.normalize('NFC').toLowerCase()}::${item.fileSizeBytes}`,
        idx
      );
    }
    if (item.fileSizeBytes > 1_048_576) {
      const list = byLargeSize.get(item.fileSizeBytes);
      if (list) {
        if (!list.includes(idx)) list.push(idx);
      } else {
        byLargeSize.set(item.fileSizeBytes, [idx]);
      }
    }
  };

  for (const item of entries) {
    const norm = normalizeRelativePathForDrive(item.relativePath, item.driveName).toLowerCase();
    const nameSizeKey = `${item.fileName.normalize('NFC').toLowerCase()}::${item.fileSizeBytes}`;

    let matchIdx =
      byId.get(item.id) ??
      byDrivePath.get(`${item.driveId}::${norm}`) ??
      (item.fileSizeBytes > 0 ? byNameSize.get(nameSizeKey) : undefined);

    if (matchIdx === undefined && item.fileSizeBytes > 1_048_576) {
      const candidates = byLargeSize.get(item.fileSizeBytes) ?? [];
      for (const idx of candidates) {
        if (isSameMediaDuplicate(unique[idx], item)) {
          matchIdx = idx;
          break;
        }
      }
    }

    if (matchIdx !== undefined) {
      const prev = unique[matchIdx];
      const merged = mergeDuplicateMoviePair(prev, item);
      unique[matchIdx] = merged;
      updatedIds.add(merged.id);
      if (prev.id !== merged.id) removedIds.add(prev.id);
      if (item.id !== merged.id) removedIds.add(item.id);
      registerIndex(merged, matchIdx);
    } else {
      const nextIdx = unique.length;
      unique.push(item);
      registerIndex(item, nextIdx);
    }
  }

  for (const keep of unique) {
    removedIds.delete(keep.id);
  }

  return {
    unique,
    updated: unique.filter((m) => updatedIds.has(m.id)),
    removedIds: Array.from(removedIds),
  };
}

function buildSeriesGroups(entries: MovieEntry[]): SeriesGroup[] {
  const map = new Map<string, MovieEntry[]>();
  for (const item of entries) {
    if (item.mediaType !== 'series') continue;
    const key = item.seriesKey || makeSeriesKey(item.title || item.parsedTitle);
    const arr = map.get(key);
    if (arr) arr.push(item);
    else map.set(key, [item]);
  }

  const groups: SeriesGroup[] = [];
  for (const [seriesKey, episodes] of map.entries()) {
    const primary =
      episodes.find((e) => e.posterUrl && e.synopsis) ??
      episodes.find((e) => e.posterUrl) ??
      episodes[0];

    const seasonsSet = new Set<number>();
    let watchedCount = 0;
    let totalBytes = 0;
    let anyFavorite = false;
    let latestAddedAt = 0;

    for (const ep of episodes) {
      seasonsSet.add(ep.seasonNumber ?? 1);
      if (ep.watched) watchedCount++;
      totalBytes += ep.fileSizeBytes;
      if (ep.favorite) anyFavorite = true;
      if (ep.addedAt > latestAddedAt) latestAddedAt = ep.addedAt;
    }

    groups.push({
      seriesKey,
      title: primary.title,
      originalTitle: primary.originalTitle,
      year: primary.year,
      synopsis: primary.synopsis,
      posterUrl: primary.posterUrl,
      director: primary.director,
      cast: primary.cast,
      genres: primary.genres,
      episodes,
      seasonNumbers: Array.from(seasonsSet).sort((a, b) => a - b),
      watchedCount,
      totalBytes,
      favorite: anyFavorite,
      catalogStatus: primary.catalogStatus,
      catalogSource: primary.catalogSource,
      franchise: episodes.find((e) => e.franchise)?.franchise ?? null,
      latestAddedAt,
    });
  }

  return groups;
}

export default function App() {
  const [items, setItems] = useState<MovieEntry[]>([]);
  const [drives, setDrives] = useState<DriveSource[]>([]);
  const [loadingDb, setLoadingDb] = useState(true);

  const [navFilter, setNavFilter] = useState<NavFilter>('movies');
  const [selectedDriveId, setSelectedDriveId] = useState<string | null>(null);
  const [selectedGenre, setSelectedGenre] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [sortBy, setSortBy] = useState<SortOption>('added');
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [mcuOrderMode, setMcuOrderMode] = useState<McuOrderMode>(() => {
    try {
      const saved = localStorage.getItem('acervocine_mcu_order');
      if (saved === 'chronological' || saved === 'release' || saved === 'default') {
        return saved;
      }
    } catch {
      // Ignore storage failures
    }
    return 'default';
  });
  const [dcuOrderMode, setDcuOrderMode] = useState<McuOrderMode>(() => {
    try {
      const saved = localStorage.getItem('acervocine_dcu_order');
      if (saved === 'chronological' || saved === 'release' || saved === 'default') {
        return saved;
      }
    } catch {
      // Ignore storage failures
    }
    return 'default';
  });

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [scanModalOpen, setScanModalOpen] = useState(false);
  const [selectedMovieId, setSelectedMovieId] = useState<string | null>(null);
  const [movieModalInitialTab, setMovieModalInitialTab] = useState<'details' | 'cover'>('details');
  const [selectedSeriesKey, setSelectedSeriesKey] = useState<string | null>(null);

  const openMovieDetails = useCallback(
    (movieId: string, initialTab: 'details' | 'cover' = 'details') => {
      setMovieModalInitialTab(initialTab);
      setSelectedMovieId(movieId);
    },
    []
  );

  // Quick inline rename modal for table/card edit
  const [quickRenameTarget, setQuickRenameTarget] = useState<{
    kind: 'movie' | 'series';
    idOrKey: string;
    currentTitle: string;
  } | null>(null);
  const [quickRenameDraft, setQuickRenameDraft] = useState('');

  const [playerMovie, setPlayerMovie] = useState<MovieEntry | null>(null);
  const [playerFile, setPlayerFile] = useState<File | null>(null);
  const [playerSubtitles, setPlayerSubtitles] = useState<File[]>([]);

  const [scanningLabel, setScanningLabel] = useState<string | null>(null);
  const [catalogProgress, setCatalogProgress] = useState<{
    done: number;
    total: number;
    currentTitle: string;
  } | null>(null);
  const [windowDragging, setWindowDragging] = useState(false);
  const [notice, setNotice] = useState<NoticeState | null>(null);

  const itemsRef = useRef<MovieEntry[]>([]);
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  const drivesRef = useRef<DriveSource[]>([]);
  useEffect(() => {
    drivesRef.current = drives;
  }, [drives]);

  const playerMovieRef = useRef<MovieEntry | null>(null);
  useEffect(() => {
    playerMovieRef.current = playerMovie;
  }, [playerMovie]);

  const cancelCatalogRef = useRef(false);
  const syncingRef = useRef(false);
  const lastAutoSyncRef = useRef(0);
  const ingestQueueRef = useRef<Promise<void>>(Promise.resolve());
  const syncHandlesFnRef = useRef<((targetDrives?: DriveSource[]) => Promise<void>) | null>(null);
  const backupInputRef = useRef<HTMLInputElement>(null);
  const fallbackFolderInputRef = useRef<HTMLInputElement>(null);

  const showNotice = useCallback((type: 'info' | 'error', message: string) => {
    setNotice({ type, message });
    setTimeout(() => {
      setNotice((prev) => (prev?.message === message ? null : prev));
    }, 6000);
  }, []);

  // Catalog movies individually and series once per unique seriesKey
  const runCatalogQueue = useCallback(async (targets: MovieEntry[]) => {
    if (targets.length === 0) return;
    cancelCatalogRef.current = false;

    interface CatalogJob {
      representative: MovieEntry;
      affectedIds: string[];
    }

    const jobs: CatalogJob[] = [];
    const seriesBuckets = new Map<string, MovieEntry[]>();

    for (const item of targets) {
      if (item.mediaType === 'series') {
        const key = item.seriesKey || makeSeriesKey(item.parsedTitle || item.title);
        const list = seriesBuckets.get(key);
        if (list) list.push(item);
        else seriesBuckets.set(key, [item]);
      } else {
        jobs.push({ representative: item, affectedIds: [item.id] });
      }
    }

    for (const epList of seriesBuckets.values()) {
      jobs.push({
        representative: epList[0],
        affectedIds: epList.map((e) => e.id),
      });
    }

    setCatalogProgress({
      done: 0,
      total: jobs.length,
      currentTitle: jobs[0].representative.parsedTitle || jobs[0].representative.title,
    });

    let completed = 0;
    let cursor = 0;
    const concurrency = 3;

    const worker = async () => {
      while (!cancelCatalogRef.current) {
        const index = cursor++;
        if (index >= jobs.length) break;
        const job = jobs[index];
        const rep = job.representative;

        setCatalogProgress((prev) =>
          prev ? { ...prev, currentTitle: rep.parsedTitle || rep.title } : null
        );

        let match: CatalogCandidate | null = null;
        let requestSucceeded = false;
        try {
          const res = await fetch('/api/catalog', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              title: rep.parsedTitle || rep.title,
              year: rep.parsedYear,
              rawFilename: rep.fileName,
              mediaType: rep.mediaType,
            }),
          });

          if (res.ok) {
            const data = (await res.json()) as { bestMatch?: CatalogCandidate | null };
            match = data.bestMatch ?? null;
            requestSucceeded = true;
          }
        } catch {
          match = null;
        }

        const affectedSet = new Set(job.affectedIds);
        const updatedMap = new Map<string, MovieEntry>();

        for (const m of itemsRef.current) {
          if (!affectedSet.has(m.id)) continue;
          const matchIsEnglishOnly =
            match &&
            match.title.toLowerCase() === (match.originalTitle || '').toLowerCase() &&
            Boolean(m.parsedTitle) &&
            !titlesShareSignificantWords(m.parsedTitle, match.originalTitle || match.title);
          const nextTitle = matchIsEnglishOnly ? m.parsedTitle : match?.title || m.title;
          const nextOriginalTitle = match?.originalTitle || m.originalTitle;
          const nextSynopsis = match?.synopsis || m.synopsis;
          const nextYear = match?.year ?? m.year;
          const nextFranchise =
            m.catalogStatus === 'manual'
              ? m.franchise ?? null
              : match?.franchise ??
                detectFranchise({
                  title: nextTitle,
                  originalTitle: nextOriginalTitle,
                  fileName: m.fileName,
                  relativePath: m.relativePath,
                  synopsis: nextSynopsis,
                  year: nextYear,
                  mediaType: m.mediaType,
                });

          const next: MovieEntry = match
            ? {
                ...m,
                title: nextTitle,
                originalTitle: nextOriginalTitle,
                seriesKey:
                  m.mediaType === 'series' ? makeSeriesKey(nextTitle) : m.seriesKey,
                year: nextYear,
                synopsis: nextSynopsis,
                posterUrl: match.posterUrl || m.posterUrl,
                director: match.director || m.director,
                cast: match.cast?.length ? match.cast : m.cast,
                genres: match.genres?.length ? match.genres : m.genres,
                runtimeMinutes: match.runtimeMinutes ?? m.runtimeMinutes,
                franchise: nextFranchise,
                franchiseVersion: 5,
                ptBrVerified: true,
                ptBrTitleVersion: 5,
                catalogStatus: match.posterUrl || match.synopsis ? 'cataloged' : 'unmatched',
                catalogSource: match.source,
              }
            : {
                ...m,
                franchise: nextFranchise,
                franchiseVersion: 5,
                ptBrVerified: true,
                ptBrTitleVersion: requestSucceeded ? 5 : 4,
                catalogStatus: requestSucceeded ? 'unmatched' : 'pending',
              };
          updatedMap.set(m.id, next);
        }

        if (updatedMap.size > 0) {
          setItems((prev) => prev.map((m) => updatedMap.get(m.id) ?? m));
          await saveMoviesBatch(Array.from(updatedMap.values()));
        }

        completed++;
        setCatalogProgress((prev) => (prev ? { ...prev, done: completed } : null));
      }
    };

    await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, worker));
    setCatalogProgress(null);
  }, []);

  // Load saved library from IndexedDB on startup and migrate any legacy series/titles/franchises
  useEffect(() => {
    let active = true;
    Promise.all([getAllMovies(), getAllDrives()])
      .then(async ([loadedItems, loadedDrives]) => {
        if (!active) return;

        const progressMap = getStoredPlaybackProgressMap();
        const migratedList: MovieEntry[] = [];
        const changedEntries: MovieEntry[] = [];
        const pendingStartupCatalog: MovieEntry[] = [];

        for (const raw of loadedItems) {
          const { entry: baseEntry, migrated, needsPtRefresh } = migrateEntry(raw);
          const snap = progressMap[baseEntry.id];
          const snapNewer = Boolean(snap && snap.lastPlayedAt > (baseEntry.lastPlayedAt ?? 0));
          const entry: MovieEntry = snapNewer
            ? {
                ...baseEntry,
                playbackPositionSeconds: snap.positionSeconds,
                playbackDurationSeconds: snap.durationSeconds,
                lastPlayedAt: snap.lastPlayedAt,
                watched: baseEntry.watched || Boolean(snap.watched),
              }
            : baseEntry;
          migratedList.push(entry);
          if (migrated || snapNewer) {
            changedEntries.push(entry);
          }
          if (entry.catalogStatus === 'pending' || needsPtRefresh) {
            pendingStartupCatalog.push(entry);
          }
        }

        const deduped = deduplicateMovies(migratedList);
        const dedupedIdSet = new Set(deduped.unique.map((m) => m.id));
        const toSaveMap = new Map<string, MovieEntry>();
        for (const c of changedEntries) {
          if (dedupedIdSet.has(c.id)) toSaveMap.set(c.id, c);
        }
        for (const u of deduped.updated) {
          toSaveMap.set(u.id, u);
        }

        itemsRef.current = deduped.unique;
        drivesRef.current = loadedDrives;
        setItems(deduped.unique);
        setDrives(loadedDrives);
        setLoadingDb(false);

        if (deduped.removedIds.length > 0) {
          await deleteMoviesBatch(deduped.removedIds);
        }
        if (toSaveMap.size > 0) {
          await saveMoviesBatch(Array.from(toSaveMap.values()));
        }
        const pendingCatalogUnique = pendingStartupCatalog.filter((m) => dedupedIdSet.has(m.id));
        if (active && pendingCatalogUnique.length > 0) {
          await runCatalogQueue(pendingCatalogUnique);
        }
        if (active && loadedDrives.some((d) => d.kind === 'directory-handle')) {
          void syncHandlesFnRef.current?.(loadedDrives);
        }
      })
      .catch(() => {
        if (active) {
          showNotice('error', 'Não foi possível carregar o banco local do navegador.');
          setLoadingDb(false);
        }
      });
    return () => {
      active = false;
    };
  }, [runCatalogQueue, showNotice]);

  // Process newly scanned video files, merge with existing records, and launch internet lookup
  const ingestScannedFiles = useCallback(
    async (
      driveId: string,
      driveName: string,
      kind: DriveSource['kind'],
      scannedFiles: ScannedVideoFile[],
      dirHandle?: FileSystemDirectoryHandle,
      isFullDriveScan = false
    ) => {
      if (scannedFiles.length === 0) {
        showNotice(
          'info',
          `Nenhum arquivo de vídeo (.mkv, .mp4, .avi, .mov...) encontrado em "${driveName}".`
        );
        return;
      }

      let toCatalog: MovieEntry[] = [];
      let mergedCount = 0;
      let newCount = 0;

      const runSerializedIngest = ingestQueueRef.current
        .catch(() => {})
        .then(async () => {
          if (dirHandle) {
            await saveDirectoryHandle(driveId, dirHandle);
          }

          const wasEmptyLibrary = itemsRef.current.length === 0;
          const existingMap = new Map(itemsRef.current.map((m) => [m.id, m]));
          const existingByNormPath = new Map<string, MovieEntry>();
          const existingByNameSize = new Map<string, MovieEntry>();
          const existingByDriveLargeSize = new Map<number, MovieEntry>();
          for (const m of itemsRef.current) {
            const norm = normalizeRelativePathForDrive(
              m.relativePath,
              m.driveName || driveName
            ).toLowerCase();
            existingByNormPath.set(`${m.driveId}::${norm}`, m);
            if (m.fileSizeBytes > 0) {
              existingByNameSize.set(
                `${m.fileName.normalize('NFC').toLowerCase()}::${m.fileSizeBytes}`,
                m
              );
            }
            if (m.driveId === driveId && m.fileSizeBytes > 1_048_576) {
              existingByDriveLargeSize.set(m.fileSizeBytes, m);
            }
          }

          const now = Date.now();
          const mergedEntries: MovieEntry[] = [];
          const seenCanonicalIds = new Set<string>();
          const seenBatchNameSizes = new Set<string>();
          let totalBytes = 0;

          for (const sf of scannedFiles) {
            const parsed = parseMovieFilename(sf.fileName, sf.relativePath);
            const sfNormPath = normalizeRelativePathForDrive(sf.relativePath, driveName).toLowerCase();
            const sfNameSizeKey = `${sf.fileName.normalize('NFC').toLowerCase()}::${sf.fileSizeBytes}`;
            const sizeCandidate =
              sf.fileSizeBytes > 1_048_576
                ? existingByDriveLargeSize.get(sf.fileSizeBytes)
                : undefined;
            const sizeCandidateMatches =
              sizeCandidate &&
              titlesShareSignificantWords(
                sizeCandidate.parsedTitle || sizeCandidate.title,
                parsed.parsedTitle
              )
                ? sizeCandidate
                : undefined;
            const existing =
              existingMap.get(sf.id) ??
              existingByNormPath.get(`${driveId}::${sfNormPath}`) ??
              (sf.fileSizeBytes > 0 ? existingByNameSize.get(sfNameSizeKey) : undefined) ??
              sizeCandidateMatches;
            const canonicalId = existing ? existing.id : sf.id;

            // Skip duplicate entries resolving to the same canonical movie or identical file in the same batch
            if (
              seenCanonicalIds.has(canonicalId) ||
              (sf.fileSizeBytes > 0 && seenBatchNameSizes.has(sfNameSizeKey))
            ) {
              continue;
            }
            seenCanonicalIds.add(canonicalId);
            if (sf.fileSizeBytes > 0) {
              seenBatchNameSizes.add(sfNameSizeKey);
            }
            totalBytes += sf.fileSizeBytes;

            if (sf.file) {
              setSessionFile(canonicalId, sf.file, {
                driveId,
                driveName,
                relativePath: sf.relativePath,
              });
            }
            if (sf.fileHandle) {
              await saveFileHandle(canonicalId, sf.fileHandle);
            }
            if (sf.subtitleFiles && sf.subtitleFiles.length > 0) {
              const subFiles = sf.subtitleFiles
                .map((s) => s.file)
                .filter((f): f is File => Boolean(f));
              const subHandles = sf.subtitleFiles
                .map((s) => s.fileHandle)
                .filter((h): h is FileSystemFileHandle => Boolean(h));
              if (subFiles.length > 0) {
                setSessionSubtitles(canonicalId, subFiles);
              }
              if (subHandles.length > 0) {
                await saveSubtitleHandles(canonicalId, subHandles);
              }
            }

            if (existing) {
              const shouldReclassifyToSeries =
                existing.catalogStatus !== 'manual' &&
                parsed.mediaType === 'series' &&
                existing.mediaType !== 'series';
              const shouldReclassifyToMovie =
                existing.catalogStatus !== 'manual' &&
                parsed.mediaType === 'movie' &&
                existing.mediaType === 'series';

              const refreshed: MovieEntry = shouldReclassifyToSeries
                ? {
                    ...existing,
                    driveId,
                    driveName,
                    relativePath: sf.relativePath,
                    fileName: sf.fileName,
                    mediaType: 'series',
                    seriesKey: makeSeriesKey(parsed.parsedTitle),
                    seasonNumber: parsed.seasonNumber ?? 1,
                    episodeNumber: parsed.episodeNumber ?? 1,
                    episodeTitle: existing.episodeTitle || parsed.episodeTitle,
                    parsedTitle: parsed.parsedTitle,
                    parsedYear: parsed.parsedYear ?? existing.parsedYear,
                    title: parsed.parsedTitle,
                    originalTitle: parsed.parsedTitle,
                    catalogStatus: 'pending',
                    fileSizeBytes: sf.fileSizeBytes,
                    lastModified: sf.lastModified,
                    hasFileHandle: existing.hasFileHandle || Boolean(sf.fileHandle),
                  }
                : shouldReclassifyToMovie
                  ? {
                      ...existing,
                      driveId,
                      driveName,
                      relativePath: sf.relativePath,
                      fileName: sf.fileName,
                      mediaType: 'movie',
                      seriesKey: null,
                      seasonNumber: null,
                      episodeNumber: null,
                      episodeTitle: '',
                      parsedTitle: parsed.parsedTitle,
                      parsedYear: parsed.parsedYear ?? existing.parsedYear,
                      franchise: detectFranchise({
                        title: parsed.parsedTitle,
                        originalTitle: existing.originalTitle,
                        fileName: sf.fileName,
                        relativePath: sf.relativePath,
                        synopsis: existing.synopsis,
                        year: existing.year ?? parsed.parsedYear,
                        mediaType: 'movie',
                      }),
                      franchiseVersion: 5,
                      fileSizeBytes: sf.fileSizeBytes,
                      lastModified: sf.lastModified,
                      hasFileHandle: existing.hasFileHandle || Boolean(sf.fileHandle),
                    }
                  : {
                      ...existing,
                      driveId,
                      driveName,
                      relativePath: sf.relativePath,
                      fileName: sf.fileName,
                      franchise:
                        existing.franchiseVersion === 5
                          ? existing.franchise
                          : detectFranchise({
                              title: existing.title,
                              originalTitle: existing.originalTitle,
                              fileName: sf.fileName,
                              relativePath: sf.relativePath,
                              synopsis: existing.synopsis,
                              year: existing.year ?? parsed.parsedYear,
                              mediaType: existing.mediaType,
                            }),
                      franchiseVersion: 5,
                      fileSizeBytes: sf.fileSizeBytes,
                      lastModified: sf.lastModified,
                      hasFileHandle: existing.hasFileHandle || Boolean(sf.fileHandle),
                    };
              mergedEntries.push(refreshed);
              if (refreshed.catalogStatus === 'pending' || refreshed.catalogStatus === 'unmatched') {
                toCatalog.push(refreshed);
              }
            } else {
              newCount++;
              const seriesKey =
                parsed.mediaType === 'series' ? makeSeriesKey(parsed.parsedTitle) : null;
              const entry: MovieEntry = {
                id: canonicalId,
                driveId,
                driveName,
                relativePath: sf.relativePath,
                fileName: sf.fileName,
                fileSizeBytes: sf.fileSizeBytes,
                extension: parsed.extension,
                lastModified: sf.lastModified,
                mediaType: parsed.mediaType,
                franchise: detectFranchise({
                  title: parsed.parsedTitle,
                  fileName: sf.fileName,
                  relativePath: sf.relativePath,
                  year: parsed.parsedYear,
                  mediaType: parsed.mediaType,
                }),
                franchiseVersion: 5,
                seriesKey,
                seasonNumber: parsed.seasonNumber,
                episodeNumber: parsed.episodeNumber,
                episodeTitle: parsed.episodeTitle,
                parsedTitle: parsed.parsedTitle,
                parsedYear: parsed.parsedYear,
                resolution: parsed.resolution,
                codec: parsed.codec,
                sourceType: parsed.sourceType,
                audioInfo: parsed.audioInfo,
                title: parsed.parsedTitle,
                originalTitle: parsed.parsedTitle,
                year: parsed.parsedYear,
                synopsis: '',
                posterUrl: null,
                director: '',
                cast: [],
                genres: [],
                runtimeMinutes: null,
                catalogStatus: 'pending',
                catalogSource: '',
                ptBrVerified: true,
                ptBrTitleVersion: 5,
                watched: false,
                favorite: false,
                userRating: 0,
                notes: '',
                addedAt: now,
                hasFileHandle: Boolean(sf.fileHandle),
              };
              mergedEntries.push(entry);
              toCatalog.push(entry);
            }
          }

          // When rescanning a full folder/drive, prune stale records from that drive that no longer exist on disk
          const staleDriveEntries = isFullDriveScan
            ? itemsRef.current.filter((m) => m.driveId === driveId && !seenCanonicalIds.has(m.id))
            : [];
          const staleDriveIds = new Set(staleDriveEntries.map((m) => m.id));

          // Preserve user/catalog metadata if a file in the same drive was replaced with a new version
          if (staleDriveEntries.length > 0) {
            for (let i = 0; i < mergedEntries.length; i++) {
              const item = mergedEntries[i];
              if (item.catalogStatus !== 'pending' || item.posterUrl) continue;
              const replacedOld = staleDriveEntries.find(
                (old) =>
                  old.mediaType === item.mediaType &&
                  (item.mediaType === 'series'
                    ? old.seriesKey === item.seriesKey &&
                      old.seasonNumber === item.seasonNumber &&
                      old.episodeNumber === item.episodeNumber
                    : old.parsedTitle.toLowerCase() === item.parsedTitle.toLowerCase() &&
                      (old.parsedYear === item.parsedYear || !old.parsedYear || !item.parsedYear))
              );
              if (replacedOld) {
                mergedEntries[i] = {
                  ...item,
                  title: replacedOld.title || item.title,
                  originalTitle: replacedOld.originalTitle || item.originalTitle,
                  year: replacedOld.year ?? item.year,
                  synopsis: replacedOld.synopsis || item.synopsis,
                  posterUrl: replacedOld.posterUrl || item.posterUrl,
                  director: replacedOld.director || item.director,
                  cast: replacedOld.cast.length > 0 ? replacedOld.cast : item.cast,
                  genres: replacedOld.genres.length > 0 ? replacedOld.genres : item.genres,
                  runtimeMinutes: replacedOld.runtimeMinutes ?? item.runtimeMinutes,
                  franchise: replacedOld.franchise ?? item.franchise,
                  catalogStatus: replacedOld.catalogStatus,
                  catalogSource: replacedOld.catalogSource,
                  watched: replacedOld.watched,
                  favorite: replacedOld.favorite,
                  userRating: replacedOld.userRating,
                  notes: replacedOld.notes,
                  playbackPositionSeconds: replacedOld.playbackPositionSeconds,
                  playbackDurationSeconds: replacedOld.playbackDurationSeconds,
                  lastPlayedAt: replacedOld.lastPlayedAt,
                };
              }
            }
            const catalogSkipIds = new Set(
              mergedEntries
                .filter((m) => m.catalogStatus !== 'pending' && m.catalogStatus !== 'unmatched')
                .map((m) => m.id)
            );
            toCatalog = toCatalog.filter((m) => !catalogSkipIds.has(m.id));
          }

          const untouched = itemsRef.current.filter(
            (m) => !seenCanonicalIds.has(m.id) && !staleDriveIds.has(m.id)
          );
          const deduped = deduplicateMovies([...mergedEntries, ...untouched]);
          const dedupedUniqueIds = new Set(deduped.unique.map((m) => m.id));
          toCatalog = toCatalog.filter((m) => dedupedUniqueIds.has(m.id));
          const allRemovedIds = Array.from(
            new Set([...staleDriveIds, ...deduped.removedIds])
          );

          mergedCount = mergedEntries.length;

          const driveRecord: DriveSource = {
            id: driveId,
            name: driveName,
            kind,
            movieCount: mergedEntries.length,
            totalBytes,
            lastScannedAt: now,
          };

          await saveDrive(driveRecord);
          if (allRemovedIds.length > 0) {
            await deleteMoviesBatch(allRemovedIds);
          }
          await saveMoviesBatch(
            deduped.unique.filter(
              (m) => seenCanonicalIds.has(m.id) || deduped.updated.some((u) => u.id === m.id)
            )
          );

          setDrives((prev) => {
            const filtered = prev.filter((d) => d.id !== driveId);
            const next = [driveRecord, ...filtered];
            drivesRef.current = next;
            return next;
          });

          itemsRef.current = deduped.unique;
          setItems((prev) => {
            const incomingIds = new Set(mergedEntries.map((m) => m.id));
            const prevUntouched = prev.filter(
              (m) => !incomingIds.has(m.id) && !staleDriveIds.has(m.id)
            );
            const next = deduplicateMovies([...mergedEntries, ...prevUntouched]).unique;
            itemsRef.current = next;
            return next;
          });

          if (wasEmptyLibrary && !playerMovieRef.current) {
            const hasMovies = mergedEntries.some((m) => m.mediaType === 'movie');
            const hasSeries = mergedEntries.some((m) => m.mediaType === 'series');
            setSelectedDriveId(null);
            setSelectedGenre(null);
            if (!hasMovies && hasSeries) {
              setNavFilter('series');
            } else {
              setNavFilter('movies');
            }
          }

          if (playerMovieRef.current) {
            const activePlayer = playerMovieRef.current;
            const activeNorm = normalizeRelativePathForDrive(
              activePlayer.relativePath,
              activePlayer.driveName
            ).toLowerCase();
            const matchedFile =
              scannedFiles.find((sf) => sf.id === activePlayer.id) ??
              scannedFiles.find(
                (sf) =>
                  normalizeRelativePathForDrive(sf.relativePath, driveName).toLowerCase() === activeNorm
              ) ??
              scannedFiles.find(
                (sf) =>
                  sf.fileName.toLowerCase() === activePlayer.fileName.toLowerCase() &&
                  sf.fileSizeBytes === activePlayer.fileSizeBytes
              ) ??
              scannedFiles.find(
                (sf) => sf.fileName.toLowerCase() === activePlayer.fileName.toLowerCase()
              );
            const matchedLiveFile =
              matchedFile?.file ??
              (matchedFile?.fileHandle
                ? await matchedFile.fileHandle.getFile().catch(() => null)
                : null);

            if (matchedLiveFile) {
              setSessionFile(activePlayer.id, matchedLiveFile, {
                driveId,
                driveName,
                relativePath: matchedFile?.relativePath ?? activePlayer.relativePath,
              });
              setPlayerFile(matchedLiveFile);
            } else {
              const restored = await getPlayableFile(
                activePlayer.id,
                activePlayer.driveId,
                activePlayer.relativePath,
                activePlayer.driveName,
                activePlayer.fileName,
                activePlayer.fileSizeBytes
              );
              if (restored) setPlayerFile(restored);
            }
            const restoredSubs = await getPlayableSubtitles(
              activePlayer.id,
              activePlayer.driveId,
              activePlayer.relativePath
            );
            if (restoredSubs.length > 0) setPlayerSubtitles(restoredSubs);
          }
        });

      ingestQueueRef.current = runSerializedIngest;
      await runSerializedIngest;

      if (newCount > 0) {
        showNotice(
          'info',
          `${newCount} ${newCount === 1 ? 'novo item adicionado' : 'novos itens adicionados'} de "${driveName}".`
        );
      }

      if (toCatalog.length > 0) {
        await runCatalogQueue(toCatalog);
      } else if (newCount === 0) {
        showNotice(
          'info',
          `Nenhum item novo em "${driveName}" (${mergedCount} arquivos verificados).`
        );
      }
    },
    [runCatalogQueue, showNotice]
  );

  // Silently check connected directory handles (without prompting) for newly added files
  const syncConnectedHandlesSilently = useCallback(
    async (targetDrives?: DriveSource[]) => {
      if (syncingRef.current) return;
      const inIframe = typeof window !== 'undefined' && window.self !== window.top;
      if (inIframe) return;

      const list = (targetDrives ?? drivesRef.current).filter(
        (d) => d.kind === 'directory-handle'
      );
      if (list.length === 0) return;

      syncingRef.current = true;
      try {
        for (const drv of list) {
          try {
            const handle = await getDirectoryHandle(drv.id);
            if (!handle) continue;
            const permHandle = handle as unknown as {
              queryPermission?: (desc: { mode: 'read' }) => Promise<PermissionState>;
            };
            if (permHandle.queryPermission) {
              const perm = await permHandle.queryPermission({ mode: 'read' });
              if (perm !== 'granted') continue;
            }
            const scannedFiles = await scanDirectoryHandle(handle, drv.id, drv.name);
            const existingIds = new Set(itemsRef.current.map((m) => m.id));
            const existingNormPaths = new Set(
              itemsRef.current.map(
                (m) =>
                  `${m.driveId}::${normalizeRelativePathForDrive(
                    m.relativePath,
                    m.driveName
                  ).toLowerCase()}`
              )
            );
            const existingNameSizes = new Set(
              itemsRef.current
                .filter((m) => m.fileSizeBytes > 0)
                .map((m) => `${m.fileName.normalize('NFC').toLowerCase()}::${m.fileSizeBytes}`)
            );
            const hasNewFiles = scannedFiles.some((sf) => {
              if (existingIds.has(sf.id)) return false;
              const norm = normalizeRelativePathForDrive(sf.relativePath, drv.name).toLowerCase();
              if (existingNormPaths.has(`${drv.id}::${norm}`)) return false;
              if (
                sf.fileSizeBytes > 0 &&
                existingNameSizes.has(`${sf.fileName.normalize('NFC').toLowerCase()}::${sf.fileSizeBytes}`)
              ) {
                return false;
              }
              return true;
            });

            const scannedIds = new Set(scannedFiles.map((sf) => sf.id));
            const scannedNormPaths = new Set(
              scannedFiles.map(
                (sf) =>
                  `${drv.id}::${normalizeRelativePathForDrive(sf.relativePath, drv.name).toLowerCase()}`
              )
            );
            const scannedNameSizes = new Set(
              scannedFiles
                .filter((sf) => sf.fileSizeBytes > 0)
                .map((sf) => `${sf.fileName.normalize('NFC').toLowerCase()}::${sf.fileSizeBytes}`)
            );
            const hasRemovedFiles = itemsRef.current.some((m) => {
              if (m.driveId !== drv.id) return false;
              if (scannedIds.has(m.id)) return false;
              const norm = normalizeRelativePathForDrive(m.relativePath, m.driveName).toLowerCase();
              if (scannedNormPaths.has(`${drv.id}::${norm}`)) return false;
              if (
                m.fileSizeBytes > 0 &&
                scannedNameSizes.has(`${m.fileName.normalize('NFC').toLowerCase()}::${m.fileSizeBytes}`)
              ) {
                return false;
              }
              return true;
            });

            if (hasNewFiles || hasRemovedFiles) {
              await ingestScannedFiles(
                drv.id,
                drv.name,
                'directory-handle',
                scannedFiles,
                handle,
                true
              );
            }
          } catch {
            // Skip inaccessible handle silently
          }
        }
      } finally {
        syncingRef.current = false;
      }
    },
    [ingestScannedFiles]
  );

  useEffect(() => {
    syncHandlesFnRef.current = syncConnectedHandlesSilently;
  }, [syncConnectedHandlesSilently]);

  // Auto-sync connected directory handles when returning to the app window
  useEffect(() => {
    const triggerAutoSync = () => {
      if (document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now - lastAutoSyncRef.current < 12_000) return;
      lastAutoSyncRef.current = now;
      void syncConnectedHandlesSilently();
    };
    window.addEventListener('focus', triggerAutoSync);
    document.addEventListener('visibilitychange', triggerAutoSync);
    return () => {
      window.removeEventListener('focus', triggerAutoSync);
      document.removeEventListener('visibilitychange', triggerAutoSync);
    };
  }, [syncConnectedHandlesSilently]);

  // Trigger native File System Access API folder/drive picker
  const handleScanDirectoryHandle = async () => {
    const picker = (
      window as unknown as {
        showDirectoryPicker?: (opts?: { mode?: 'read' }) => Promise<FileSystemDirectoryHandle>;
      }
    ).showDirectoryPicker;

    const inIframe = typeof window !== 'undefined' && window.self !== window.top;
    if (!picker || inIframe) {
      fallbackFolderInputRef.current?.click();
      return;
    }

    try {
      const dirHandle = await picker({ mode: 'read' });
      const driveId = makeDriveId(dirHandle.name);
      setScanningLabel(`Lendo arquivos em "${dirHandle.name}"...`);
      const scannedFiles = await scanDirectoryHandle(
        dirHandle,
        driveId,
        dirHandle.name,
        (count, folder) => {
          setScanningLabel(`Escaneando ${folder} (${count} vídeos encontrados)...`);
        }
      );
      setScanningLabel(null);
      await ingestScannedFiles(
        driveId,
        dirHandle.name,
        'directory-handle',
        scannedFiles,
        dirHandle,
        true
      );
    } catch (err) {
      setScanningLabel(null);
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      fallbackFolderInputRef.current?.click();
    }
  };

  const handleRescanDrive = async (drive: DriveSource) => {
    const inIframe = typeof window !== 'undefined' && window.self !== window.top;
    if (drive.kind !== 'directory-handle' || inIframe) {
      await handleScanDirectoryHandle();
      return;
    }

    try {
      const handle = await getDirectoryHandle(drive.id);
      if (!handle) {
        await handleScanDirectoryHandle();
        return;
      }

      const permHandle = handle as unknown as {
        queryPermission?: (desc: { mode: 'read' }) => Promise<PermissionState>;
        requestPermission?: (desc: { mode: 'read' }) => Promise<PermissionState>;
      };

      if (permHandle.queryPermission && permHandle.requestPermission) {
        let perm = await permHandle.queryPermission({ mode: 'read' });
        if (perm !== 'granted') {
          perm = await permHandle.requestPermission({ mode: 'read' });
        }
        if (perm !== 'granted') {
          await handleScanDirectoryHandle();
          return;
        }
      }

      setScanningLabel(`Reescaneando "${drive.name}"...`);
      const scannedFiles = await scanDirectoryHandle(handle, drive.id, drive.name, (count) => {
        setScanningLabel(`Reescaneando "${drive.name}" (${count} vídeos)...`);
      });
      setScanningLabel(null);
      await ingestScannedFiles(drive.id, drive.name, 'directory-handle', scannedFiles, handle, true);
    } catch {
      setScanningLabel(null);
      await handleScanDirectoryHandle();
    }
  };

  const handleSyncAllDrives = async () => {
    const handleDrives = drivesRef.current.filter((d) => d.kind === 'directory-handle');
    const inIframe = typeof window !== 'undefined' && window.self !== window.top;
    if (!inIframe && handleDrives.length > 0) {
      for (const drv of handleDrives) {
        await handleRescanDrive(drv);
      }
      return;
    }
    await handleScanDirectoryHandle();
  };

  const handlePrimaryScanButton = () => {
    const realDrives = [...drivesRef.current]
      .filter((d) => d.kind !== 'sample-list')
      .sort((a, b) => b.lastScannedAt - a.lastScannedAt);
    const lastDrive = realDrives[0];
    if (!lastDrive) {
      setScanModalOpen(true);
      return;
    }
    if (lastDrive.kind === 'directory-handle') {
      void handleRescanDrive(lastDrive);
      return;
    }
    void handleScanDirectoryHandle();
  };

  const handleScanFolderInput = async (fileList: FileList) => {
    setScanningLabel('Lendo pasta selecionada...');
    const { driveId, driveName, files } = scanFileList(fileList);
    setScanningLabel(null);
    await ingestScannedFiles(driveId, driveName, 'folder-upload', files, undefined, true);
  };

  const handleScanFilesInput = async (fileList: FileList) => {
    setScanningLabel('Lendo arquivos selecionados...');
    const { driveId, driveName, files } = scanFileList(fileList);
    setScanningLabel(null);
    await ingestScannedFiles(driveId, driveName, 'folder-upload', files, undefined, false);
  };

  const handleDropDataTransfer = async (dataTransfer: DataTransfer) => {
    setScanningLabel('Analisando pastas e arquivos arrastados...');
    const { driveId, driveName, files } = await scanDataTransfer(dataTransfer);
    setScanningLabel(null);
    await ingestScannedFiles(driveId, driveName, 'folder-upload', files, undefined, false);
  };

  const handleRunSampleScan = async () => {
    const { driveId, driveName, files } = createSampleDriveScan();
    await ingestScannedFiles(driveId, driveName, 'sample-list', files, undefined, true);
  };

  const handleRemoveDrive = async (drive: DriveSource) => {
    await deleteDrive(drive.id);
    setDrives((prev) => prev.filter((d) => d.id !== drive.id));
    setItems((prev) => prev.filter((m) => m.driveId !== drive.id));
    if (selectedDriveId === drive.id) setSelectedDriveId(null);
    showNotice('info', `Disco "${drive.name}" removido da biblioteca.`);
  };

  const handleUpdateEntry = async (updated: MovieEntry) => {
    await saveMovie(updated);
    setItems((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
  };

  const handleChangeMovieCover = async (movie: MovieEntry, nextPosterUrl: string | null) => {
    const updated: MovieEntry = {
      ...movie,
      posterUrl: nextPosterUrl,
      catalogStatus: 'manual',
    };
    await handleUpdateEntry(updated);
    showNotice(
      'info',
      nextPosterUrl
        ? `Capa de "${movie.title}" atualizada sem alterar o título.`
        : `Capa de "${movie.title}" removida.`
    );
  };

  const handleDeleteEntry = async (movieId: string) => {
    await deleteMovie(movieId);
    setItems((prev) => prev.filter((m) => m.id !== movieId));
  };

  const handleApplyMovieCandidate = async (movie: MovieEntry, candidate: CatalogCandidate) => {
    const nextTitle = candidate.title || movie.title;
    const nextOriginalTitle = candidate.originalTitle || candidate.title || movie.originalTitle;
    const nextSynopsis = candidate.synopsis || movie.synopsis;
    const nextYear = candidate.year ?? movie.year;
    const updated: MovieEntry = {
      ...movie,
      title: nextTitle,
      originalTitle: nextOriginalTitle,
      year: nextYear,
      synopsis: nextSynopsis,
      posterUrl: candidate.posterUrl || movie.posterUrl,
      director: candidate.director || movie.director,
      cast: candidate.cast?.length ? candidate.cast : movie.cast,
      genres: candidate.genres?.length ? candidate.genres : movie.genres,
      runtimeMinutes: candidate.runtimeMinutes ?? movie.runtimeMinutes,
      franchise:
        candidate.franchise ??
        detectFranchise({
          title: nextTitle,
          originalTitle: nextOriginalTitle,
          fileName: movie.fileName,
          relativePath: movie.relativePath,
          synopsis: nextSynopsis,
          year: nextYear,
          mediaType: movie.mediaType,
        }),
      franchiseVersion: 5,
      catalogStatus: 'cataloged',
      catalogSource: candidate.source,
      ptBrVerified: true,
      ptBrTitleVersion: 5,
    };
    await handleUpdateEntry(updated);
  };

  const handleRenameSeries = async (seriesKey: string, newTitle: string) => {
    const newSeriesKey = makeSeriesKey(newTitle);
    const updatedMap = new Map<string, MovieEntry>();

    for (const m of itemsRef.current) {
      if (m.mediaType !== 'series' || m.seriesKey !== seriesKey) continue;
      updatedMap.set(m.id, {
        ...m,
        title: newTitle,
        seriesKey: newSeriesKey,
        catalogStatus: m.catalogStatus === 'pending' ? 'manual' : m.catalogStatus,
      });
    }

    if (updatedMap.size > 0) {
      setItems((prev) => prev.map((m) => updatedMap.get(m.id) ?? m));
      await saveMoviesBatch(Array.from(updatedMap.values()));
    }
    if (selectedSeriesKey === seriesKey) {
      setSelectedSeriesKey(newSeriesKey);
    }
  };

  const handleApplySeriesCandidate = async (seriesKey: string, candidate: CatalogCandidate) => {
    const nextSeriesKey = makeSeriesKey(candidate.title || seriesKey);
    const updatedMap = new Map<string, MovieEntry>();

    for (const m of itemsRef.current) {
      if (m.mediaType !== 'series' || m.seriesKey !== seriesKey) continue;
      const nextTitle = candidate.title || m.title;
      const nextOriginalTitle = candidate.originalTitle || candidate.title || m.originalTitle;
      const nextSynopsis = candidate.synopsis || m.synopsis;
      const nextYear = candidate.year ?? m.year;
      updatedMap.set(m.id, {
        ...m,
        title: nextTitle,
        originalTitle: nextOriginalTitle,
        seriesKey: candidate.title ? nextSeriesKey : m.seriesKey,
        year: nextYear,
        synopsis: nextSynopsis,
        posterUrl: candidate.posterUrl || m.posterUrl,
        director: candidate.director || m.director,
        cast: candidate.cast?.length ? candidate.cast : m.cast,
        genres: candidate.genres?.length ? candidate.genres : m.genres,
        runtimeMinutes: candidate.runtimeMinutes ?? m.runtimeMinutes,
        franchise:
          candidate.franchise ??
          detectFranchise({
            title: nextTitle,
            originalTitle: nextOriginalTitle,
            fileName: m.fileName,
            relativePath: m.relativePath,
            synopsis: nextSynopsis,
            year: nextYear,
            mediaType: 'series',
          }),
        franchiseVersion: 5,
        catalogStatus: 'cataloged',
        catalogSource: candidate.source,
      });
    }

    if (updatedMap.size > 0) {
      setItems((prev) => prev.map((m) => updatedMap.get(m.id) ?? m));
      await saveMoviesBatch(Array.from(updatedMap.values()));
    }
    if (selectedSeriesKey === seriesKey && candidate.title) {
      setSelectedSeriesKey(nextSeriesKey);
    }
  };

  const handleUpdateSeriesFields = async (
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
  ) => {
    const nextSeriesKey = fields.title ? makeSeriesKey(fields.title) : seriesKey;
    const updatedMap = new Map<string, MovieEntry>();

    for (const m of itemsRef.current) {
      if (m.mediaType !== 'series' || m.seriesKey !== seriesKey) continue;
      updatedMap.set(m.id, {
        ...m,
        ...fields,
        seriesKey: nextSeriesKey,
        catalogStatus:
          fields.title || fields.synopsis || fields.posterUrl ? 'manual' : m.catalogStatus,
      });
    }

    if (updatedMap.size > 0) {
      setItems((prev) => prev.map((m) => updatedMap.get(m.id) ?? m));
      await saveMoviesBatch(Array.from(updatedMap.values()));
    }
    if (selectedSeriesKey === seriesKey && nextSeriesKey !== seriesKey) {
      setSelectedSeriesKey(nextSeriesKey);
    }
  };

  const handleToggleSeriesWatched = async (seriesKey: string, nextWatched: boolean) => {
    const updatedList: MovieEntry[] = [];
    for (const m of itemsRef.current) {
      if (m.mediaType === 'series' && m.seriesKey === seriesKey && m.watched !== nextWatched) {
        updatedList.push({
          ...m,
          watched: nextWatched,
          playbackPositionSeconds: nextWatched ? 0 : m.playbackPositionSeconds,
        });
      }
    }
    if (updatedList.length === 0) return;
    const updatedMap = new Map(updatedList.map((u) => [u.id, u]));
    setItems((prev) => prev.map((m) => updatedMap.get(m.id) ?? m));
    await saveMoviesBatch(updatedList);
  };

  const handleConvertEpisodeToMovie = async (episode: MovieEntry) => {
    const updated: MovieEntry = {
      ...episode,
      mediaType: 'movie',
      seriesKey: null,
      seasonNumber: null,
      episodeNumber: null,
      episodeTitle: '',
      catalogStatus: 'manual',
    };
    await handleUpdateEntry(updated);
    showNotice('info', `"${updated.title}" movido para a seção de Filmes.`);
  };

  const handleProgressUpdate = useCallback(
    (
      movieId: string,
      positionSeconds: number,
      durationSeconds: number,
      markWatched?: boolean
    ) => {
      const now = Date.now();
      const cleared = positionSeconds <= 0 && !markWatched;
      if (cleared) {
        clearPlaybackProgressSnapshot(movieId);
      } else {
        savePlaybackProgressSnapshot(movieId, positionSeconds, durationSeconds, markWatched);
      }

      const existing = itemsRef.current.find((m) => m.id === movieId);
      if (!existing) return;

      const updated: MovieEntry = {
        ...existing,
        playbackPositionSeconds: cleared || markWatched ? 0 : positionSeconds,
        playbackDurationSeconds: durationSeconds > 0 ? durationSeconds : existing.playbackDurationSeconds,
        lastPlayedAt: cleared ? undefined : now,
        watched: markWatched ? true : existing.watched,
      };

      const nextList = itemsRef.current.map((m) => (m.id === movieId ? updated : m));
      itemsRef.current = nextList;
      setItems(nextList);
      void saveMovie(updated);
    },
    []
  );

  const handleDismissContinueWatching = useCallback((movieId: string) => {
    clearPlaybackProgressSnapshot(movieId);
    const existing = itemsRef.current.find((m) => m.id === movieId);
    if (!existing) return;
    const updated: MovieEntry = {
      ...existing,
      playbackPositionSeconds: 0,
      lastPlayedAt: undefined,
    };
    const nextList = itemsRef.current.map((m) => (m.id === movieId ? updated : m));
    itemsRef.current = nextList;
    setItems(nextList);
    void saveMovie(updated);
  }, []);

  const handlePlayMedia = async (entry: MovieEntry) => {
    primeAudioContext();
    const latestEntry = itemsRef.current.find((m) => m.id === entry.id) ?? entry;
    const [file, subs] = await Promise.all([
      getPlayableFile(
        latestEntry.id,
        latestEntry.driveId,
        latestEntry.relativePath,
        latestEntry.driveName,
        latestEntry.fileName,
        latestEntry.fileSizeBytes
      ),
      getPlayableSubtitles(latestEntry.id, latestEntry.driveId, latestEntry.relativePath),
    ]);
    setPlayerSubtitles(subs);
    setPlayerFile(file);
    setPlayerMovie(latestEntry);
  };

  const handleRecatalogPending = async () => {
    const pending = itemsRef.current.filter(
      (m) => isMissingCoverOrPending(m) || needsCatalogEnrichment(m)
    );
    if (pending.length === 0) {
      showNotice('info', 'Todos os filmes e séries já possuem capa e sinopse em português.');
      return;
    }
    await runCatalogQueue(pending);
  };

  const handleExportJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      drives,
      movies: items,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `acervo-cine-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportJson = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as { drives?: DriveSource[]; movies?: MovieEntry[] };
      if (!Array.isArray(parsed.movies)) {
        throw new Error('Arquivo de backup inválido.');
      }
      const normalized = parsed.movies.map((raw) => migrateEntry(raw).entry);
      if (Array.isArray(parsed.drives)) {
        for (const drv of parsed.drives) {
          await saveDrive(drv);
        }
        setDrives((prev) => {
          const ids = new Set(parsed.drives!.map((d) => d.id));
          return [...parsed.drives!, ...prev.filter((d) => !ids.has(d.id))];
        });
      }
      const deduped = deduplicateMovies([...normalized, ...itemsRef.current]);
      if (deduped.removedIds.length > 0) {
        await deleteMoviesBatch(deduped.removedIds);
      }
      const normIds = new Set(normalized.map((m) => m.id));
      const updatedIds = new Set(deduped.updated.map((m) => m.id));
      await saveMoviesBatch(deduped.unique.filter((m) => normIds.has(m.id) || updatedIds.has(m.id)));
      itemsRef.current = deduped.unique;
      setItems(deduped.unique);
      showNotice('info', `${normalized.length} arquivos importados com sucesso.`);
    } catch {
      showNotice('error', 'Não foi possível ler este arquivo de backup JSON.');
    }
  };

  const handleQuickRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickRenameTarget) return;
    const clean = quickRenameDraft.trim();
    if (!clean) return;

    if (quickRenameTarget.kind === 'series') {
      await handleRenameSeries(quickRenameTarget.idOrKey, clean);
    } else {
      const target = items.find((m) => m.id === quickRenameTarget.idOrKey);
      if (target) {
        await handleUpdateEntry({
          ...target,
          title: clean,
          catalogStatus: target.catalogStatus === 'pending' ? 'manual' : target.catalogStatus,
        });
      }
    }
    setQuickRenameTarget(null);
  };

  // Derived stats
  const allSeriesGroups = useMemo(() => buildSeriesGroups(items), [items]);

  const genreStats = useMemo(() => {
    const counts = new Map<string, number>();
    const countedSeriesGenres = new Set<string>();
    for (const m of items) {
      for (const g of m.genres) {
        const clean = g.trim();
        if (!clean) continue;
        if (m.mediaType === 'series') {
          const dedupKey = `${m.seriesKey || m.title}::${clean}`;
          if (countedSeriesGenres.has(dedupKey)) continue;
          countedSeriesGenres.add(dedupKey);
        }
        counts.set(clean, (counts.get(clean) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  }, [items]);

  const counts = useMemo(() => {
    let movieCount = 0;
    let dcCount = 0;
    let marvelCount = 0;
    let watched = 0;
    let unwatched = 0;
    let favorites = 0;
    let pending = 0;
    let totalBytes = 0;

    for (const m of items) {
      totalBytes += m.fileSizeBytes;
      if (m.mediaType === 'movie') {
        movieCount++;
        if (m.franchise === 'dc') dcCount++;
        if (m.franchise === 'marvel') marvelCount++;
        if (m.watched) watched++;
        else unwatched++;
        if (m.favorite) favorites++;
        if (isMissingCoverOrPending(m)) pending++;
      }
    }

    for (const sg of allSeriesGroups) {
      if (sg.franchise === 'dc') dcCount++;
      if (sg.franchise === 'marvel') marvelCount++;
      if (sg.episodes.length > 0 && sg.watchedCount >= sg.episodes.length) watched++;
      if (sg.watchedCount < sg.episodes.length) unwatched++;
      if (sg.favorite) favorites++;
      if (isMissingCoverOrPending(sg)) pending++;
    }

    return {
      movies: movieCount,
      dc: dcCount,
      marvel: marvelCount,
      series: allSeriesGroups.length,
      watched,
      unwatched,
      favorites,
      pending,
      totalBytes,
    };
  }, [items, allSeriesGroups]);

  // Filtered Movies (strictly mediaType === 'movie')
  const filteredMovies = useMemo(() => {
    if (navFilter === 'series') return [];
    const q = normalizeForSearch(searchTerm.trim());

    const list = items.filter((m) => {
      if (m.mediaType !== 'movie') return false;
      if (selectedDriveId && m.driveId !== selectedDriveId) return false;
      if (selectedGenre && !m.genres.includes(selectedGenre)) return false;
      if (navFilter === 'dc' && m.franchise !== 'dc') return false;
      if (navFilter === 'marvel' && m.franchise !== 'marvel') return false;
      if (navFilter === 'watched' && !m.watched) return false;
      if (navFilter === 'unwatched' && m.watched) return false;
      if (navFilter === 'favorites' && !m.favorite) return false;
      if (navFilter === 'pending' && !isMissingCoverOrPending(m)) {
        return false;
      }

      if (q) {
        const mcuAlias =
          m.franchise === 'marvel'
            ? getMcuOrderMetadata({
                title: m.title,
                originalTitle: m.originalTitle,
                fileName: m.fileName,
                year: m.year,
              }).ruleTitle ?? ''
            : m.franchise === 'dc'
              ? getDcuOrderMetadata({
                  title: m.title,
                  originalTitle: m.originalTitle,
                  fileName: m.fileName,
                  year: m.year,
                }).ruleTitle ?? ''
              : '';
        const haystack = normalizeForSearch(
          [
            m.title,
            m.originalTitle,
            m.parsedTitle,
            mcuAlias,
            m.director,
            m.fileName,
            m.relativePath,
            m.genres.join(' '),
            m.cast.join(' '),
          ].join(' ')
        );
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      switch (sortBy) {
        case 'title':
          return a.title.localeCompare(b.title, 'pt-BR');
        case 'year':
          return (b.year ?? 0) - (a.year ?? 0);
        case 'size':
          return b.fileSizeBytes - a.fileSizeBytes;
        case 'rating':
          return b.userRating - a.userRating;
        case 'added':
        default:
          return b.addedAt - a.addedAt;
      }
    });

    return list;
  }, [items, selectedDriveId, selectedGenre, navFilter, searchTerm, sortBy]);

  // Filtered Series Groups
  const filteredSeries = useMemo(() => {
    if (navFilter === 'movies' && !selectedDriveId && !selectedGenre) {
      return [];
    }
    const q = normalizeForSearch(searchTerm.trim());

    const matchedEpisodes = items.filter((m) => {
      if (m.mediaType !== 'series') return false;
      if (selectedDriveId && m.driveId !== selectedDriveId) return false;
      if (selectedGenre && !m.genres.includes(selectedGenre)) return false;
      return true;
    });

    const groups = buildSeriesGroups(matchedEpisodes).filter((sg) => {
      if (navFilter === 'dc' && sg.franchise !== 'dc') return false;
      if (navFilter === 'marvel' && sg.franchise !== 'marvel') return false;
      if (navFilter === 'watched' && (sg.episodes.length === 0 || sg.watchedCount < sg.episodes.length)) {
        return false;
      }
      if (navFilter === 'unwatched' && sg.watchedCount >= sg.episodes.length) return false;
      if (navFilter === 'favorites' && !sg.favorite) return false;
      if (navFilter === 'pending' && !isMissingCoverOrPending(sg)) {
        return false;
      }
      if (q) {
        const mcuAlias =
          sg.franchise === 'marvel'
            ? getMcuOrderMetadata({
                title: sg.title,
                originalTitle: sg.originalTitle,
                fileName: sg.episodes[0]?.fileName,
                year: sg.year,
              }).ruleTitle ?? ''
            : sg.franchise === 'dc'
              ? getDcuOrderMetadata({
                  title: sg.title,
                  originalTitle: sg.originalTitle,
                  fileName: sg.episodes[0]?.fileName,
                  year: sg.year,
                }).ruleTitle ?? ''
              : '';
        const haystack = normalizeForSearch(
          [
            sg.title,
            sg.originalTitle,
            mcuAlias,
            sg.director,
            sg.genres.join(' '),
            sg.cast.join(' '),
            sg.episodes.map((e) => `${e.episodeTitle} ${e.fileName}`).join(' '),
          ].join(' ')
        );
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    groups.sort((a, b) => {
      switch (sortBy) {
        case 'title':
          return a.title.localeCompare(b.title, 'pt-BR');
        case 'year':
          return (b.year ?? 0) - (a.year ?? 0);
        case 'size':
          return b.totalBytes - a.totalBytes;
        case 'added':
        default:
          return b.latestAddedAt - a.latestAddedAt;
      }
    });

    return groups;
  }, [items, selectedDriveId, selectedGenre, navFilter, searchTerm, sortBy]);

  const selectedMovie = useMemo(
    () => items.find((m) => m.id === selectedMovieId && m.mediaType === 'movie') ?? null,
    [items, selectedMovieId]
  );

  const selectedSeries = useMemo(
    () => allSeriesGroups.find((s) => s.seriesKey === selectedSeriesKey) ?? null,
    [allSeriesGroups, selectedSeriesKey]
  );

  const activeBreadcrumb = useMemo(() => {
    if (selectedDriveId) {
      const drv = drives.find((d) => d.id === selectedDriveId);
      return drv ? drv.name : 'Disco';
    }
    if (selectedGenre) return selectedGenre;
    switch (navFilter) {
      case 'dc':
        return 'DCU (DC)';
      case 'marvel':
        return 'MCU (Marvel)';
      case 'series':
        return 'Séries de TV';
      case 'watched':
        return 'Já Assistidos';
      case 'unwatched':
        return 'Não Assistidos';
      case 'favorites':
        return 'Favoritos';
      case 'pending':
        return 'Sem Capa / Pendentes';
      case 'movies':
      default:
        return 'Filmes';
    }
  }, [selectedDriveId, drives, selectedGenre, navFilter]);

  const continueWatchingItems = useMemo(() => {
    if (searchTerm.trim() || selectedGenre || selectedDriveId) return [];
    if (navFilter === 'watched' || navFilter === 'favorites' || navFilter === 'pending') return [];

    return items
      .filter((m) => {
        if ((m.playbackPositionSeconds ?? 0) < 2 || m.watched) return false;
        if (navFilter === 'dc' && m.franchise !== 'dc') return false;
        if (navFilter === 'marvel' && m.franchise !== 'marvel') return false;
        if (navFilter === 'series' && m.mediaType !== 'series') return false;
        return true;
      })
      .sort((a, b) => (b.lastPlayedAt ?? 0) - (a.lastPlayedAt ?? 0))
      .slice(0, 12);
  }, [items, searchTerm, selectedGenre, selectedDriveId, navFilter]);

  const activeUniverse: 'marvel' | 'dc' | null =
    navFilter === 'marvel' ? 'marvel' : navFilter === 'dc' ? 'dc' : null;
  const isMcuView = activeUniverse !== null && !selectedDriveId && !selectedGenre;
  const activeUniverseOrderMode =
    activeUniverse === 'dc' ? dcuOrderMode : mcuOrderMode;
  const isMcuOrderedView = isMcuView && activeUniverseOrderMode !== 'default';
  const activeUniverseLabel = activeUniverse === 'dc' ? 'DCU' : 'MCU';

  const orderedMcuItems = useMemo(() => {
    if (!isMcuView || !activeUniverse || activeUniverseOrderMode === 'default') return [];
    return buildOrderedUniverseList(
      activeUniverse,
      filteredMovies,
      filteredSeries,
      activeUniverseOrderMode,
      {
        includeMissingGaps: true,
        searchTerm,
      }
    );
  }, [isMcuView, activeUniverse, activeUniverseOrderMode, filteredMovies, filteredSeries, searchTerm]);

  const mcuStats = useMemo(() => {
    let owned = 0;
    let missing = 0;
    for (const item of orderedMcuItems) {
      if (item.kind === 'missing') missing++;
      else owned++;
    }
    return { owned, missing };
  }, [orderedMcuItems]);

  const nextMcuItemInfo = useMemo(() => {
    for (let i = 0; i < orderedMcuItems.length; i++) {
      const entry = orderedMcuItems[i];
      if (entry.kind === 'missing') continue;
      const displayNum = `#${String(i + 1).padStart(2, '0')}`;
      if (entry.kind === 'movie') {
        if (!entry.movie.watched) {
          return { displayNum, title: entry.movie.title, target: entry.movie };
        }
      } else if (entry.series.watchedCount < entry.series.episodes.length) {
        const sortedEps = [...entry.series.episodes].sort((a, b) => {
          const sa = a.seasonNumber ?? 1;
          const sb = b.seasonNumber ?? 1;
          if (sa !== sb) return sa - sb;
          return (a.episodeNumber ?? 9999) - (b.episodeNumber ?? 9999);
        });
        const nextEp =
          sortedEps.find((ep) => !ep.watched) ?? sortedEps[0];
        if (nextEp) {
          return {
            displayNum,
            title: `${entry.series.title} · ${formatEpisodeCode(
              nextEp.seasonNumber,
              nextEp.episodeNumber
            )}`,
            target: nextEp,
          };
        }
      }
    }
    return null;
  }, [orderedMcuItems]);

  const handleChangeMcuOrder = useCallback(
    (mode: McuOrderMode) => {
      if (activeUniverse === 'dc') {
        setDcuOrderMode(mode);
        try {
          localStorage.setItem('acervocine_dcu_order', mode);
        } catch {
          // Ignore storage failures
        }
      } else {
        setMcuOrderMode(mode);
        try {
          localStorage.setItem('acervocine_mcu_order', mode);
        } catch {
          // Ignore storage failures
        }
      }
    },
    [activeUniverse]
  );

  const totalVisibleCount = filteredMovies.length + filteredSeries.length;
  const hasSavedRealDrive = drives.some((d) => d.kind !== 'sample-list');

  useEffect(() => {
    if (playerMovie) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (quickRenameTarget) {
        e.preventDefault();
        e.stopPropagation();
        setQuickRenameTarget(null);
        return;
      }
      if (sidebarOpen && !scanModalOpen && !selectedMovie && !selectedSeries) {
        e.preventDefault();
        e.stopPropagation();
        setSidebarOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [playerMovie, quickRenameTarget, sidebarOpen, scanModalOpen, selectedMovie, selectedSeries]);

  return (
    <div
      className="min-h-screen flex bg-[#0B0D11] text-[#F1F3F6]"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setWindowDragging(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) {
          setWindowDragging(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        setWindowDragging(false);
        if (e.dataTransfer.files.length > 0 || e.dataTransfer.items.length > 0) {
          handleDropDataTransfer(e.dataTransfer);
        }
      }}
    >
      {/* Window-wide Drag Overlay */}
      {windowDragging && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 backdrop-blur-sm border-2 border-dashed border-amber-400 m-3 rounded-xl pointer-events-none">
          <div className="text-center space-y-2">
            <Upload className="h-10 w-10 text-amber-400 mx-auto" />
            <p className="font-display text-xl font-semibold text-white">
              Solte suas pastas, filmes ou séries aqui
            </p>
            <p className="text-sm text-slate-300">
              O Acervo Cine separa filmes e séries e busca capas e sinopses automaticamente
            </p>
          </div>
        </div>
      )}

      {/* Mobile Sidebar Backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/60 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Left Sidebar (264px) */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-40 h-screen w-[264px] shrink-0 bg-[#11141B] border-r border-white/[0.07] flex flex-col transition-transform duration-150 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        {/* Brand Zone */}
        <div className="h-16 px-5 flex items-center justify-between border-b border-white/[0.07] shrink-0">
          <button
            type="button"
            onClick={() => {
              setNavFilter('movies');
              setSelectedDriveId(null);
              setSelectedGenre(null);
            }}
            className="font-display text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            Acervo Cine
          </button>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden p-1.5 rounded-md text-slate-400 hover:text-white"
            aria-label="Fechar menu"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Sidebar Scrollable Sections */}
        <div className="flex-1 overflow-y-auto px-3 py-5 space-y-6">
          {/* Separated Movies, DC Comics, Marvel & Series */}
          <div className="space-y-1">
            <div className="px-3 mb-2 text-xs font-medium text-slate-500">Catálogo</div>
            {(
              [
                { id: 'movies', label: 'Filmes', count: counts.movies, Icon: Film },
                { id: 'dc', label: 'DCU (DC)', count: counts.dc, Icon: Shield },
                { id: 'marvel', label: 'MCU (Marvel)', count: counts.marvel, Icon: Zap },
                { id: 'series', label: 'Séries de TV', count: counts.series, Icon: Tv },
              ] as const
            ).map(({ id, label, count, Icon }) => {
              const active =
                navFilter === id && selectedDriveId === null && selectedGenre === null;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setNavFilter(id);
                    setSelectedDriveId(null);
                    setSelectedGenre(null);
                    setSidebarOpen(false);
                  }}
                  className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-sm transition-colors ${
                    active
                      ? 'bg-white/[0.08] text-white font-medium'
                      : 'text-slate-400 hover:text-slate-100 hover:bg-white/[0.04]'
                  }`}
                >
                  <span className="flex items-center gap-2.5 truncate">
                    <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-amber-400' : 'text-slate-500'}`} />
                    <span className="truncate">{label}</span>
                  </span>
                  <span className="font-mono text-xs tabular-nums text-slate-500">{count}</span>
                </button>
              );
            })}
          </div>

          {/* Quick Filters */}
          <div className="space-y-1">
            <div className="px-3 mb-2 text-xs font-medium text-slate-500">Filtros</div>
            {(
              [
                { id: 'watched', label: 'Já Assistidos', count: counts.watched },
                { id: 'unwatched', label: 'Não Assistidos', count: counts.unwatched },
                { id: 'favorites', label: 'Favoritos', count: counts.favorites },
                { id: 'pending', label: 'Sem Capa / Pendentes', count: counts.pending },
              ] as const
            ).map((item) => {
              const active =
                navFilter === item.id && selectedDriveId === null && selectedGenre === null;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setNavFilter(item.id);
                    setSelectedDriveId(null);
                    setSelectedGenre(null);
                    setSidebarOpen(false);
                  }}
                  className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-sm transition-colors ${
                    active
                      ? 'bg-white/[0.08] text-white font-medium'
                      : 'text-slate-400 hover:text-slate-100 hover:bg-white/[0.04]'
                  }`}
                >
                  <span className="truncate">{item.label}</span>
                  <span className="font-mono text-xs tabular-nums text-slate-500">
                    {item.count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Connected Hard Drives */}
          <div className="space-y-1.5">
            <div className="px-3 flex items-center justify-between">
              <span className="text-xs font-medium text-slate-500">Meus HDs e Pastas</span>
              <button
                type="button"
                onClick={() => setScanModalOpen(true)}
                className="text-xs text-amber-400 hover:text-amber-300 font-medium"
              >
                + Adicionar
              </button>
            </div>

            {drives.length === 0 ? (
              <p className="px-3 py-2 text-xs text-slate-500 leading-relaxed">
                Nenhum disco escaneado ainda.
              </p>
            ) : (
              <div className="space-y-1">
                {drives.map((drv) => {
                  const active = selectedDriveId === drv.id;
                  const drvItems = items.filter((m) => m.driveId === drv.id);
                  const drvBytes = drvItems.reduce((acc, m) => acc + m.fileSizeBytes, 0);
                  return (
                    <div
                      key={drv.id}
                      className={`group rounded-lg px-3 py-2 transition-colors ${
                        active
                          ? 'bg-white/[0.08] text-white'
                          : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-100'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedDriveId(drv.id);
                            setSelectedGenre(null);
                            setSidebarOpen(false);
                          }}
                          className="flex items-center gap-2 min-w-0 flex-1 text-left"
                        >
                          <HardDrive className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                          <span className="text-sm truncate">{drv.name}</span>
                        </button>
                        <div className="flex items-center gap-1 shrink-0">
                          {drv.kind !== 'sample-list' && (
                            <button
                              type="button"
                              onClick={() => handleRescanDrive(drv)}
                              title="Atualizar / buscar novos arquivos nesta pasta"
                              className="p-1 rounded text-slate-400 hover:text-amber-400 transition-colors"
                            >
                              <RefreshCw className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleRemoveDrive(drv)}
                            title="Remover HD da biblioteca"
                            className="p-1 rounded text-slate-500 opacity-70 group-hover:opacity-100 hover:text-red-400 transition-all"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                      <div className="pl-5.5 mt-0.5 text-[11px] font-mono text-slate-500 tabular-nums">
                        {drvItems.length} arquivos · {formatBytes(drvBytes)}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Genres */}
          {genreStats.length > 0 && (
            <div className="space-y-1">
              <div className="px-3 mb-2 text-xs font-medium text-slate-500">Gêneros</div>
              {genreStats.slice(0, 12).map(([genre, count]) => {
                const active = selectedGenre === genre;
                return (
                  <button
                    key={genre}
                    type="button"
                    onClick={() => {
                      setSelectedGenre(active ? null : genre);
                      setSelectedDriveId(null);
                      setSidebarOpen(false);
                    }}
                    className={`w-full flex items-center justify-between px-3 py-1.5 rounded-lg text-sm transition-colors ${
                      active
                        ? 'bg-white/[0.08] text-white font-medium'
                        : 'text-slate-400 hover:text-slate-100 hover:bg-white/[0.04]'
                    }`}
                  >
                    <span className="truncate">{genre}</span>
                    <span className="font-mono text-xs tabular-nums text-slate-500">{count}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Sidebar Footer: Backup Export / Import */}
        <div className="p-3 border-t border-white/[0.07] space-y-2 shrink-0">
          {counts.totalBytes > 0 && (
            <div className="px-2 pb-1 text-[11px] font-mono text-slate-500 tabular-nums flex items-center justify-between">
              <span>Acervo total</span>
              <span>{formatBytes(counts.totalBytes)}</span>
            </div>
          )}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={handleExportJson}
              disabled={items.length === 0}
              className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg bg-[#181C25] hover:bg-[#202632] disabled:opacity-40 text-xs font-medium text-slate-300 transition-colors whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              Exportar
            </button>
            <button
              type="button"
              onClick={() => backupInputRef.current?.click()}
              className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg bg-[#181C25] hover:bg-[#202632] text-xs font-medium text-slate-300 transition-colors whitespace-nowrap"
            >
              <Upload className="h-3.5 w-3.5" />
              Importar
            </button>
          </div>
          <input
            ref={backupInputRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) {
                handleImportJson(file);
                e.target.value = '';
              }
            }}
          />
          <input
            ref={fallbackFolderInputRef}
            type="file"
            className="hidden"
            webkitdirectory=""
            multiple
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                handleScanFolderInput(e.target.files);
                e.target.value = '';
              }
            }}
          />
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract */}
        <header className="sticky top-0 z-20 h-16 px-4 sm:px-6 bg-[#0B0D11]/90 backdrop-blur-md border-b border-white/[0.07] flex items-center justify-between gap-4 sm:gap-8">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 -ml-2 rounded-lg text-slate-400 hover:text-white"
              aria-label="Abrir menu lateral"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-500 hidden sm:inline">Acervo</span>
              <span className="text-slate-600 hidden sm:inline">/</span>
              <h1 className="font-display font-semibold text-white truncate">
                {activeBreadcrumb}
              </h1>
              <span className="font-mono text-xs tabular-nums text-slate-500 shrink-0">
                ({totalVisibleCount})
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 flex-1 max-w-xl justify-end">
            <div className="relative flex-1 max-w-xs hidden md:block">
              <Search className="h-4 w-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Buscar filme, série, episódio ou diretor..."
                className="w-full rounded-lg bg-[#14171F] border border-white/[0.08] pl-9 pr-3 py-1.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
              />
            </div>

            <div className="hidden sm:flex items-center gap-1 p-1 rounded-lg bg-[#14171F] border border-white/[0.07]">
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                aria-label="Visualização em grade"
                className={`p-1.5 rounded-md transition-colors ${
                  viewMode === 'grid' ? 'bg-[#232836] text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                <LayoutGrid className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('table')}
                aria-label="Visualização em tabela"
                className={`p-1.5 rounded-md transition-colors ${
                  viewMode === 'table' ? 'bg-[#232836] text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                <List className="h-4 w-4" />
              </button>
            </div>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortOption)}
              aria-label="Ordenar catálogo"
              className="hidden sm:block rounded-lg bg-[#14171F] border border-white/[0.08] px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-amber-400"
            >
              <option value="added">Recentes</option>
              <option value="title">Título (A–Z)</option>
              <option value="year">Ano</option>
              <option value="size">Maior Arquivo</option>
              <option value="rating">Sua Avaliação</option>
            </select>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {drives.some((d) => d.kind !== 'sample-list') && (
              <button
                type="button"
                onClick={handleSyncAllDrives}
                disabled={Boolean(scanningLabel)}
                title="Verificar novos filmes ou séries adicionados às pastas"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#14171F] hover:bg-[#1D222E] border border-white/[0.08] text-slate-200 font-medium text-xs sm:text-sm transition-colors whitespace-nowrap disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 text-amber-400 ${scanningLabel ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">Atualizar Pastas</span>
              </button>
            )}
            <button
              type="button"
              onClick={handlePrimaryScanButton}
              disabled={Boolean(scanningLabel)}
              title={
                hasSavedRealDrive
                  ? 'Reescanear o último local salvo'
                  : 'Escolher pasta ou HD para escanear'
              }
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs sm:text-sm transition-colors whitespace-nowrap disabled:opacity-60"
            >
              <FolderPlus className="h-4 w-4" />
              Escanear HD
            </button>
          </div>
        </header>

        {/* Mobile Search Bar */}
        <div className="md:hidden px-4 py-2.5 border-b border-white/[0.06] bg-[#0E1117]">
          <div className="relative">
            <Search className="h-4 w-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Buscar filme, série, episódio..."
              className="w-full rounded-lg bg-[#14171F] border border-white/[0.08] pl-9 pr-3 py-2 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
            />
          </div>
        </div>

        {/* Active Scanning / Internet Cataloging Banner */}
        {(scanningLabel || catalogProgress) && (
          <div className="px-6 py-3 bg-[#151A24] border-b border-amber-500/30 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <RefreshCw className="h-4 w-4 text-amber-400 animate-spin shrink-0" />
              <div className="text-sm text-slate-200 truncate">
                {scanningLabel ? (
                  scanningLabel
                ) : catalogProgress ? (
                  <span>
                    Catalogando na internet:{' '}
                    <strong className="font-medium text-white">
                      {catalogProgress.currentTitle}
                    </strong>
                  </span>
                ) : null}
              </div>
            </div>

            {catalogProgress && (
              <div className="flex items-center gap-4 shrink-0">
                <div className="flex items-center gap-2.5">
                  <div className="w-32 h-1.5 rounded-full bg-white/[0.1] overflow-hidden">
                    <div
                      className="h-full bg-amber-400 transition-all duration-200"
                      style={{
                        width: `${Math.round((catalogProgress.done / catalogProgress.total) * 100)}%`,
                      }}
                    />
                  </div>
                  <span className="font-mono text-xs tabular-nums text-slate-300">
                    {catalogProgress.done}/{catalogProgress.total}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    cancelCatalogRef.current = true;
                  }}
                  className="text-xs text-slate-400 hover:text-white"
                >
                  Pausar
                </button>
              </div>
            )}
          </div>
        )}

        {/* Notice Banner */}
        {notice && (
          <div
            className={`px-6 py-2.5 border-b flex items-center justify-between gap-4 text-xs sm:text-sm ${
              notice.type === 'error'
                ? 'bg-red-500/10 border-red-500/20 text-red-200'
                : 'bg-[#151A24] border-white/[0.08] text-slate-200'
            }`}
          >
            <span>{notice.message}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="text-slate-400 hover:text-white"
              aria-label="Fechar aviso"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Pending Recatalog Strip */}
        {counts.pending > 0 && !catalogProgress && items.length > 0 && (
          <div className="px-6 py-2.5 bg-[#12161F] border-b border-white/[0.06] flex items-center justify-between gap-4">
            <span className="text-xs text-slate-400 tabular-nums">
              {counts.pending}{' '}
              {counts.pending === 1
                ? 'título ainda sem capa'
                : 'títulos ainda sem capa'}
            </span>
            <button
              type="button"
              onClick={handleRecatalogPending}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-400 hover:text-amber-300 whitespace-nowrap"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Buscar Pendentes na Internet
            </button>
          </div>
        )}

        {/* Main Viewport */}
        <main className="flex-1 p-5 sm:p-6 space-y-10">
          {loadingDb ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 gap-5">
              {Array.from({ length: 12 }).map((_, i) => (
                <div key={i} className="space-y-2.5">
                  <div className="aspect-[2/3] rounded-lg bg-[#14171F] border border-white/[0.06]" />
                  <div className="h-4 w-3/4 rounded bg-[#14171F]" />
                  <div className="h-3 w-1/2 rounded bg-[#14171F]" />
                </div>
              ))}
            </div>
          ) : items.length === 0 ? (
            /* Empty Onboarding Split Layout */
            <div className="max-w-6xl mx-auto mt-4 lg:mt-8 rounded-2xl bg-[#11141B] border border-white/[0.08] overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-stretch">
              <div className="lg:col-span-7 p-8 sm:p-12 flex flex-col justify-center space-y-6">
                <div className="space-y-3">
                  <p className="text-xs font-medium text-amber-400">
                    Organizador Local para PC
                  </p>
                  <h2 className="font-display text-3xl sm:text-4xl font-bold text-white tracking-tight leading-[1.15] text-balance">
                    Seus filmes e séries em cada HD, catalogados automaticamente.
                  </h2>
                  <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-[58ch]">
                    Conecte suas pastas ou discos externos. O Acervo Cine separa filmes de séries
                    por temporada e episódio, limpa nomes de release e busca capas e sinopses em
                    português na internet.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => setScanModalOpen(true)}
                    className="inline-flex items-center gap-2 px-5 py-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm transition-colors"
                  >
                    <HardDrive className="h-4 w-4" />
                    Selecionar Pasta ou HD
                  </button>
                  <button
                    type="button"
                    onClick={handleRunSampleScan}
                    className="inline-flex items-center gap-2 px-5 py-3 rounded-lg bg-[#1A1F2A] hover:bg-[#232A38] border border-white/[0.08] text-slate-100 font-medium text-sm transition-colors"
                  >
                    <Sparkles className="h-4 w-4 text-amber-400" />
                    Testar com Lista de Exemplo
                  </button>
                </div>

                <div className="pt-4 border-t border-white/[0.07] grid grid-cols-3 gap-4 text-xs text-slate-400">
                  <div>
                    <div className="font-medium text-slate-200">Filmes e Séries</div>
                    <div className="mt-0.5">Séries agrupadas por temporada e episódio</div>
                  </div>
                  <div>
                    <div className="font-medium text-slate-200">Capas & Sinopses</div>
                    <div className="mt-0.5">Identificação automática em PT-BR</div>
                  </div>
                  <div>
                    <div className="font-medium text-slate-200">Edição Rápida</div>
                    <div className="mt-0.5">Renomeie títulos e episódios no app</div>
                  </div>
                </div>
              </div>

              <div className="lg:col-span-5 relative min-h-[260px] lg:min-h-full bg-[#0B0D11]">
                <img
                  src="/src/assets/images/cinema_archive_hero_1796697949856.jpg"
                  alt="Sala de cinema particular com arquivos de filmes organizados"
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[#11141B] via-transparent to-transparent lg:bg-gradient-to-r lg:from-[#11141B]/70 lg:via-transparent lg:to-transparent" />
              </div>
            </div>
          ) : (isMcuOrderedView ? orderedMcuItems.length === 0 : totalVisibleCount === 0) ? (
            <div className="py-20 text-center space-y-3">
              {navFilter === 'series' ? (
                <Tv className="h-10 w-10 text-slate-600 mx-auto" />
              ) : navFilter === 'dc' ? (
                <Shield className="h-10 w-10 text-slate-600 mx-auto" />
              ) : navFilter === 'marvel' ? (
                <Zap className="h-10 w-10 text-slate-600 mx-auto" />
              ) : navFilter === 'watched' ? (
                <Eye className="h-10 w-10 text-slate-600 mx-auto" />
              ) : (
                <Film className="h-10 w-10 text-slate-600 mx-auto" />
              )}
              <h2 className="font-display text-lg font-semibold text-white">
                {navFilter === 'series' && counts.series === 0
                  ? 'Nenhuma série detectada nos seus HDs'
                  : navFilter === 'dc' && counts.dc === 0
                    ? 'Nenhum título do DCU encontrado'
                    : navFilter === 'marvel' && counts.marvel === 0
                      ? 'Nenhum título do MCU encontrado'
                      : navFilter === 'watched' && counts.watched === 0
                        ? 'Nenhum filme ou série marcado como assistido'
                        : 'Nenhum resultado encontrado neste filtro'}
              </h2>
              <p className="text-sm text-slate-400 max-w-md mx-auto">
                {navFilter === 'series' && counts.series === 0
                  ? 'Arquivos com padrões como S01E01, 1x02 ou dentro de pastas "Temporada" são classificados automaticamente aqui. Você também pode mover qualquer vídeo em Filmes para Séries.'
                  : navFilter === 'dc' || navFilter === 'marvel'
                    ? 'Filmes, séries e especiais oficiais do universo compartilhado (DCU ou MCU) aparecem automaticamente aqui. Você também pode definir a divisão manualmente nos detalhes de qualquer título.'
                    : navFilter === 'watched' && counts.watched === 0
                      ? 'Quando você terminar de assistir a um vídeo ou clicar no botão de visto nos filmes e séries, eles aparecerão organizados aqui.'
                      : 'Tente limpar a busca ou selecionar outra categoria no menu lateral.'}
              </p>
              <button
                type="button"
                onClick={() => {
                  setSearchTerm('');
                  setNavFilter('movies');
                  setSelectedDriveId(null);
                  setSelectedGenre(null);
                }}
                className="inline-flex items-center px-4 py-2 rounded-lg bg-[#191E29] hover:bg-[#232938] text-xs font-medium text-white transition-colors"
              >
                Ver Todos os Filmes
              </button>
            </div>
          ) : (
            <>
              {/* UNIVERSE (MCU / DCU) ORDER MODE BAR */}
              {isMcuView && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#11141B] border border-white/[0.08] px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-medium text-slate-400 mr-1">
                      Ordem para assistir no {activeUniverseLabel}:
                    </span>
                    <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#0B0D11] border border-white/[0.06]">
                      <button
                        type="button"
                        onClick={() => handleChangeMcuOrder('default')}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                          activeUniverseOrderMode === 'default'
                            ? 'bg-[#232836] text-white'
                            : 'text-slate-400 hover:text-white hover:bg-white/[0.05]'
                        }`}
                      >
                        <LayoutGrid className="h-3.5 w-3.5" />
                        Separado (Padrão)
                      </button>
                      <button
                        type="button"
                        onClick={() => handleChangeMcuOrder('release')}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                          activeUniverseOrderMode === 'release'
                            ? 'bg-amber-500 text-slate-950 font-semibold'
                            : 'text-slate-300 hover:text-white hover:bg-white/[0.05]'
                        }`}
                      >
                        <Calendar className="h-3.5 w-3.5" />
                        Ordem de Lançamento
                      </button>
                      <button
                        type="button"
                        onClick={() => handleChangeMcuOrder('chronological')}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                          activeUniverseOrderMode === 'chronological'
                            ? 'bg-amber-500 text-slate-950 font-semibold'
                            : 'text-slate-300 hover:text-white hover:bg-white/[0.05]'
                        }`}
                      >
                        <Clock className="h-3.5 w-3.5" />
                        Ordem Cronológica
                      </button>
                    </div>
                  </div>

                  {isMcuOrderedView && nextMcuItemInfo && (
                    <button
                      type="button"
                      onClick={() => handlePlayMedia(nextMcuItemInfo.target)}
                      className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/35 text-xs font-medium text-amber-200 transition-colors max-w-full"
                    >
                      <Play className="h-3.5 w-3.5 text-amber-400 fill-current shrink-0" />
                      <span className="truncate">
                        Próximo ({nextMcuItemInfo.displayNum}):{' '}
                        <strong className="font-semibold text-white">{nextMcuItemInfo.title}</strong>
                      </span>
                    </button>
                  )}
                </div>
              )}

              {/* CONTINUE WATCHING SECTION */}
              {continueWatchingItems.length > 0 && (
                <section className="space-y-4">
                  <div className="flex items-center justify-between border-b border-white/[0.07] pb-2.5">
                    <h2 className="font-display text-base font-semibold text-white">
                      Continuar assistindo
                    </h2>
                    <span className="font-mono text-xs tabular-nums text-slate-500">
                      {continueWatchingItems.length}{' '}
                      {continueWatchingItems.length === 1 ? 'título' : 'títulos'}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 gap-5">
                    {continueWatchingItems.map((entry) => {
                      const pct = getPlaybackProgressPct(
                        entry.playbackPositionSeconds,
                        entry.playbackDurationSeconds
                      );
                      const isSeriesEp = entry.mediaType === 'series';
                      const epLabel = isSeriesEp
                        ? formatEpisodeCode(entry.seasonNumber, entry.episodeNumber)
                        : null;

                      return (
                        <article key={`cw-${entry.id}`} className="group flex flex-col">
                          <div className="relative">
                            <button
                              type="button"
                              onClick={() => handlePlayMedia(entry)}
                              className="w-full block text-left rounded-lg overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                            >
                              <PosterArtwork
                                posterUrl={entry.posterUrl}
                                title={entry.title}
                                year={entry.year}
                                extension={epLabel || entry.extension}
                                status={entry.catalogStatus}
                                className="aspect-[2/3] w-full rounded-lg"
                              />
                              {pct > 0 && (
                                <div className="absolute inset-x-0 bottom-0 h-1.5 bg-black/75 rounded-b-lg overflow-hidden">
                                  <div className="h-full bg-amber-400" style={{ width: `${pct}%` }} />
                                </div>
                              )}
                            </button>

                            <div className="pointer-events-none absolute inset-0 rounded-lg bg-gradient-to-t from-black/85 via-black/20 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-150 flex flex-col justify-between p-2.5">
                              <div className="flex items-center justify-end pointer-events-auto">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleDismissContinueWatching(entry.id);
                                  }}
                                  title="Remover de Continuar assistindo"
                                  className="p-1.5 rounded-md bg-black/65 text-slate-300 hover:text-white hover:bg-black/85 backdrop-blur-sm transition-colors"
                                >
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              </div>
                              <div className="pointer-events-auto">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handlePlayMedia(entry);
                                  }}
                                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition-colors"
                                >
                                  <Play className="h-3 w-3 fill-current" />
                                  Continuar ({formatPlaybackTime(entry.playbackPositionSeconds ?? 0)})
                                </button>
                              </div>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              if (isSeriesEp && entry.seriesKey) {
                                setSelectedSeriesKey(entry.seriesKey);
                              } else {
                                openMovieDetails(entry.id);
                              }
                            }}
                            className="mt-2.5 w-full text-left focus-visible:outline-none"
                          >
                            <h3 className="font-display text-sm font-medium leading-snug break-words text-slate-100 group-hover:text-amber-300 transition-colors">
                              {entry.title}
                            </h3>
                            <div className="mt-0.5 text-xs text-amber-400/90 tabular-nums truncate">
                              {epLabel ? `${epLabel} · ` : ''}
                              Parou em {formatPlaybackTime(entry.playbackPositionSeconds ?? 0)}
                              {entry.playbackDurationSeconds
                                ? ` / ${formatPlaybackTime(entry.playbackDurationSeconds)}`
                                : ''}
                            </div>
                          </button>
                        </article>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* UNIFIED UNIVERSE (MCU / DCU) ORDERED VIEW (CHRONOLOGICAL OR RELEASE) */}
              {isMcuOrderedView ? (
                <section className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] pb-2.5">
                    <h2 className="font-display text-base font-semibold text-white">
                      {activeUniverseOrderMode === 'chronological'
                        ? `${activeUniverseLabel} em Ordem Cronológica`
                        : `${activeUniverseLabel} em Ordem de Lançamento`}
                    </h2>
                    <span className="font-mono text-xs tabular-nums text-slate-400">
                      {mcuStats.owned} no acervo · {mcuStats.missing} faltando
                    </span>
                  </div>

                  {viewMode === 'grid' ? (
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 gap-x-5 gap-y-6 pl-2">
                      {orderedMcuItems.map((entry, idx) => {
                        const seqLabel = `#${String(idx + 1).padStart(2, '0')}`;
                        const releaseBadge = entry.order.releaseNumber
                          ? `Lanç. #${String(entry.order.releaseNumber).padStart(2, '0')}`
                          : null;

                        if (entry.kind === 'missing') {
                          const { rule, order } = entry;
                          const isSeriesRule = rule.mediaType === 'series';
                          return (
                            <article
                              key={`mcu-missing-${rule.id}`}
                              className="group flex flex-col opacity-80"
                            >
                              <div className="relative isolate">
                                <div className="pointer-events-none absolute top-3 -left-[7px] z-30 flex flex-col items-start">
                                  <span
                                    className={`inline-flex items-center gap-1 pl-2.5 pr-2 py-0.5 rounded-tl-[3px] rounded-r-md text-[10px] font-bold tracking-wider uppercase border-t border-r shadow-[0_3px_8px_rgba(0,0,0,0.45)] ${
                                      isSeriesRule
                                        ? 'bg-sky-950/95 text-sky-200 border-sky-400/40'
                                        : 'bg-amber-950/95 text-amber-200 border-amber-400/40'
                                    }`}
                                  >
                                    {isSeriesRule ? (
                                      <Tv className="h-2.5 w-2.5 shrink-0" />
                                    ) : (
                                      <Film className="h-2.5 w-2.5 shrink-0" />
                                    )}
                                    {isSeriesRule ? 'Série' : 'Filme'}
                                  </span>
                                  <span
                                    className={`block w-0 h-0 border-t-[6px] border-l-[7px] border-l-transparent ${
                                      isSeriesRule ? 'border-t-sky-950' : 'border-t-amber-950'
                                    }`}
                                  />
                                </div>
                                <div className="relative z-10 aspect-[2/3] w-full rounded-lg border border-dashed border-white/[0.16] bg-[#11141B] shadow-[0_6px_18px_rgba(0,0,0,0.6)] flex flex-col items-center justify-center p-4 text-center select-none">
                                  {isSeriesRule ? (
                                    <Tv className="h-8 w-8 text-slate-600 mb-2.5" />
                                  ) : (
                                    <Film className="h-8 w-8 text-slate-600 mb-2.5" />
                                  )}
                                  <span className="text-[11px] font-medium text-slate-400 leading-snug">
                                    Não encontrado no HD
                                  </span>
                                  <span className="mt-1 font-mono text-[11px] text-slate-500">
                                    {rule.year}
                                  </span>
                                </div>
                              </div>

                              <div className="mt-2.5 w-full text-left">
                                <h3 className="font-display text-sm font-medium leading-snug break-words text-slate-400">
                                  <span className="font-mono text-amber-400/70 mr-1.5">
                                    {seqLabel}
                                  </span>
                                  {rule.title}
                                </h3>
                                <div className="mt-0.5 text-xs text-slate-500 tabular-nums truncate">
                                  {activeUniverseOrderMode === 'chronological'
                                    ? [order.timelinePeriod, releaseBadge, 'Faltando']
                                        .filter(Boolean)
                                        .join(' · ')
                                    : `${rule.year} · ${order.phaseLabel} · Faltando`}
                                </div>
                              </div>
                            </article>
                          );
                        }

                        if (entry.kind === 'series') {
                          const { series, order } = entry;
                          const allWatched =
                            series.episodes.length > 0 &&
                            series.watchedCount >= series.episodes.length;
                          const inProgressEp = series.episodes
                            .filter((ep) => (ep.playbackPositionSeconds ?? 0) >= 2 && !ep.watched)
                            .sort((a, b) => (b.lastPlayedAt ?? 0) - (a.lastPlayedAt ?? 0))[0];
                          const seriesPct = inProgressEp
                            ? getPlaybackProgressPct(
                                inProgressEp.playbackPositionSeconds,
                                inProgressEp.playbackDurationSeconds
                              )
                            : 0;

                          return (
                            <article key={`mcu-${series.seriesKey}`} className="group flex flex-col">
                              <div className="relative isolate">
                                <div className="pointer-events-none absolute top-3 -left-[7px] z-30 flex flex-col items-start transition-transform duration-200 group-hover:translate-x-0.5">
                                  <span className="inline-flex items-center gap-1 pl-2.5 pr-2 py-0.5 rounded-tl-[3px] rounded-r-md bg-gradient-to-r from-sky-500 via-sky-400 to-sky-300 text-slate-950 text-[10px] font-extrabold tracking-wider uppercase border-t border-r border-sky-200/75 shadow-[0_3px_10px_rgba(0,0,0,0.5)]">
                                    <Tv className="h-2.5 w-2.5 shrink-0" />
                                    Série
                                  </span>
                                  <span className="block w-0 h-0 border-t-[6px] border-t-sky-800 border-l-[7px] border-l-transparent" />
                                </div>
                                <button
                                  type="button"
                                  onClick={() => setSelectedSeriesKey(series.seriesKey)}
                                  className="relative z-10 w-full block text-left rounded-lg overflow-hidden shadow-[0_8px_20px_rgba(0,0,0,0.7)] ring-1 ring-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                                >
                                  <PosterArtwork
                                    posterUrl={series.posterUrl}
                                    title={series.title}
                                    year={series.year}
                                    extension="SÉRIE"
                                    status={series.catalogStatus}
                                    className="aspect-[2/3] w-full rounded-lg"
                                  />
                                  {seriesPct > 0 && (
                                    <div className="absolute inset-x-0 bottom-0 h-1.5 bg-black/75 rounded-b-lg overflow-hidden">
                                      <div
                                        className="h-full bg-amber-400"
                                        style={{ width: `${seriesPct}%` }}
                                      />
                                    </div>
                                  )}
                                </button>

                                <div className="pointer-events-none absolute inset-0 z-20 rounded-lg bg-gradient-to-t from-black/85 via-black/15 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-150 flex flex-col justify-between p-2.5">
                                  <div className="flex items-center justify-end gap-1.5 pointer-events-auto">
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        void handleToggleSeriesWatched(
                                          series.seriesKey,
                                          !allWatched
                                        );
                                      }}
                                      title={
                                        allWatched
                                          ? 'Marcar série como não assistida'
                                          : 'Marcar todos os episódios como assistidos'
                                      }
                                      className={`p-1.5 rounded-md backdrop-blur-sm transition-colors ${
                                        allWatched
                                          ? 'bg-emerald-500 text-slate-950'
                                          : 'bg-black/60 text-white hover:bg-black/80'
                                      }`}
                                    >
                                      <Check className="h-3.5 w-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleUpdateSeriesFields(series.seriesKey, {
                                          favorite: !series.favorite,
                                        });
                                      }}
                                      title={
                                        series.favorite ? 'Remover dos favoritos' : 'Favoritar série'
                                      }
                                      className={`p-1.5 rounded-md backdrop-blur-sm transition-colors ${
                                        series.favorite
                                          ? 'bg-amber-500 text-slate-950'
                                          : 'bg-black/60 text-white hover:bg-black/80'
                                      }`}
                                    >
                                      <Heart
                                        className={`h-3.5 w-3.5 ${
                                          series.favorite ? 'fill-current' : ''
                                        }`}
                                      />
                                    </button>
                                  </div>
                                  <div className="pointer-events-auto">
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        if (inProgressEp) handlePlayMedia(inProgressEp);
                                        else setSelectedSeriesKey(series.seriesKey);
                                      }}
                                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition-colors"
                                    >
                                      {inProgressEp ? (
                                        <>
                                          <Play className="h-3 w-3 fill-current" />
                                          Continuar{' '}
                                          {formatEpisodeCode(
                                            inProgressEp.seasonNumber,
                                            inProgressEp.episodeNumber
                                          )}
                                        </>
                                      ) : (
                                        <>
                                          <List className="h-3.5 w-3.5" />
                                          Ver Episódios
                                        </>
                                      )}
                                    </button>
                                  </div>
                                </div>
                              </div>

                              <button
                                type="button"
                                onClick={() => setSelectedSeriesKey(series.seriesKey)}
                                className="mt-2.5 w-full text-left focus-visible:outline-none"
                              >
                                <h3 className="font-display text-sm font-medium leading-snug break-words text-slate-100 group-hover:text-amber-300 transition-colors flex items-start gap-1.5">
                                  <span>
                                    <span className="font-mono text-amber-400 mr-1.5">
                                      {seqLabel}
                                    </span>
                                    {series.title}
                                  </span>
                                  {allWatched && (
                                    <Check className="h-3.5 w-3.5 text-emerald-400 shrink-0 mt-0.5" />
                                  )}
                                </h3>
                                <div className="mt-0.5 text-xs text-slate-400 tabular-nums truncate">
                                  {activeUniverseOrderMode === 'chronological'
                                    ? [
                                        order.timelinePeriod,
                                        releaseBadge,
                                        `${series.episodes.length} ep.`,
                                      ]
                                        .filter(Boolean)
                                        .join(' · ')
                                    : `${series.year ?? order.timelinePeriod} · ${series.episodes.length} ep.`}
                                </div>
                              </button>
                            </article>
                          );
                        }

                        const { movie, order } = entry;
                        const moviePct = getPlaybackProgressPct(
                          movie.playbackPositionSeconds,
                          movie.playbackDurationSeconds
                        );

                        return (
                          <article key={`mcu-${movie.id}`} className="group flex flex-col">
                            <div className="relative isolate">
                              <div className="pointer-events-none absolute top-3 -left-[7px] z-30 flex flex-col items-start transition-transform duration-200 group-hover:translate-x-0.5">
                                <span className="inline-flex items-center gap-1 pl-2.5 pr-2 py-0.5 rounded-tl-[3px] rounded-r-md bg-gradient-to-r from-amber-500 via-amber-400 to-amber-300 text-slate-950 text-[10px] font-extrabold tracking-wider uppercase border-t border-r border-amber-200/75 shadow-[0_3px_10px_rgba(0,0,0,0.5)]">
                                  <Film className="h-2.5 w-2.5 shrink-0" />
                                  Filme
                                </span>
                                <span className="block w-0 h-0 border-t-[6px] border-t-amber-800 border-l-[7px] border-l-transparent" />
                              </div>
                              <button
                                type="button"
                                onClick={() => openMovieDetails(movie.id)}
                                className="relative z-10 w-full block text-left rounded-lg overflow-hidden shadow-[0_8px_20px_rgba(0,0,0,0.7)] ring-1 ring-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                              >
                                <PosterArtwork
                                  posterUrl={movie.posterUrl}
                                  title={movie.title}
                                  year={movie.year}
                                  extension={movie.extension}
                                  status={movie.catalogStatus}
                                  className="aspect-[2/3] w-full rounded-lg"
                                />
                                {moviePct > 0 && (
                                  <div className="absolute inset-x-0 bottom-0 h-1.5 bg-black/75 rounded-b-lg overflow-hidden">
                                    <div
                                      className="h-full bg-amber-400"
                                      style={{ width: `${moviePct}%` }}
                                    />
                                  </div>
                                )}
                              </button>

                              <div className="pointer-events-none absolute inset-0 z-20 rounded-lg bg-gradient-to-t from-black/80 via-black/15 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-150 flex flex-col justify-between p-2.5">
                                <div className="flex items-center justify-end gap-1.5 pointer-events-auto">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      openMovieDetails(movie.id, 'cover');
                                    }}
                                    title="Trocar capa do filme"
                                    className="p-1.5 rounded-md bg-black/60 text-white hover:bg-black/80 backdrop-blur-sm transition-colors"
                                  >
                                    <ImagePlus className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleUpdateEntry({ ...movie, watched: !movie.watched });
                                    }}
                                    title={
                                      movie.watched
                                        ? 'Marcar como não assistido'
                                        : 'Marcar como assistido'
                                    }
                                    className={`p-1.5 rounded-md backdrop-blur-sm transition-colors ${
                                      movie.watched
                                        ? 'bg-emerald-500 text-slate-950'
                                        : 'bg-black/60 text-white hover:bg-black/80'
                                    }`}
                                  >
                                    <Check className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleUpdateEntry({ ...movie, favorite: !movie.favorite });
                                    }}
                                    title={
                                      movie.favorite
                                        ? 'Remover dos favoritos'
                                        : 'Adicionar aos favoritos'
                                    }
                                    className={`p-1.5 rounded-md backdrop-blur-sm transition-colors ${
                                      movie.favorite
                                        ? 'bg-amber-500 text-slate-950'
                                        : 'bg-black/60 text-white hover:bg-black/80'
                                    }`}
                                  >
                                    <Heart
                                      className={`h-3.5 w-3.5 ${
                                        movie.favorite ? 'fill-current' : ''
                                      }`}
                                    />
                                  </button>
                                </div>
                                <div className="pointer-events-auto flex items-center justify-between gap-2">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handlePlayMedia(movie);
                                    }}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition-colors"
                                  >
                                    <Play className="h-3 w-3 fill-current" />
                                    {movie.playbackPositionSeconds &&
                                    movie.playbackPositionSeconds >= 2
                                      ? `Continuar (${formatPlaybackTime(
                                          movie.playbackPositionSeconds
                                        )})`
                                      : 'Assistir'}
                                  </button>
                                </div>
                              </div>
                            </div>

                            <button
                              type="button"
                              onClick={() => openMovieDetails(movie.id)}
                              className="mt-2.5 w-full text-left focus-visible:outline-none"
                            >
                              <h3 className="font-display text-sm font-medium leading-snug break-words text-slate-100 group-hover:text-amber-300 transition-colors flex items-start gap-1.5">
                                <span>
                                  <span className="font-mono text-amber-400 mr-1.5">
                                    {seqLabel}
                                  </span>
                                  {movie.title}
                                </span>
                                {movie.watched && (
                                  <Check className="h-3.5 w-3.5 text-emerald-400 shrink-0 mt-0.5" />
                                )}
                              </h3>
                              <div className="mt-0.5 text-xs text-slate-400 tabular-nums truncate">
                                {activeUniverseOrderMode === 'chronological'
                                  ? [
                                      order.timelinePeriod,
                                      releaseBadge,
                                      order.phaseLabel,
                                    ]
                                      .filter(Boolean)
                                      .join(' · ')
                                  : `${movie.year ?? order.timelinePeriod} · ${order.phaseLabel}`}
                              </div>
                            </button>
                          </article>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="rounded-xl border border-white/[0.08] bg-[#11141B] overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-white/[0.08] text-xs font-medium text-slate-400">
                            <th className="py-3 px-4 w-20">
                              {activeUniverseOrderMode === 'chronological' ? 'Crono' : 'Ordem'}
                            </th>
                            <th className="py-3 px-3 w-20">Lanç.</th>
                            <th className="py-3 px-4">Título</th>
                            <th className="py-3 px-3">Tipo</th>
                            <th className="py-3 px-3">
                              {activeUniverseOrderMode === 'chronological' ? 'Linha do Tempo' : 'Ano'}
                            </th>
                            <th className="py-3 px-3">
                              {activeUniverse === 'dc' ? 'Era / Capítulo' : 'Fase'}
                            </th>
                            <th className="py-3 px-4 text-right">Status / Ações</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.06] text-sm">
                          {orderedMcuItems.map((entry, idx) => {
                            const seqLabel = `#${String(idx + 1).padStart(2, '0')}`;
                            const releaseLabel = entry.order.releaseNumber
                              ? `#${String(entry.order.releaseNumber).padStart(2, '0')}`
                              : '—';

                            if (entry.kind === 'missing') {
                              const { rule, order } = entry;
                              const isSeriesRule = rule.mediaType === 'series';
                              return (
                                <tr
                                  key={`mcu-missing-${rule.id}`}
                                  className="opacity-55 bg-white/[0.01]"
                                >
                                  <td className="py-2.5 px-4 font-mono text-xs text-slate-500 tabular-nums">
                                    {seqLabel}
                                  </td>
                                  <td className="py-2.5 px-3 font-mono text-xs text-amber-400/75 tabular-nums">
                                    {releaseLabel}
                                  </td>
                                  <td className="py-2.5 px-4">
                                    <div className="flex items-center gap-3 min-w-[220px]">
                                      <div className="w-9 aspect-[2/3] rounded border border-dashed border-white/[0.18] bg-[#0B0D11] flex items-center justify-center shrink-0">
                                        {isSeriesRule ? (
                                          <Tv className="h-3.5 w-3.5 text-slate-600" />
                                        ) : (
                                          <Film className="h-3.5 w-3.5 text-slate-600" />
                                        )}
                                      </div>
                                      <span className="font-medium text-slate-400">{rule.title}</span>
                                    </div>
                                  </td>
                                  <td className="py-2.5 px-3 text-xs text-slate-500">
                                    {isSeriesRule ? 'Série' : 'Filme'}
                                  </td>
                                  <td className="py-2.5 px-3 font-mono text-xs tabular-nums text-slate-500">
                                    {activeUniverseOrderMode === 'chronological'
                                      ? order.timelinePeriod
                                      : rule.year}
                                  </td>
                                  <td className="py-2.5 px-3 text-xs text-slate-500">
                                    {order.phaseLabel}
                                  </td>
                                  <td className="py-2.5 px-4 text-right text-xs text-slate-500 whitespace-nowrap">
                                    Não está no HD
                                  </td>
                                </tr>
                              );
                            }

                            const isSeries = entry.kind === 'series';
                            const title = isSeries ? entry.series.title : entry.movie.title;
                            const posterUrl = isSeries
                              ? entry.series.posterUrl
                              : entry.movie.posterUrl;
                            const year = isSeries ? entry.series.year : entry.movie.year;
                            const watched = isSeries
                              ? entry.series.episodes.length > 0 &&
                                entry.series.watchedCount >= entry.series.episodes.length
                              : entry.movie.watched;

                            return (
                              <tr
                                key={isSeries ? entry.series.seriesKey : entry.movie.id}
                                onClick={() => {
                                  if (isSeries) setSelectedSeriesKey(entry.series.seriesKey);
                                  else openMovieDetails(entry.movie.id);
                                }}
                                className="hover:bg-white/[0.03] cursor-pointer transition-colors"
                              >
                                <td className="py-2.5 px-4 font-mono text-xs font-semibold text-amber-400 tabular-nums">
                                  {seqLabel}
                                </td>
                                <td className="py-2.5 px-3 font-mono text-xs text-slate-300 tabular-nums">
                                  {releaseLabel}
                                </td>
                                <td className="py-2.5 px-4">
                                  <div className="flex items-center gap-3 min-w-[220px]">
                                    <PosterArtwork
                                      posterUrl={posterUrl}
                                      title={title}
                                      year={year}
                                      extension={isSeries ? 'SÉRIE' : entry.movie.extension}
                                      className="w-9 aspect-[2/3] rounded shrink-0"
                                    />
                                    <div className="flex items-center gap-1.5 font-medium text-slate-100">
                                      <span>{title}</span>
                                      {watched && (
                                        <Eye className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                                      )}
                                    </div>
                                  </div>
                                </td>
                                <td className="py-2.5 px-3 text-xs text-slate-300">
                                  {isSeries
                                    ? `Série (${entry.series.episodes.length} ep.)`
                                    : 'Filme'}
                                </td>
                                <td className="py-2.5 px-3 font-mono text-xs tabular-nums text-slate-300">
                                  {activeUniverseOrderMode === 'chronological'
                                    ? entry.order.timelinePeriod
                                    : year ?? entry.order.timelinePeriod}
                                </td>
                                <td className="py-2.5 px-3 text-xs text-slate-400">
                                  {entry.order.phaseLabel}
                                </td>
                                <td
                                  className="py-2.5 px-4 text-right whitespace-nowrap"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  {isSeries ? (
                                    <button
                                      type="button"
                                      onClick={() => setSelectedSeriesKey(entry.series.seriesKey)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white/[0.06] hover:bg-amber-500 hover:text-slate-950 text-xs font-medium text-slate-200 transition-colors"
                                    >
                                      Episódios
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => handlePlayMedia(entry.movie)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white/[0.06] hover:bg-amber-500 hover:text-slate-950 text-xs font-medium text-slate-200 transition-colors"
                                    >
                                      <Play className="h-3 w-3 fill-current" />
                                      Assistir
                                    </button>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              ) : (
                <>
              {/* SERIES SECTION */}
              {filteredSeries.length > 0 && (
                <section className="space-y-4">
                  {(navFilter !== 'series' || filteredMovies.length > 0) && (
                    <div className="flex items-center justify-between border-b border-white/[0.07] pb-2.5">
                      <h2 className="font-display text-base font-semibold text-white">
                        Séries de TV
                      </h2>
                      <span className="font-mono text-xs tabular-nums text-slate-500">
                        {filteredSeries.length} {filteredSeries.length === 1 ? 'série' : 'séries'}
                      </span>
                    </div>
                  )}

                  {viewMode === 'grid' ? (
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 gap-5">
                      {filteredSeries.map((series) => {
                        const inProgressEp = series.episodes
                          .filter((ep) => (ep.playbackPositionSeconds ?? 0) >= 2 && !ep.watched)
                          .sort((a, b) => (b.lastPlayedAt ?? 0) - (a.lastPlayedAt ?? 0))[0];
                        const seriesPct = inProgressEp
                          ? getPlaybackProgressPct(
                              inProgressEp.playbackPositionSeconds,
                              inProgressEp.playbackDurationSeconds
                            )
                          : 0;

                        return (
                          <article key={series.seriesKey} className="group flex flex-col">
                            <div className="relative">
                              <button
                                type="button"
                                onClick={() => setSelectedSeriesKey(series.seriesKey)}
                                className="w-full block text-left rounded-lg overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                              >
                                <PosterArtwork
                                  posterUrl={series.posterUrl}
                                  title={series.title}
                                  year={series.year}
                                  extension="SÉRIE"
                                  status={series.catalogStatus}
                                  className="aspect-[2/3] w-full rounded-lg"
                                />
                                {seriesPct > 0 && (
                                  <div className="absolute inset-x-0 bottom-0 h-1.5 bg-black/75 rounded-b-lg overflow-hidden">
                                    <div
                                      className="h-full bg-amber-400"
                                      style={{ width: `${seriesPct}%` }}
                                    />
                                  </div>
                                )}
                              </button>

                              <div className="pointer-events-none absolute inset-0 rounded-lg bg-gradient-to-t from-black/85 via-black/15 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-150 flex flex-col justify-between p-2.5">
                                <div className="flex items-center justify-end gap-1.5 pointer-events-auto">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setQuickRenameDraft(series.title);
                                      setQuickRenameTarget({
                                        kind: 'series',
                                        idOrKey: series.seriesKey,
                                        currentTitle: series.title,
                                      });
                                    }}
                                    title="Editar nome da série"
                                    className="p-1.5 rounded-md bg-black/60 text-white hover:bg-black/80 backdrop-blur-sm transition-colors"
                                  >
                                    <Edit3 className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      const allWatched =
                                        series.episodes.length > 0 &&
                                        series.watchedCount >= series.episodes.length;
                                      void handleToggleSeriesWatched(series.seriesKey, !allWatched);
                                    }}
                                    title={
                                      series.episodes.length > 0 &&
                                      series.watchedCount >= series.episodes.length
                                        ? 'Marcar série como não assistida'
                                        : 'Marcar todos os episódios como assistidos'
                                    }
                                    className={`p-1.5 rounded-md backdrop-blur-sm transition-colors ${
                                      series.episodes.length > 0 &&
                                      series.watchedCount >= series.episodes.length
                                        ? 'bg-emerald-500 text-slate-950'
                                        : 'bg-black/60 text-white hover:bg-black/80'
                                    }`}
                                  >
                                    <Check className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleUpdateSeriesFields(series.seriesKey, {
                                        favorite: !series.favorite,
                                      });
                                    }}
                                    title={
                                      series.favorite ? 'Remover dos favoritos' : 'Favoritar série'
                                    }
                                    className={`p-1.5 rounded-md backdrop-blur-sm transition-colors ${
                                      series.favorite
                                        ? 'bg-amber-500 text-slate-950'
                                        : 'bg-black/60 text-white hover:bg-black/80'
                                    }`}
                                  >
                                    <Heart
                                      className={`h-3.5 w-3.5 ${series.favorite ? 'fill-current' : ''}`}
                                    />
                                  </button>
                                </div>

                                <div className="pointer-events-auto">
                                  {inProgressEp ? (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handlePlayMedia(inProgressEp);
                                      }}
                                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition-colors"
                                    >
                                      <Play className="h-3 w-3 fill-current" />
                                      Continuar{' '}
                                      {formatEpisodeCode(
                                        inProgressEp.seasonNumber,
                                        inProgressEp.episodeNumber
                                      )}
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setSelectedSeriesKey(series.seriesKey);
                                      }}
                                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition-colors"
                                    >
                                      <List className="h-3.5 w-3.5" />
                                      Ver Episódios
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>

                          <button
                            type="button"
                            onClick={() => setSelectedSeriesKey(series.seriesKey)}
                            className="mt-2.5 w-full text-left focus-visible:outline-none"
                          >
                            <h3 className="font-display text-sm font-medium leading-snug break-words text-slate-100 group-hover:text-amber-300 transition-colors flex items-start gap-1.5">
                              <span>{series.title}</span>
                              {series.episodes.length > 0 &&
                                series.watchedCount >= series.episodes.length && (
                                  <Check className="h-3.5 w-3.5 text-emerald-400 shrink-0 mt-0.5" />
                                )}
                            </h3>
                            <div className="mt-0.5 text-xs text-slate-400 tabular-nums truncate">
                              {[
                                `${series.seasonNumbers.length} ${
                                  series.seasonNumbers.length === 1 ? 'temp.' : 'temps.'
                                }`,
                                series.watchedCount > 0
                                  ? `${series.watchedCount}/${series.episodes.length} vistos`
                                  : `${series.episodes.length} ep.`,
                                formatBytes(series.totalBytes),
                              ].join(' · ')}
                            </div>
                          </button>
                        </article>
                      );
                    })}
                    </div>
                  ) : (
                    <div className="rounded-xl border border-white/[0.08] bg-[#11141B] overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-white/[0.08] text-xs font-medium text-slate-400">
                            <th className="py-3 px-4">Série</th>
                            <th className="py-3 px-3">Ano</th>
                            <th className="py-3 px-3">Temporadas</th>
                            <th className="py-3 px-3">Episódios</th>
                            <th className="py-3 px-3">Gênero</th>
                            <th className="py-3 px-3 text-right">Tamanho Total</th>
                            <th className="py-3 px-4 text-right">Ações</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.06] text-sm">
                          {filteredSeries.map((series) => (
                            <tr
                              key={series.seriesKey}
                              onClick={() => setSelectedSeriesKey(series.seriesKey)}
                              className="hover:bg-white/[0.03] cursor-pointer transition-colors"
                            >
                              <td className="py-2.5 px-4">
                                <div className="flex items-center gap-3 min-w-[220px]">
                                  <PosterArtwork
                                    posterUrl={series.posterUrl}
                                    title={series.title}
                                    year={series.year}
                                    extension="SÉRIE"
                                    className="w-9 aspect-[2/3] rounded shrink-0"
                                  />
                                  <div className="min-w-0">
                                    <div className="font-medium text-slate-100 leading-snug break-words">
                                      {series.title}
                                    </div>
                                    <div className="text-xs text-slate-500 truncate">
                                      {series.watchedCount} de {series.episodes.length} vistos
                                    </div>
                                  </div>
                                </div>
                              </td>
                              <td className="py-2.5 px-3 font-mono text-xs tabular-nums text-slate-300">
                                {series.year ?? '—'}
                              </td>
                              <td className="py-2.5 px-3 font-mono text-xs tabular-nums text-slate-300">
                                {series.seasonNumbers.length}
                              </td>
                              <td className="py-2.5 px-3 font-mono text-xs tabular-nums text-slate-300">
                                {series.episodes.length}
                              </td>
                              <td className="py-2.5 px-3 text-xs text-slate-300 max-w-[160px] truncate">
                                {series.genres.join(', ') || '—'}
                              </td>
                              <td className="py-2.5 px-3 font-mono text-xs tabular-nums text-slate-300 text-right whitespace-nowrap">
                                {formatBytes(series.totalBytes)}
                              </td>
                              <td
                                className="py-2.5 px-4 text-right whitespace-nowrap"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setQuickRenameDraft(series.title);
                                      setQuickRenameTarget({
                                        kind: 'series',
                                        idOrKey: series.seriesKey,
                                        currentTitle: series.title,
                                      });
                                    }}
                                    title="Editar nome"
                                    className="p-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-slate-300 hover:text-white transition-colors"
                                  >
                                    <Edit3 className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setSelectedSeriesKey(series.seriesKey)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white/[0.06] hover:bg-amber-500 hover:text-slate-950 text-xs font-medium text-slate-200 transition-colors"
                                  >
                                    Episódios
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              )}

              {/* MOVIES SECTION */}
              {filteredMovies.length > 0 && (
                <section className="space-y-4">
                  {((navFilter !== 'movies' && navFilter !== 'dc' && navFilter !== 'marvel') ||
                    filteredSeries.length > 0) && (
                    <div className="flex items-center justify-between border-b border-white/[0.07] pb-2.5">
                      <h2 className="font-display text-base font-semibold text-white">Filmes</h2>
                      <span className="font-mono text-xs tabular-nums text-slate-500">
                        {filteredMovies.length}{' '}
                        {filteredMovies.length === 1 ? 'filme' : 'filmes'}
                      </span>
                    </div>
                  )}

                  {viewMode === 'grid' ? (
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 gap-5">
                      {filteredMovies.map((movie) => {
                        const moviePct = getPlaybackProgressPct(
                          movie.playbackPositionSeconds,
                          movie.playbackDurationSeconds
                        );
                        return (
                          <article key={movie.id} className="group flex flex-col">
                            <div className="relative">
                              <button
                                type="button"
                                onClick={() => openMovieDetails(movie.id)}
                                className="w-full block text-left rounded-lg overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                              >
                                <PosterArtwork
                                  posterUrl={movie.posterUrl}
                                  title={movie.title}
                                  year={movie.year}
                                  extension={movie.extension}
                                  status={movie.catalogStatus}
                                  className="aspect-[2/3] w-full rounded-lg"
                                />
                                {moviePct > 0 && (
                                  <div className="absolute inset-x-0 bottom-0 h-1.5 bg-black/75 rounded-b-lg overflow-hidden">
                                    <div
                                      className="h-full bg-amber-400"
                                      style={{ width: `${moviePct}%` }}
                                    />
                                  </div>
                                )}
                              </button>

                              <div className="pointer-events-none absolute inset-0 rounded-lg bg-gradient-to-t from-black/80 via-black/15 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-150 flex flex-col justify-between p-2.5">
                                <div className="flex items-center justify-end gap-1.5 pointer-events-auto">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      openMovieDetails(movie.id, 'cover');
                                    }}
                                    title="Trocar capa do filme"
                                    className="p-1.5 rounded-md bg-black/60 text-white hover:bg-black/80 backdrop-blur-sm transition-colors"
                                  >
                                    <ImagePlus className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setQuickRenameDraft(movie.title);
                                      setQuickRenameTarget({
                                        kind: 'movie',
                                        idOrKey: movie.id,
                                        currentTitle: movie.title,
                                      });
                                    }}
                                    title="Editar nome do filme"
                                    className="p-1.5 rounded-md bg-black/60 text-white hover:bg-black/80 backdrop-blur-sm transition-colors"
                                  >
                                    <Edit3 className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleUpdateEntry({ ...movie, watched: !movie.watched });
                                    }}
                                    title={
                                      movie.watched
                                        ? 'Marcar como não assistido'
                                        : 'Marcar como assistido'
                                    }
                                    className={`p-1.5 rounded-md backdrop-blur-sm transition-colors ${
                                      movie.watched
                                        ? 'bg-emerald-500 text-slate-950'
                                        : 'bg-black/60 text-white hover:bg-black/80'
                                    }`}
                                  >
                                    <Check className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleUpdateEntry({ ...movie, favorite: !movie.favorite });
                                    }}
                                    title={
                                      movie.favorite
                                        ? 'Remover dos favoritos'
                                        : 'Adicionar aos favoritos'
                                    }
                                    className={`p-1.5 rounded-md backdrop-blur-sm transition-colors ${
                                      movie.favorite
                                        ? 'bg-amber-500 text-slate-950'
                                        : 'bg-black/60 text-white hover:bg-black/80'
                                    }`}
                                  >
                                    <Heart
                                      className={`h-3.5 w-3.5 ${movie.favorite ? 'fill-current' : ''}`}
                                    />
                                  </button>
                                </div>

                                <div className="pointer-events-auto flex items-center justify-between gap-2">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handlePlayMedia(movie);
                                    }}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition-colors"
                                  >
                                    <Play className="h-3 w-3 fill-current" />
                                    {movie.playbackPositionSeconds &&
                                    movie.playbackPositionSeconds >= 2
                                      ? `Continuar (${formatPlaybackTime(
                                          movie.playbackPositionSeconds
                                        )})`
                                      : 'Assistir'}
                                  </button>
                                  {movie.userRating > 0 && (
                                    <span className="inline-flex items-center gap-1 text-xs font-mono text-amber-300">
                                      <Star className="h-3 w-3 fill-current" />
                                      {movie.userRating}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>

                            <button
                              type="button"
                              onClick={() => openMovieDetails(movie.id)}
                              className="mt-2.5 w-full text-left focus-visible:outline-none"
                            >
                              <h3 className="font-display text-sm font-medium leading-snug break-words text-slate-100 group-hover:text-amber-300 transition-colors flex items-start gap-1.5">
                                <span>{movie.title}</span>
                                {movie.watched && (
                                  <Check className="h-3.5 w-3.5 text-emerald-400 shrink-0 mt-0.5" />
                                )}
                              </h3>
                              <div className="mt-0.5 text-xs text-slate-400 tabular-nums truncate">
                                {movie.playbackPositionSeconds &&
                                movie.playbackPositionSeconds >= 2
                                  ? `Parou em ${formatPlaybackTime(movie.playbackPositionSeconds)}`
                                  : [
                                      movie.year,
                                      movie.resolution || movie.extension,
                                      formatBytes(movie.fileSizeBytes),
                                    ]
                                      .filter(Boolean)
                                      .join(' · ')}
                              </div>
                            </button>
                          </article>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="rounded-xl border border-white/[0.08] bg-[#11141B] overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-white/[0.08] text-xs font-medium text-slate-400">
                            <th className="py-3 px-4">Filme</th>
                            <th className="py-3 px-3">Ano</th>
                            <th className="py-3 px-3">Gênero</th>
                            <th className="py-3 px-3">Duração</th>
                            <th className="py-3 px-3">Formato</th>
                            <th className="py-3 px-3 text-right">Tamanho</th>
                            <th className="py-3 px-3">Disco</th>
                            <th className="py-3 px-4 text-right">Ações</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.06] text-sm">
                          {filteredMovies.map((movie) => (
                            <tr
                              key={movie.id}
                              onClick={() => openMovieDetails(movie.id)}
                              className="hover:bg-white/[0.03] cursor-pointer transition-colors"
                            >
                              <td className="py-2.5 px-4">
                                <div className="flex items-center gap-3 min-w-[220px]">
                                  <PosterArtwork
                                    posterUrl={movie.posterUrl}
                                    title={movie.title}
                                    year={movie.year}
                                    extension={movie.extension}
                                    className="w-9 aspect-[2/3] rounded shrink-0"
                                  />
                                  <div className="min-w-0">
                                    <div className="font-medium text-slate-100 leading-snug flex items-start gap-1.5">
                                      <span className="break-words">{movie.title}</span>
                                      {movie.watched && (
                                        <Eye className="h-3.5 w-3.5 text-emerald-400 shrink-0 mt-0.5" />
                                      )}
                                    </div>
                                    <div className="text-xs text-slate-500 truncate">
                                      {movie.director || movie.fileName}
                                    </div>
                                  </div>
                                </div>
                              </td>
                              <td className="py-2.5 px-3 font-mono text-xs tabular-nums text-slate-300">
                                {movie.year ?? '—'}
                              </td>
                              <td className="py-2.5 px-3 text-xs text-slate-300 max-w-[160px] truncate">
                                {movie.genres.join(', ') || '—'}
                              </td>
                              <td className="py-2.5 px-3 font-mono text-xs tabular-nums text-slate-400">
                                {formatRuntime(movie.runtimeMinutes) || '—'}
                              </td>
                              <td className="py-2.5 px-3 font-mono text-xs text-slate-300 whitespace-nowrap">
                                {[movie.resolution, movie.extension].filter(Boolean).join(' · ')}
                              </td>
                              <td className="py-2.5 px-3 font-mono text-xs tabular-nums text-slate-300 text-right whitespace-nowrap">
                                {formatBytes(movie.fileSizeBytes)}
                              </td>
                              <td className="py-2.5 px-3 text-xs text-slate-400 max-w-[140px] truncate">
                                {movie.driveName}
                              </td>
                              <td
                                className="py-2.5 px-4 text-right whitespace-nowrap"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => openMovieDetails(movie.id, 'cover')}
                                    title="Trocar capa do filme"
                                    className="p-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-slate-300 hover:text-white transition-colors"
                                  >
                                    <ImagePlus className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setQuickRenameDraft(movie.title);
                                      setQuickRenameTarget({
                                        kind: 'movie',
                                        idOrKey: movie.id,
                                        currentTitle: movie.title,
                                      });
                                    }}
                                    title="Editar nome"
                                    className="p-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-slate-300 hover:text-white transition-colors"
                                  >
                                    <Edit3 className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handlePlayMedia(movie)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white/[0.06] hover:bg-amber-500 hover:text-slate-950 text-xs font-medium text-slate-200 transition-colors"
                                  >
                                    <Play className="h-3 w-3 fill-current" />
                                    {movie.playbackPositionSeconds &&
                                    movie.playbackPositionSeconds >= 2
                                      ? `Continuar (${formatPlaybackTime(
                                          movie.playbackPositionSeconds
                                        )})`
                                      : 'Assistir'}
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              )}
                </>
              )}
            </>
          )}
        </main>
      </div>

      {/* Quick Rename Dialog */}
      {quickRenameTarget && (
        <div
          className="fixed inset-0 z-[55] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setQuickRenameTarget(null)}
        >
          <form
            onSubmit={handleQuickRenameSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-xl bg-[#13161D] border border-white/[0.1] p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-white">
                {quickRenameTarget.kind === 'series'
                  ? 'Editar Nome da Série'
                  : 'Editar Nome do Filme'}
              </h3>
              <button
                type="button"
                onClick={() => setQuickRenameTarget(null)}
                className="p-1 rounded text-slate-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <input
              type="text"
              value={quickRenameDraft}
              onChange={(e) => setQuickRenameDraft(e.target.value)}
              autoFocus
              required
              placeholder="Digite o novo nome..."
              className="w-full rounded-lg bg-[#0B0D11] border border-white/[0.14] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-amber-400"
            />

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setQuickRenameTarget(null)}
                className="px-4 py-2 rounded-lg text-xs font-medium text-slate-300 hover:text-white hover:bg-white/[0.06]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition-colors"
              >
                <Check className="h-3.5 w-3.5" />
                Salvar Nome
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modals */}
      <ScanDriveModal
        open={scanModalOpen}
        onClose={() => setScanModalOpen(false)}
        onScanDirectoryHandle={handleScanDirectoryHandle}
        onScanFolderInput={handleScanFolderInput}
        onScanFilesInput={handleScanFilesInput}
        onDropFiles={handleDropDataTransfer}
        onRunSampleScan={handleRunSampleScan}
        escapeEnabled={!playerMovie && !quickRenameTarget}
      />

      <MovieDetailModal
        key={selectedMovie?.id ?? 'none'}
        movie={selectedMovie}
        initialTab={movieModalInitialTab}
        onClose={() => {
          setSelectedMovieId(null);
          setMovieModalInitialTab('details');
        }}
        onUpdateMovie={handleUpdateEntry}
        onChangeCover={handleChangeMovieCover}
        onDeleteMovie={handleDeleteEntry}
        onPlayMovie={handlePlayMedia}
        onApplyCandidate={handleApplyMovieCandidate}
        escapeEnabled={!playerMovie && !quickRenameTarget && !scanModalOpen}
        onConvertToSeries={(converted) => {
          setNavFilter('series');
          if (converted.seriesKey) {
            setSelectedSeriesKey(converted.seriesKey);
          }
        }}
      />

      <SeriesDetailModal
        key={selectedSeries?.seriesKey ?? 'none-series'}
        series={selectedSeries}
        onClose={() => setSelectedSeriesKey(null)}
        onPlayEpisode={handlePlayMedia}
        onUpdateEpisode={handleUpdateEntry}
        onDeleteEpisode={handleDeleteEntry}
        onRenameSeries={handleRenameSeries}
        onApplySeriesCandidate={handleApplySeriesCandidate}
        onUpdateSeriesFields={handleUpdateSeriesFields}
        onConvertEpisodeToMovie={handleConvertEpisodeToMovie}
        escapeEnabled={!playerMovie && !quickRenameTarget && !scanModalOpen && !selectedMovie}
      />

      <VideoPlayerModal
        movie={playerMovie}
        videoFile={playerFile}
        initialSubtitles={playerSubtitles}
        onClose={() => {
          setPlayerMovie(null);
          setPlayerFile(null);
          setPlayerSubtitles([]);
        }}
        onProgressUpdate={handleProgressUpdate}
        onSelectLocalFile={(movieId, file) => {
          const targetMovie = itemsRef.current.find((m) => m.id === movieId) ?? playerMovie;
          setSessionFile(
            movieId,
            file,
            targetMovie
              ? {
                  driveId: targetMovie.driveId,
                  driveName: targetMovie.driveName,
                  relativePath: targetMovie.relativePath,
                }
              : undefined
          );
          setPlayerFile(file);
        }}
        onReconnectFolder={() => {
          void handleScanDirectoryHandle();
        }}
      />
    </div>
  );
}
