export const SUBTITLE_EXTENSIONS = new Set(['srt', 'vtt', 'ass', 'ssa']);

export interface LoadedSubtitleTrack {
  id: string;
  label: string;
  language: string;
  vttUrl: string;
}

export interface EmbeddedTrackInfo {
  trackNumber: number;
  kind: 'video' | 'audio' | 'subtitle';
  codecId: string;
  language: string;
  name: string;
}

export function isSubtitleFileName(fileName: string): boolean {
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
  return SUBTITLE_EXTENSIONS.has(ext);
}

export function inferSubtitleMeta(fileName: string): { label: string; language: string } {
  const lower = fileName.toLowerCase();
  if (/\b(pt[-_.]?br|portugues|portuguese|por|bra|dub)\b/.test(lower)) {
    return { label: 'Português (BR)', language: 'pt-BR' };
  }
  if (/\b(eng|english|ing|en)\b/.test(lower)) {
    return { label: 'Inglês', language: 'en' };
  }
  if (/\b(spa|esp|espanhol|spanish|es)\b/.test(lower)) {
    return { label: 'Espanhol', language: 'es' };
  }
  const cleanName = fileName.replace(/\.[^.]+$/, '');
  return { label: cleanName.slice(0, 32) || 'Legenda', language: 'pt-BR' };
}

async function readSubtitleTextSmart(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  try {
    const utf8 = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    return utf8.replace(/^\uFEFF/, '');
  } catch {
    return new TextDecoder('windows-1252').decode(buffer).replace(/^\uFEFF/, '');
  }
}

function srtToVtt(srtText: string): string {
  const normalized = srtText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  const blocks = normalized.split(/\n{2,}/);
  const vttBlocks: string[] = ['WEBVTT\n'];

  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trimEnd());
    if (lines.length === 0) continue;

    let timeIdx = 0;
    if (/^\d+$/.test(lines[0].trim()) && lines.length > 1) {
      timeIdx = 1;
    }

    const timeLine = lines[timeIdx];
    if (!timeLine || !timeLine.includes('-->')) continue;

    const cleanTime = timeLine
      .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')
      .replace(/(\d{2}:\d{2}),(\d{3})/g, '00:$1.$2');

    const textLines = lines
      .slice(timeIdx + 1)
      .map((line) => line.replace(/\{\\[^}]*\}/g, '').trim())
      .filter(Boolean);

    if (textLines.length > 0) {
      vttBlocks.push(`${cleanTime}\n${textLines.join('\n')}`);
    }
  }

  return `${vttBlocks.join('\n\n')}\n`;
}

function assTimeToVtt(assTime: string): string {
  const match = assTime.trim().match(/^(\d+):(\d{2}):(\d{2})\.(\d{1,3})$/);
  if (!match) return '00:00:00.000';
  const hh = match[1].padStart(2, '0');
  const mm = match[2];
  const ss = match[3];
  const ms = match[4].length === 2 ? `${match[4]}0` : match[4].padEnd(3, '0').slice(0, 3);
  return `${hh}:${mm}:${ss}.${ms}`;
}

function assToVtt(assText: string): string {
  const lines = assText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const cues: string[] = ['WEBVTT\n'];
  let textFieldIndex = 9;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.toLowerCase().startsWith('format:')) {
      const cols = line
        .slice(7)
        .split(',')
        .map((c) => c.trim().toLowerCase());
      const idx = cols.indexOf('text');
      if (idx >= 0) textFieldIndex = idx;
      continue;
    }

    if (!line.startsWith('Dialogue:')) continue;
    const payload = line.slice(9).trim();
    const parts = payload.split(',');
    if (parts.length <= textFieldIndex) continue;

    const start = assTimeToVtt(parts[1] ?? '');
    const end = assTimeToVtt(parts[2] ?? '');
    const rawText = parts.slice(textFieldIndex).join(',');
    const cleanText = rawText
      .replace(/\{[^}]*\}/g, '')
      .replace(/\\N/gi, '\n')
      .replace(/\\h/g, ' ')
      .trim();

    if (cleanText) {
      cues.push(`${start} --> ${end}\n${cleanText}`);
    }
  }

  return `${cues.join('\n\n')}\n`;
}

export async function createSubtitleVttUrl(file: File): Promise<string> {
  const text = await readSubtitleTextSmart(file);
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  let vttContent = text;
  if (ext === 'srt') {
    vttContent = srtToVtt(text);
  } else if (ext === 'ass' || ext === 'ssa') {
    vttContent = assToVtt(text);
  } else if (!text.trimStart().startsWith('WEBVTT')) {
    vttContent = `WEBVTT\n\n${text}`;
  }
  const blob = new Blob([vttContent], { type: 'text/vtt;charset=utf-8' });
  return URL.createObjectURL(blob);
}

export function formatTrackLanguage(lang: string): string {
  const lower = lang.trim().toLowerCase();
  if (!lower || lower === 'und') return 'Desconhecido';
  if (lower === 'por' || lower === 'pt' || lower === 'pt-br' || lower === 'pob') {
    return 'Português';
  }
  if (lower === 'eng' || lower === 'en' || lower === 'en-us') {
    return 'Inglês';
  }
  if (lower === 'spa' || lower === 'es') {
    return 'Espanhol';
  }
  if (lower === 'jpn' || lower === 'ja') {
    return 'Japonês';
  }
  if (lower === 'fre' || lower === 'fra' || lower === 'fr') {
    return 'Francês';
  }
  return lang.toUpperCase();
}

// Fast EBML/Matroska header parser (reads only first 2 MB) to inspect embedded audio & subtitle tracks
function readEbmlId(bytes: Uint8Array, offset: number): { id: number; length: number } | null {
  if (offset >= bytes.length) return null;
  const first = bytes[offset];
  if (first === 0) return null;
  let mask = 0x80;
  let len = 1;
  while (len <= 4 && (first & mask) === 0) {
    mask >>= 1;
    len++;
  }
  if (len > 4 || offset + len > bytes.length) return null;
  let id = 0;
  for (let i = 0; i < len; i++) {
    id = (id << 8) | bytes[offset + i];
  }
  return { id: id >>> 0, length: len };
}

function readEbmlSize(bytes: Uint8Array, offset: number): { size: number; length: number } | null {
  if (offset >= bytes.length) return null;
  const first = bytes[offset];
  if (first === 0) return null;
  let mask = 0x80;
  let len = 1;
  while (len <= 8 && (first & mask) === 0) {
    mask >>= 1;
    len++;
  }
  if (len > 8 || offset + len > bytes.length) return null;
  let size = first & (mask - 1);
  for (let i = 1; i < len; i++) {
    size = size * 256 + bytes[offset + i];
  }
  return { size, length: len };
}

function readUint(bytes: Uint8Array, start: number, len: number): number {
  let val = 0;
  for (let i = 0; i < len && start + i < bytes.length; i++) {
    val = val * 256 + bytes[start + i];
  }
  return val;
}

function readAscii(bytes: Uint8Array, start: number, len: number): string {
  return new TextDecoder('utf-8')
    .decode(bytes.subarray(start, start + len))
    .replace(/\0+$/, '')
    .trim();
}

export async function inspectMkvTracks(file: File): Promise<EmbeddedTrackInfo[]> {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (ext !== 'mkv' && ext !== 'webm') return [];

  try {
    const sliceLen = Math.min(file.size, 2 * 1024 * 1024);
    const bytes = new Uint8Array(await file.slice(0, sliceLen).arrayBuffer());
    if (bytes.length < 16) return [];
    // Verify EBML magic bytes 0x1A45DFA3
    if (bytes[0] !== 0x1a || bytes[1] !== 0x45 || bytes[2] !== 0xdf || bytes[3] !== 0xa3) {
      return [];
    }

    // Locate Tracks element ID (0x1654AE6B) within top-level Segment
    let tracksStart = -1;
    let tracksEnd = -1;
    let pos = 0;

    while (pos < bytes.length - 8) {
      const idInfo = readEbmlId(bytes, pos);
      if (!idInfo) {
        pos++;
        continue;
      }
      const sizeInfo = readEbmlSize(bytes, pos + idInfo.length);
      if (!sizeInfo) break;
      const dataStart = pos + idInfo.length + sizeInfo.length;

      // Container elements to descend into: EBML (0x1A45DFA3) skip, Segment (0x18538067) descend
      if (idInfo.id === 0x18538067) {
        pos = dataStart;
        continue;
      }
      if (idInfo.id === 0x1654ae6b) {
        tracksStart = dataStart;
        tracksEnd = Math.min(bytes.length, dataStart + sizeInfo.size);
        break;
      }
      if (sizeInfo.size < 0 || dataStart + sizeInfo.size > bytes.length * 4) {
        pos = dataStart;
      } else {
        pos = dataStart + sizeInfo.size;
      }
    }

    if (tracksStart < 0) return [];

    const results: EmbeddedTrackInfo[] = [];
    let tPos = tracksStart;
    while (tPos < tracksEnd - 4) {
      const idInfo = readEbmlId(bytes, tPos);
      if (!idInfo) break;
      const sizeInfo = readEbmlSize(bytes, tPos + idInfo.length);
      if (!sizeInfo) break;
      const entryStart = tPos + idInfo.length + sizeInfo.length;
      const entryEnd = Math.min(tracksEnd, entryStart + sizeInfo.size);

      if (idInfo.id === 0xae) {
        let trackNumber = results.length + 1;
        let trackType = 0;
        let codecId = '';
        let language = 'und';
        let name = '';

        let cPos = entryStart;
        while (cPos < entryEnd - 2) {
          const cid = readEbmlId(bytes, cPos);
          if (!cid) break;
          const csize = readEbmlSize(bytes, cPos + cid.length);
          if (!csize) break;
          const valStart = cPos + cid.length + csize.length;
          const valLen = Math.min(csize.size, entryEnd - valStart);

          if (cid.id === 0xd7) trackNumber = readUint(bytes, valStart, valLen);
          else if (cid.id === 0x83) trackType = readUint(bytes, valStart, valLen);
          else if (cid.id === 0x86) codecId = readAscii(bytes, valStart, valLen);
          else if (cid.id === 0x22b59c && language === 'und') language = readAscii(bytes, valStart, valLen);
          else if (cid.id === 0x22b59d) language = readAscii(bytes, valStart, valLen);
          else if (cid.id === 0x536e) name = readAscii(bytes, valStart, valLen);

          cPos = valStart + valLen;
        }

        if (trackType === 1 || trackType === 2 || trackType === 17) {
          results.push({
            trackNumber,
            kind: trackType === 1 ? 'video' : trackType === 2 ? 'audio' : 'subtitle',
            codecId,
            language: language || 'und',
            name,
          });
        }
      }

      tPos = entryEnd;
    }

    return results;
  } catch {
    return [];
  }
}
