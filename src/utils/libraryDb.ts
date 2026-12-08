import type { DriveSource, MovieEntry } from '../types/movie';
import { isSubtitleFileName } from './subtitleUtils';

const DB_NAME = 'acervo_cine_db';
const DB_VERSION = 1;
const STORE_MOVIES = 'movies';
const STORE_DRIVES = 'drives';
const STORE_HANDLES = 'handles';

// Ephemeral in-memory map for <input webkitdirectory> / Drag&Drop File objects during the active session
const sessionFileMap = new Map<string, File>();
const sessionSubtitleMap = new Map<string, File[]>();

export function setSessionFile(movieId: string, file: File): void {
  sessionFileMap.set(movieId, file);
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
  await txPromise(STORE_MOVIES, 'readwrite', (store) => store.delete(movieId));
  await txPromise(STORE_HANDLES, 'readwrite', (store) => store.delete(`file:${movieId}`));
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

      const parts = relativePath.split('/').filter(Boolean);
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
  relativePath?: string
): Promise<File | null> {
  const sessionFile = sessionFileMap.get(movieId);
  if (sessionFile) return sessionFile;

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
          sessionFileMap.set(movieId, file);
          return file;
        }
      } else {
        const file = await handle.getFile();
        sessionFileMap.set(movieId, file);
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

        const parts = relativePath.split('/').filter(Boolean);
        let currentDir = dirHandle;
        for (let i = 0; i < parts.length - 1; i++) {
          currentDir = await currentDir.getDirectoryHandle(parts[i]);
        }
        const targetFileHandle = await currentDir.getFileHandle(parts[parts.length - 1]);
        await saveFileHandle(movieId, targetFileHandle);
        const file = await targetFileHandle.getFile();
        sessionFileMap.set(movieId, file);
        return file;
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
