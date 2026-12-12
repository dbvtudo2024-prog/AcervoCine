import type { ScannedSubtitleFile, ScannedVideoFile } from '../types/movie';
import { isSampleOrExtraFile, isVideoFileName } from './filenameParser';
import { isSubtitleFileName } from './subtitleUtils';

function getParentFolder(relPath: string): string {
  const idx = relPath.lastIndexOf('/');
  return idx >= 0 ? relPath.slice(0, idx).toLowerCase() : '';
}

function getFileStem(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return (dot > 0 ? fileName.slice(0, dot) : fileName).toLowerCase();
}

function attachCompanionSubtitles(
  videos: ScannedVideoFile[],
  subtitles: ScannedSubtitleFile[]
): ScannedVideoFile[] {
  if (subtitles.length === 0 || videos.length === 0) return videos;

  const videosByFolder = new Map<string, ScannedVideoFile[]>();
  for (const vid of videos) {
    const folder = getParentFolder(vid.relativePath);
    const list = videosByFolder.get(folder);
    if (list) list.push(vid);
    else videosByFolder.set(folder, [vid]);
  }

  for (const sub of subtitles) {
    const subFolder = getParentFolder(sub.relativePath);
    const candidates = videosByFolder.get(subFolder);
    if (!candidates || candidates.length === 0) continue;

    if (candidates.length === 1) {
      candidates[0].subtitleFiles = [...(candidates[0].subtitleFiles ?? []), sub];
      continue;
    }

    const subStem = getFileStem(sub.fileName);
    for (const vid of candidates) {
      const vidStem = getFileStem(vid.fileName);
      if (subStem === vidStem || subStem.startsWith(`${vidStem}.`) || subStem.startsWith(`${vidStem} `)) {
        vid.subtitleFiles = [...(vid.subtitleFiles ?? []), sub];
      }
    }
  }

  return videos;
}

function makeDeterministicId(driveId: string, relativePath: string): string {
  const input = `${driveId}::${relativePath.toLowerCase()}`;
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `mov_${(hash >>> 0).toString(36)}`;
}

export function makeDriveId(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
  return `drv_${slug || 'disco'}`;
}

export async function scanDirectoryHandle(
  rootHandle: FileSystemDirectoryHandle,
  driveId: string,
  driveName: string,
  onFoundCount?: (count: number, currentFolder: string) => void
): Promise<ScannedVideoFile[]> {
  const results: ScannedVideoFile[] = [];
  const subtitles: ScannedSubtitleFile[] = [];

  async function walk(dirHandle: FileSystemDirectoryHandle, prefix: string): Promise<void> {
    const anyDir = dirHandle as unknown as {
      values: () => AsyncIterable<FileSystemHandle>;
    };

    for await (const entry of anyDir.values()) {
      const relPath = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.kind === 'directory') {
        if (
          entry.name.startsWith('.') ||
          entry.name === '$RECYCLE.BIN' ||
          entry.name === 'System Volume Information'
        ) {
          continue;
        }
        onFoundCount?.(results.length, relPath);
        try {
          await walk(entry as FileSystemDirectoryHandle, relPath);
        } catch {
          // Skip inaccessible subfolder without aborting the entire drive scan
        }
      } else if (entry.kind === 'file') {
        const fileHandle = entry as FileSystemFileHandle;
        if (isSubtitleFileName(entry.name)) {
          subtitles.push({
            relativePath: relPath,
            fileName: entry.name,
            fileHandle,
          });
          continue;
        }
        if (!isVideoFileName(entry.name)) {
          continue;
        }
        try {
          const file = await fileHandle.getFile();
          if (isSampleOrExtraFile(relPath, file.size)) {
            continue;
          }
          results.push({
            id: makeDeterministicId(driveId, relPath),
            driveId,
            driveName,
            relativePath: relPath,
            fileName: entry.name,
            fileSizeBytes: file.size,
            lastModified: file.lastModified,
            file,
            fileHandle,
          });
          onFoundCount?.(results.length, prefix || driveName);
        } catch {
          // Skip locked/unreadable file
        }
      }
    }
  }

  await walk(rootHandle, '');
  return attachCompanionSubtitles(results, subtitles);
}

export function scanFileList(fileList: FileList | File[]): {
  driveId: string;
  driveName: string;
  files: ScannedVideoFile[];
} {
  const arr = Array.from(fileList);
  const firstRel = (arr[0] as File & { webkitRelativePath?: string })?.webkitRelativePath || '';
  const rootFolder = firstRel.includes('/') ? firstRel.split('/')[0] : 'Pasta Selecionada';
  const driveId = makeDriveId(rootFolder);
  const rootPrefix = firstRel.includes('/') ? `${rootFolder}/` : '';

  const files: ScannedVideoFile[] = [];
  const subtitles: ScannedSubtitleFile[] = [];

  for (const file of arr) {
    const rawRel =
      (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    const relPath =
      rootPrefix && rawRel.startsWith(rootPrefix) ? rawRel.slice(rootPrefix.length) : rawRel;

    if (isSubtitleFileName(file.name)) {
      subtitles.push({
        relativePath: relPath,
        fileName: file.name,
        file,
      });
      continue;
    }
    if (!isVideoFileName(file.name) || isSampleOrExtraFile(relPath, file.size)) {
      continue;
    }
    files.push({
      id: makeDeterministicId(driveId, relPath),
      driveId,
      driveName: rootFolder,
      relativePath: relPath,
      fileName: file.name,
      fileSizeBytes: file.size,
      lastModified: file.lastModified,
      file,
    });
  }

  return { driveId, driveName: rootFolder, files: attachCompanionSubtitles(files, subtitles) };
}

function readAllEntries(
  reader: FileSystemDirectoryReader
): Promise<FileSystemEntry[]> {
  return new Promise((resolve) => {
    const collected: FileSystemEntry[] = [];
    const readNext = () => {
      reader.readEntries((batch) => {
        if (batch.length === 0) {
          resolve(collected);
        } else {
          collected.push(...batch);
          readNext();
        }
      });
    };
    readNext();
  });
}

export async function scanDataTransfer(dataTransfer: DataTransfer): Promise<{
  driveId: string;
  driveName: string;
  files: ScannedVideoFile[];
}> {
  const items = Array.from(dataTransfer.items || []);
  const entries = items
    .map((item) => item.webkitGetAsEntry?.() ?? null)
    .filter((entry): entry is FileSystemEntry => entry !== null);

  if (entries.length === 0) {
    return scanFileList(dataTransfer.files);
  }

  const singleRootDir = entries.length === 1 && entries[0].isDirectory;
  const rootName = singleRootDir ? entries[0].name : 'Arquivos Arrastados';
  const driveId = makeDriveId(rootName);
  const files: ScannedVideoFile[] = [];
  const subtitles: ScannedSubtitleFile[] = [];

  async function walkEntry(entry: FileSystemEntry, prefix: string, isRootDir = false): Promise<void> {
    const relPath = isRootDir ? '' : prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory) {
      const dirEntry = entry as FileSystemDirectoryEntry;
      const children = await readAllEntries(dirEntry.createReader());
      for (const child of children) {
        await walkEntry(child, relPath, false);
      }
    } else if (entry.isFile) {
      const fileEntry = entry as FileSystemFileEntry;
      if (isSubtitleFileName(entry.name)) {
        const file = await new Promise<File>((resolve, reject) =>
          fileEntry.file(resolve, reject)
        );
        subtitles.push({
          relativePath: relPath,
          fileName: entry.name,
          file,
        });
        return;
      }
      if (!isVideoFileName(entry.name)) return;
      const file = await new Promise<File>((resolve, reject) =>
        fileEntry.file(resolve, reject)
      );
      if (isSampleOrExtraFile(relPath, file.size)) return;
      files.push({
        id: makeDeterministicId(driveId, relPath),
        driveId,
        driveName: rootName,
        relativePath: relPath,
        fileName: entry.name,
        fileSizeBytes: file.size,
        lastModified: file.lastModified,
        file,
      });
    }
  }

  for (const entry of entries) {
    await walkEntry(entry, '', singleRootDir);
  }

  return { driveId, driveName: rootName, files: attachCompanionSubtitles(files, subtitles) };
}

export function createSampleDriveScan(): {
  driveId: string;
  driveName: string;
  files: ScannedVideoFile[];
} {
  const driveName = 'HD Externo D: (Exemplo)';
  const driveId = 'drv_exemplo_hd';
  const now = Date.now();

  const sampleList = [
    {
      relativePath: 'Ficção Científica/Interestelar (2014)/Interstellar.2014.2160p.4K.UHD.BluRay.x265.HDR.Dual.Audio.mkv',
      fileSizeBytes: 24_850_000_000,
    },
    {
      relativePath: 'Ficção Científica/Blade Runner 2049/Blade.Runner.2049.2017.1080p.BluRay.x264.DTS-HD.mkv',
      fileSizeBytes: 14_320_000_000,
    },
    {
      relativePath: 'Cinema Brasileiro/Cidade.de.Deus.2002.1080p.WEB-DL.DDP5.1.mp4',
      fileSizeBytes: 6_450_000_000,
    },
    {
      relativePath: 'Cinema Brasileiro/O.Auto.da.Compadecida.2000.1080p.Remux.mkv',
      fileSizeBytes: 9_120_000_000,
    },
    {
      relativePath: 'Suspense & Drama/Parasita.2019.1080p.BluRay.x265.Legendado.mkv',
      fileSizeBytes: 8_740_000_000,
    },
    {
      relativePath: 'Clássicos/O.Poderoso.Chefao.1972.2160p.4K.BluRay.x265.Dual.Audio.mkv',
      fileSizeBytes: 28_400_000_000,
    },
    {
      relativePath: 'Animação/A.Viagem.de.Chihiro.2001.1080p.BluRay.Dual.Audio.mkv',
      fileSizeBytes: 7_810_000_000,
    },
    {
      relativePath: 'Ação/Mad.Max.Fury.Road.2015.2160p.4K.UHD.Atmos.mkv',
      fileSizeBytes: 21_600_000_000,
    },
    {
      relativePath: 'Séries/Breaking Bad/Temporada 01/Breaking.Bad.S01E01.Piloto.1080p.BluRay.x265.mkv',
      fileSizeBytes: 2_350_000_000,
    },
    {
      relativePath: 'Séries/Breaking Bad/Temporada 01/Breaking.Bad.S01E02.O.Gato.no.Saco.1080p.BluRay.x265.mkv',
      fileSizeBytes: 2_140_000_000,
    },
    {
      relativePath: 'Séries/Breaking Bad/Temporada 02/Breaking.Bad.S02E01.Sete.Trinta.e.Sete.1080p.BluRay.x265.mkv',
      fileSizeBytes: 2_210_000_000,
    },
    {
      relativePath: 'Séries/The Last of Us/The.Last.of.Us.S01E01.Quando.Estiver.Perdido.na.Escuridao.2160p.WEB-DL.mkv',
      fileSizeBytes: 4_820_000_000,
    },
    {
      relativePath: 'Séries/The Last of Us/The.Last.of.Us.S01E02.Infectados.2160p.WEB-DL.mkv',
      fileSizeBytes: 4_190_000_000,
    },
  ];

  const files: ScannedVideoFile[] = sampleList.map((item, idx) => {
    const fileName = item.relativePath.split('/').pop() ?? item.relativePath;
    return {
      id: makeDeterministicId(driveId, item.relativePath),
      driveId,
      driveName,
      relativePath: item.relativePath,
      fileName,
      fileSizeBytes: item.fileSizeBytes,
      lastModified: now - idx * 86_400_000,
    };
  });

  return { driveId, driveName, files };
}
