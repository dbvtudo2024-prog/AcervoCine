export type CatalogStatus = 'pending' | 'cataloged' | 'unmatched' | 'manual';
export type MediaType = 'movie' | 'series';
export type FranchiseType = 'dc' | 'marvel' | null;

export interface MovieEntry {
  id: string;
  driveId: string;
  driveName: string;
  relativePath: string;
  fileName: string;
  fileSizeBytes: number;
  extension: string;
  lastModified: number;
  mediaType: MediaType;
  franchise?: FranchiseType;
  franchiseVersion?: number;
  seriesKey: string | null;
  seasonNumber: number | null;
  episodeNumber: number | null;
  episodeTitle: string;
  parsedTitle: string;
  parsedYear: number | null;
  resolution: string | null;
  codec: string | null;
  sourceType: string | null;
  audioInfo: string | null;
  title: string;
  originalTitle: string;
  year: number | null;
  synopsis: string;
  posterUrl: string | null;
  director: string;
  cast: string[];
  genres: string[];
  runtimeMinutes: number | null;
  catalogStatus: CatalogStatus;
  catalogSource: string;
  ptBrVerified?: boolean;
  ptBrTitleVersion?: number;
  watched: boolean;
  favorite: boolean;
  userRating: number;
  notes: string;
  addedAt: number;
  hasFileHandle: boolean;
  playbackPositionSeconds?: number;
  playbackDurationSeconds?: number;
  lastPlayedAt?: number;
}

export interface SeriesGroup {
  seriesKey: string;
  title: string;
  originalTitle: string;
  year: number | null;
  synopsis: string;
  posterUrl: string | null;
  director: string;
  cast: string[];
  genres: string[];
  episodes: MovieEntry[];
  seasonNumbers: number[];
  watchedCount: number;
  totalBytes: number;
  favorite: boolean;
  catalogStatus: CatalogStatus;
  catalogSource: string;
  franchise?: FranchiseType;
  latestAddedAt: number;
}

export interface DriveSource {
  id: string;
  name: string;
  kind: 'directory-handle' | 'folder-upload' | 'sample-list';
  movieCount: number;
  totalBytes: number;
  lastScannedAt: number;
}

export interface CatalogCandidate {
  id: string;
  title: string;
  originalTitle: string;
  year: number | null;
  synopsis: string;
  posterUrl: string | null;
  director: string;
  cast: string[];
  genres: string[];
  runtimeMinutes: number | null;
  source: string;
  imdbId?: string;
  franchise?: FranchiseType;
}

export interface ScannedSubtitleFile {
  relativePath: string;
  fileName: string;
  file?: File;
  fileHandle?: FileSystemFileHandle;
}

export interface ScannedVideoFile {
  id: string;
  driveId: string;
  driveName: string;
  relativePath: string;
  fileName: string;
  fileSizeBytes: number;
  lastModified: number;
  file?: File;
  fileHandle?: FileSystemFileHandle;
  subtitleFiles?: ScannedSubtitleFile[];
}
