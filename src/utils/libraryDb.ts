import type { DriveSource, MovieEntry } from '../types/movie';
import { isSubtitleFileName } from './subtitleUtils';

const DB_NAME = 'acervo_cine_db';
const DB_VERSION = 1;
const STORE_MOVIES = 'movies';
const STORE_DRIVES = 'drives';
const STORE_HANDLES = 'handles';
const PROGRESS_STORAGE_KEY = 'acervocine_playback_progress_v1';

export interface StoredPlaybackProgress {
  positionSeconds: number;
  durationSeconds: number;
  lastPlayedAt: number;
  watched?: boolean;
}

export function getStoredPlaybackProgressMap(): Record<string, StoredPlaybackProgress> {
  try {
    const raw = localStorage.getItem(PROGRESS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, StoredPlaybackProgress>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function savePlaybackProgressSnapshot(
  movieId: string,
  positionSeconds: number,
  durationSeconds: number,
  watched?: boolean
): void {
  try {
    const map = getStoredPlaybackProgressMap();
    map[movieId] = {
      positionSeconds: Math.max(0, positionSeconds),
      durationSeconds: Math.max(0, durationSeconds),
      lastPlayedAt: Date.now(),
      watched,
    };
    localStorage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota / private mode failures
  }
}

export function clearPlaybackProgressSnapshot(movieId: string): void {
  try {
    const map = getStoredPlaybackProgressMap();
    if (movieId in map) {
      delete map[movieId];
      localStorage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(map));
    }
  } catch {
    // Ignore storage failures
  }
}

// Ephemeral in-memory maps for File objects during the active session
const sessionFileMap = new Map<string, File>();
const sessionFileByPathMap = new Map<string, File>();
const sessionFileByNameSizeMap = new Map<string, File>();
const sessionFileByNameMap = new Map<string, File>();
const sessionSubtitleMap = new Map<string, File[]>();

export function normalizeRelativePathForDrive(relativePath: string, driveName?: string): string {
  const clean = relativePath.normalize('NFC').replace(/\\/g, '/').replace(/^\/+/, '');
  if (driveName) {
    const prefix = `${driveName.normalize('NFC')}/`;
    if (clean.toLowerCase().startsWith(prefix.toLowerCase())) {
      return clean.slice(prefix.length);
    }
  }
  return clean;
}

export function setSessionFile(
  movieId: string,
  file: File,
  meta?: { driveId?: string; driveName?: string; relativePath?: string }
): void {
  sessionFileMap.set(movieId, file);
  sessionFileByNameSizeMap.set(`${file.name.toLowerCase()}::${file.size}`, file);
  sessionFileByNameMap.set(file.name.toLowerCase(), file);
  if (meta?.driveId && meta?.relativePath) {
    const norm = normalizeRelativePathForDrive(meta.relativePath, meta.driveName).toLowerCase();
    sessionFileByPathMap.set(`${meta.driveId}::${norm}`, file);
  }
}

export function setSessionSubtitles(movieId: string, files: File[]): void {
  if (files.length === 0) return;
  sessionSubtitleMap.set(movieId, files);
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_MOVIES)) {
        db.createObjectStore(STORE_MOVIES, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_DRIVES)) {
        db.createObjectStore(STORE_DRIVES, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_HANDLES)) {
        db.createObjectStore(STORE_HANDLES);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txPromise<T>(
  storeName: string,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        const req = fn(store);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      })
  );
}

export async function getAllMovies(): Promise<MovieEntry[]> {
  return txPromise<MovieEntry[]>(STORE_MOVIES, 'readonly', (store) => store.getAll());
}

export async function saveMovie(movie: MovieEntry): Promise<void> {
  await txPromise(STORE_MOVIES, 'readwrite', (store) => store.put(movie));
}

export async function saveMoviesBatch(movies: MovieEntry[]): Promise<void> {
  if (movies.length === 0) return;
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_MOVIES, 'readwrite');
    const store = tx.objectStore(STORE_MOVIES);
    for (const movie of movies) {
      store.put(movie);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteMovie(movieId: string): Promise<void> {
  sessionFileMap.delete(movieId);
  sessionSubtitleMap.delete(movieId);
  await txPromise(STORE_MOVIES, 'readwrite', (store) => store.delete(movieId));
  await txPromise(STORE_HANDLES, 'readwrite', (store) => store.delete(`file:${movieId}`));
}

export async function deleteMoviesBatch(movieIds: string[]): Promise<void> {
  if (movieIds.length === 0) return;
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_MOVIES, STORE_HANDLES], 'readwrite');
    const movieStore = tx.objectStore(STORE_MOVIES);
    const handleStore = tx.objectStore(STORE_HANDLES);
    for (const id of movieIds) {
      sessionFileMap.delete(id);
      sessionSubtitleMap.delete(id);
      movieStore.delete(id);
      handleStore.delete(`file:${id}`);
      handleStore.delete(`subs:${id}`);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteMoviesByDrive(driveId: string): Promise<void> {
  const movies = await getAllMovies();
  const toDelete = movies.filter((m) => m.driveId === driveId);
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_MOVIES, STORE_HANDLES], 'readwrite');
    const movieStore = tx.objectStore(STORE_MOVIES);
    const handleStore = tx.objectStore(STORE_HANDLES);
    for (const movie of toDelete) {
      sessionFileMap.delete(movie.id);
      movieStore.delete(movie.id);
      handleStore.delete(`file:${movie.id}`);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getAllDrives(): Promise<DriveSource[]> {
  return txPromise<DriveSource[]>(STORE_DRIVES, 'readonly', (store) => store.getAll());
}

export async function saveDrive(drive: DriveSource): Promise<void> {
  await txPromise(STORE_DRIVES, 'readwrite', (store) => store.put(drive));
}

export async function deleteDrive(driveId: string): Promise<void> {
  await deleteMoviesByDrive(driveId);
  await txPromise(STORE_DRIVES, 'readwrite', (store) => store.delete(driveId));
  await txPromise(STORE_HANDLES, 'readwrite', (store) => store.delete(`dir:${driveId}`));
}

export async function saveDirectoryHandle(
  driveId: string,
  handle: FileSystemDirectoryHandle
): Promise<void> {
  await txPromise(STORE_HANDLES, 'readwrite', (store) => store.put(handle, `dir:${driveId}`));
}

export async function getDirectoryHandle(
  driveId: string
): Promise<FileSystemDirectoryHandle | undefined> {
  return txPromise<FileSystemDirectoryHandle | undefined>(STORE_HANDLES, 'readonly', (store) =>
    store.get(`dir:${driveId}`)
  );
}

export async function saveFileHandle(movieId: string, handle: FileSystemFileHandle): Promise<void> {
  await txPromise(STORE_HANDLES, 'readwrite', (store) => store.put(handle, `file:${movieId}`));
}

export async function getFileHandle(movieId: string): Promise<FileSystemFileHandle | undefined> {
  return txPromise<FileSystemFileHandle | undefined>(STORE_HANDLES, 'readonly', (store) =>
    store.get(`file:${movieId}`)
  );
}

export async function saveSubtitleHandles(
  movieId: string,
  handles: FileSystemFileHandle[]
): Promise<void> {
  if (handles.length === 0) return;
  await txPromise(STORE_HANDLES, 'readwrite', (store) => store.put(handles, `subs:${movieId}`));
}

async function resolveFileFromDirParts(
  dirHandle: FileSystemDirectoryHandle,
  parts: string[]
): Promise<FileSystemFileHandle | null> {
  if (parts.length === 0) return null;
  try {
    let currentDir = dirHandle;
    for (let i = 0; i < parts.length - 1; i++) {
      currentDir = await currentDir.getDirectoryHandle(parts[i]);
    }
    return await currentDir.getFileHandle(parts[parts.length - 1]);
  } catch {
    return null;
  }
}

async function findFileHandleByNameInDir(
  dirHandle: FileSystemDirectoryHandle,
  fileName: string,
  fileSizeBytes?: number,
  depth = 0
): Promise<FileSystemFileHandle | null> {
  if (depth > 5) return null;
  const targetLower = fileName.toLowerCase();
  const iterDir = dirHandle as unknown as {
    values: () => AsyncIterable<FileSystemHandle>;
  };

  try {
    for await (const entry of iterDir.values()) {
      if (entry.kind === 'file') {
        if (entry.name.toLowerCase() === targetLower) {
          const fh = entry as FileSystemFileHandle;
          if (!fileSizeBytes) return fh;
          const f = await fh.getFile();
          if (f.size === fileSizeBytes) return fh;
        }
      } else if (entry.kind === 'directory') {
        if (
          entry.name.startsWith('.') ||
          entry.name === '$RECYCLE.BIN' ||
          entry.name === 'System Volume Information'
        ) {
          continue;
        }
        const nested = await findFileHandleByNameInDir(
          entry as FileSystemDirectoryHandle,
          fileName,
          fileSizeBytes,
          depth + 1
        );
        if (nested) return nested;
      }
    }
  } catch {
    return null;
  }
  return null;
}

export async function getPlayableSubtitles(
  movieId: string,
  driveId?: string,
  relativePath?: string
): Promise<File[]> {
  const sessionSubs = sessionSubtitleMap.get(movieId);
  if (sessionSubs && sessionSubs.length > 0) return sessionSubs;

  try {
    const handles = await txPromise<FileSystemFileHandle[] | undefined>(
      STORE_HANDLES,
      'readonly',
      (store) => store.get(`subs:${movieId}`)
    );
    if (handles && handles.length > 0) {
      const files: File[] = [];
      for (const h of handles) {
        try {
          files.push(await h.getFile());
        } catch {
          // Ignore stale handle
        }
      }
      if (files.length > 0) {
        sessionSubtitleMap.set(movieId, files);
        return files;
      }
    }
  } catch {
    // Fall through to parent directory scan
  }

  if (driveId && relativePath) {
    try {
      const dirHandle = await getDirectoryHandle(driveId);
      if (!dirHandle) return [];
      const anyDir = dirHandle as unknown as {
        queryPermission?: (desc: { mode: 'read' }) => Promise<PermissionState>;
      };
      if (anyDir.queryPermission) {
        const perm = await anyDir.queryPermission({ mode: 'read' });
        if (perm !== 'granted') return [];
      }

      const norm = normalizeRelativePathForDrive(relativePath, dirHandle.name);
      const parts = norm.split('/').filter(Boolean);
      const videoName = (parts[parts.length - 1] || '').toLowerCase();
      const videoStem = videoName.replace(/\.[^.]+$/, '');
      let parentDir = dirHandle;
      for (let i = 0; i < parts.length - 1; i++) {
        parentDir = await parentDir.getDirectoryHandle(parts[i]);
      }

      const iterDir = parentDir as unknown as {
        values: () => AsyncIterable<FileSystemHandle>;
      };
      const found: File[] = [];
      for await (const entry of iterDir.values()) {
        if (entry.kind !== 'file' || !isSubtitleFileName(entry.name)) continue;
        const lower = entry.name.toLowerCase();
        const subStem = lower.replace(/\.[^.]+$/, '');
        if (subStem === videoStem || subStem.startsWith(`${videoStem}.`) || subStem.startsWith(`${videoStem} `)) {
          const f = await (entry as FileSystemFileHandle).getFile();
          found.push(f);
        }
      }
      if (found.length > 0) {
        sessionSubtitleMap.set(movieId, found);
      }
      return found;
    } catch {
      return [];
    }
  }

  return [];
}

export async function getPlayableFile(
  movieId: string,
  driveId?: string,
  relativePath?: string,
  driveName?: string,
  fileName?: string,
  fileSizeBytes?: number
): Promise<File | null> {
  const sessionFile = sessionFileMap.get(movieId);
  if (sessionFile) return sessionFile;

  if (driveId && relativePath) {
    const norm = normalizeRelativePathForDrive(relativePath, driveName).toLowerCase();
    const byPath = sessionFileByPathMap.get(`${driveId}::${norm}`);
    if (byPath) {
      sessionFileMap.set(movieId, byPath);
      return byPath;
    }
  }

  if (fileName && fileSizeBytes) {
    const byNameSize = sessionFileByNameSizeMap.get(`${fileName.toLowerCase()}::${fileSizeBytes}`);
    if (byNameSize) {
      sessionFileMap.set(movieId, byNameSize);
      return byNameSize;
    }
  }

  if (fileName) {
    const byName = sessionFileByNameMap.get(fileName.toLowerCase());
    if (byName) {
      sessionFileMap.set(movieId, byName);
      return byName;
    }
  }

  try {
    const handle = await getFileHandle(movieId);
    if (handle) {
      const anyHandle = handle as unknown as {
        queryPermission?: (desc: { mode: 'read' }) => Promise<PermissionState>;
        requestPermission?: (desc: { mode: 'read' }) => Promise<PermissionState>;
      };

      if (anyHandle.queryPermission && anyHandle.requestPermission) {
        let state = await anyHandle.queryPermission({ mode: 'read' });
        if (state !== 'granted') {
          state = await anyHandle.requestPermission({ mode: 'read' });
        }
        if (state === 'granted') {
          const file = await handle.getFile();
          setSessionFile(movieId, file, { driveId, driveName, relativePath });
          return file;
        }
      } else {
        const file = await handle.getFile();
        setSessionFile(movieId, file, { driveId, driveName, relativePath });
        return file;
      }
    }
  } catch {
    // Fall through to directory handle lookup
  }

  if (driveId && relativePath) {
    try {
      const dirHandle = await getDirectoryHandle(driveId);
      if (dirHandle) {
        const anyDir = dirHandle as unknown as {
          queryPermission?: (desc: { mode: 'read' }) => Promise<PermissionState>;
          requestPermission?: (desc: { mode: 'read' }) => Promise<PermissionState>;
        };
        if (anyDir.queryPermission && anyDir.requestPermission) {
          let state = await anyDir.queryPermission({ mode: 'read' });
          if (state !== 'granted') {
            state = await anyDir.requestPermission({ mode: 'read' });
          }
          if (state !== 'granted') return null;
        }

        const norm = normalizeRelativePathForDrive(relativePath, dirHandle.name);
        const normParts = norm.split('/').filter(Boolean);
        const rawParts = relativePath.replace(/\\/g, '/').split('/').filter(Boolean);

        let targetFileHandle =
          (await resolveFileFromDirParts(dirHandle, normParts)) ??
          (await resolveFileFromDirParts(dirHandle, rawParts));

        if (!targetFileHandle && rawParts.length > 1) {
          targetFileHandle = await resolveFileFromDirParts(dirHandle, rawParts.slice(1));
        }
        if (!targetFileHandle && fileName) {
          targetFileHandle = await findFileHandleByNameInDir(dirHandle, fileName, fileSizeBytes);
        }

        if (targetFileHandle) {
          await saveFileHandle(movieId, targetFileHandle);
          const file = await targetFileHandle.getFile();
          setSessionFile(movieId, file, { driveId, driveName, relativePath });
          return file;
        }
      }
    } catch {
      return null;
    }
  }

  return null;
}

export async function clearAllData(): Promise<void> {
  sessionFileMap.clear();
  sessionSubtitleMap.clear();
  try {
    localStorage.removeItem(PROGRESS_STORAGE_KEY);
  } catch {
    // Ignore
  }
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_MOVIES, STORE_DRIVES, STORE_HANDLES], 'readwrite');
    tx.objectStore(STORE_MOVIES).clear();
    tx.objectStore(STORE_DRIVES).clear();
    tx.objectStore(STORE_HANDLES).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
