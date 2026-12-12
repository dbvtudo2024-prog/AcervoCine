import type { FranchiseType, MediaType } from '../types/movie';

export interface ParsedMovieInfo {
  mediaType: MediaType;
  parsedTitle: string;
  parsedYear: number | null;
  seasonNumber: number | null;
  episodeNumber: number | null;
  episodeTitle: string;
  resolution: string | null;
  codec: string | null;
  sourceType: string | null;
  audioInfo: string | null;
  extension: string;
}

export const VIDEO_EXTENSIONS = new Set([
  'mp4',
  'mkv',
  'avi',
  'mov',
  'm4v',
  'wmv',
  'webm',
  'ts',
  'm2ts',
  'mts',
  'mpg',
  'mpeg',
  'm2v',
  'flv',
  'f4v',
  'vob',
  'ogv',
  'ogm',
  'divx',
  'rmvb',
  '3gp',
  '3g2',
  'asf',
  'wtv',
  'dat',
]);

const GENERIC_FILENAMES = new Set([
  'movie',
  'filme',
  'film',
  'video',
  'main',
  'feature',
  'cd1',
  'cd2',
  'disc1',
  'disc2',
  'part1',
  'part2',
  'video_ts',
]);

const RELEASE_STOP_TOKENS =
  /\b(2160p|1080p|720p|480p|4k|uhd|fhd|hd|hdr|hdr10|hdr10\+|dolby[\s._-]?vision|dv|bluray|blu[\s._-]?ray|bdrip|brrip|web[\s._-]?dl|webrip|web|hdrip|dvdrip|hdtv|remux|proper|repack|extended|unrated|directors?[\s._-]?cut|theatrical|imax|10bit|8bit|x265|h\.?265|hevc|x264|h\.?264|av1|xvid|divx|aac|ac3|eac3|ddp?5\.?1|dts(?:-hd)?|truehd|atmos|dual[\s._-]?audio|dual|dublado|dub|legendado|leg|nacional|pt[\s._-]?br|portugues|eng|multi|completo|completa|franquia)\b/i;

export function isVideoFileName(fileName: string): boolean {
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
  return VIDEO_EXTENSIONS.has(ext);
}

export function isSampleOrExtraFile(relativePath: string, fileSizeBytes?: number): boolean {
  const lower = relativePath.toLowerCase();
  const base = lower.split('/').pop() ?? lower;
  const isSmallOrUnknown = fileSizeBytes === undefined || fileSizeBytes < 250_000_000;
  if (!isSmallOrUnknown) return false;
  return (
    /\bsample\b/.test(base) ||
    /\/samples?\//.test(lower) ||
    /\/extras?\//.test(lower) ||
    /\btrailer\b/.test(base)
  );
}

export function makeSeriesKey(title: string): string {
  const normalized = title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
  return `ser_${normalized || 'serie'}`;
}

function cleanTrailingReleaseTokens(input: string): string {
  let working = input
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\((?:dublado|legendado|dual[\s._-]?audio|nacional|completo|completa|franquia|1080p|720p|2160p|4k|hd|bluray|web-dl)\)/gi, ' ')
    .replace(/[._]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const stopMatch = working.match(RELEASE_STOP_TOKENS);
  if (stopMatch && typeof stopMatch.index === 'number' && stopMatch.index > 1) {
    working = working.slice(0, stopMatch.index).trim();
  }

  return working
    .replace(/\(\s*\)/g, '')
    .replace(/[-–—:\s]+$/g, '')
    .replace(/^[-–—:\s]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseMovieFilename(fileName: string, relativePath = ''): ParsedMovieInfo {
  const dotIndex = fileName.lastIndexOf('.');
  const extension = dotIndex > 0 ? fileName.slice(dotIndex + 1).toUpperCase() : 'VIDEO';
  let rawBase = dotIndex > 0 ? fileName.slice(0, dotIndex) : fileName;

  const pathSegments = relativePath.split('/').filter(Boolean);
  const parentFolder = pathSegments.length >= 2 ? pathSegments[pathSegments.length - 2] : '';
  const grandParentFolder = pathSegments.length >= 3 ? pathSegments[pathSegments.length - 3] : '';

  // Check if filename is generic (e.g., "filme.mkv", "cd1.avi") and fall back to parent folder name
  const normalizedBase = rawBase.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (GENERIC_FILENAMES.has(normalizedBase) && parentFolder) {
    rawBase = parentFolder;
  }

  const combinedMetaSource = `${fileName} ${relativePath}`;

  // Resolution
  let resolution: string | null = null;
  if (/\b(2160p|4k|uhd)\b/i.test(combinedMetaSource)) resolution = '4K UHD';
  else if (/\b1080p\b/i.test(combinedMetaSource)) resolution = '1080p';
  else if (/\b720p\b/i.test(combinedMetaSource)) resolution = '720p';
  else if (/\b(480p|sd)\b/i.test(combinedMetaSource)) resolution = '480p';

  // Codec
  let codec: string | null = null;
  if (/\b(x265|h\.?265|hevc)\b/i.test(combinedMetaSource)) codec = 'HEVC / x265';
  else if (/\b(x264|h\.?264|avc)\b/i.test(combinedMetaSource)) codec = 'H.264 / x264';
  else if (/\bav1\b/i.test(combinedMetaSource)) codec = 'AV1';
  else if (/\b(xvid|divx)\b/i.test(combinedMetaSource)) codec = 'XviD';

  // Source type
  let sourceType: string | null = null;
  if (/\bremux\b/i.test(combinedMetaSource)) sourceType = 'Remux';
  else if (/\b(bluray|blu[\s._-]?ray|bdrip|brrip)\b/i.test(combinedMetaSource)) sourceType = 'Blu-Ray';
  else if (/\bweb[\s._-]?dl\b/i.test(combinedMetaSource)) sourceType = 'WEB-DL';
  else if (/\bwebrip\b/i.test(combinedMetaSource)) sourceType = 'WEBRip';
  else if (/\bdvdrip\b/i.test(combinedMetaSource)) sourceType = 'DVDRip';
  else if (/\bhdrip\b/i.test(combinedMetaSource)) sourceType = 'HDRip';

  // Audio info
  let audioInfo: string | null = null;
  if (/\bdual[\s._-]?audio\b/i.test(combinedMetaSource)) audioInfo = 'Dual Áudio';
  else if (/\bdublado\b/i.test(combinedMetaSource)) audioInfo = 'Dublado';
  else if (/\blegendado\b/i.test(combinedMetaSource)) audioInfo = 'Legendado';
  else if (/\batmos\b/i.test(combinedMetaSource)) audioInfo = 'Dolby Atmos';
  else if (/\bdts[\s._-]?hd\b/i.test(combinedMetaSource)) audioInfo = 'DTS-HD';
  else if (/\b(5\.1|ddp?5\.?1)\b/i.test(combinedMetaSource)) audioInfo = '5.1 Surround';

  // Detect TV Series / Episode patterns: S01E02, T01E02, 1x02, Season X Episode Y, Ep 05
  let mediaType: MediaType = 'movie';
  let seasonNumber: number | null = null;
  let episodeNumber: number | null = null;
  let episodeTitle = '';

  const spacedBase = rawBase.replace(/\[[^\]]*\]/g, ' ').replace(/[._]/g, ' ').replace(/\s+/g, ' ').trim();

  // Pattern 1: S01E02 or T01E02 or S01 E02
  const seMatch = spacedBase.match(/\b[ST](\d{1,2})\s*[-–.]?\s*E(?:P)?(\d{1,3})\b/i);
  // Pattern 2: 1x02 (ignore video aspect ratios such as 16x9, 4x3, 21x9)
  const rawXMatch = !seMatch ? spacedBase.match(/\b(\d{1,2})x(\d{1,3})\b/i) : null;
  const xMatch =
    rawXMatch && !/^(?:16x9|4x3|21x9)$/i.test(rawXMatch[0]) ? rawXMatch : null;
  // Pattern 3: Folder is "Season 1" / "Temporada 02" and filename has E01 / Ep 01 / Episodio 01
  const folderSeasonMatch = parentFolder.match(
    /\b(?:season|temporada|temp|s)\s*0*(\d{1,2})\b/i
  );
  const fileEpOnlyMatch =
    !seMatch && !xMatch
      ? folderSeasonMatch
        ? spacedBase.match(/\b(?:ep(?:is[oó]dio)?|e)\s*0*(\d{1,3})\b/i)
        : spacedBase.match(/\b(?:ep(?:is[oó]dio)?\s*|e(?=\d{2,3}\b))0*(\d{1,3})\b/i)
      : null;

  let workingForTitle = spacedBase;

  if (seMatch && typeof seMatch.index === 'number') {
    mediaType = 'series';
    seasonNumber = Number(seMatch[1]);
    episodeNumber = Number(seMatch[2]);
    const before = spacedBase.slice(0, seMatch.index).trim();
    const after = spacedBase.slice(seMatch.index + seMatch[0].length).trim();
    episodeTitle = cleanTrailingReleaseTokens(after);
    workingForTitle = before;
  } else if (xMatch && typeof xMatch.index === 'number') {
    mediaType = 'series';
    seasonNumber = Number(xMatch[1]);
    episodeNumber = Number(xMatch[2]);
    const before = spacedBase.slice(0, xMatch.index).trim();
    const after = spacedBase.slice(xMatch.index + xMatch[0].length).trim();
    episodeTitle = cleanTrailingReleaseTokens(after);
    workingForTitle = before;
  } else if (folderSeasonMatch || fileEpOnlyMatch) {
    mediaType = 'series';
    seasonNumber = folderSeasonMatch ? Number(folderSeasonMatch[1]) : 1;
    if (fileEpOnlyMatch && typeof fileEpOnlyMatch.index === 'number') {
      episodeNumber = Number(fileEpOnlyMatch[1]);
      const before = spacedBase.slice(0, fileEpOnlyMatch.index).trim();
      const after = spacedBase.slice(fileEpOnlyMatch.index + fileEpOnlyMatch[0].length).trim();
      episodeTitle = cleanTrailingReleaseTokens(after);
      workingForTitle = before;
    } else {
      // Check if filename starts with a number like "01 - Pilot"
      const numStart = spacedBase.match(/^0*(\d{1,3})\s*[-–.]\s*(.+)$/);
      if (numStart) {
        episodeNumber = Number(numStart[1]);
        episodeTitle = cleanTrailingReleaseTokens(numStart[2]);
        workingForTitle = '';
      }
    }
  }

  // Fallback series name from folder hierarchy if filename started with S01E01 or Ep01
  if (mediaType === 'series' && !workingForTitle) {
    if (folderSeasonMatch && grandParentFolder) {
      workingForTitle = grandParentFolder.replace(/[._]/g, ' ');
    } else if (parentFolder && !/^(?:series?|tv|shows?)$/i.test(parentFolder.trim())) {
      workingForTitle = parentFolder.replace(/[._]/g, ' ');
    }
  }

  // Extract year (preferring year in parentheses or 1920..2030 not at the very beginning like "2001: A Space Odyssey")
  let parsedYear: number | null = null;
  const yearMatches = [...workingForTitle.matchAll(/\b((?:19|20)\d{2})\b/g)];
  if (yearMatches.length > 0) {
    for (let i = yearMatches.length - 1; i >= 0; i--) {
      const candidateYear = Number(yearMatches[i][1]);
      if (candidateYear >= 1920 && candidateYear <= new Date().getFullYear() + 2) {
        const matchIndex = yearMatches[i].index ?? 0;
        if (matchIndex > 0) {
          parsedYear = candidateYear;
          workingForTitle = workingForTitle.slice(0, matchIndex).trim();
          break;
        }
      }
    }
  }

  const parsedTitle =
    cleanTrailingReleaseTokens(workingForTitle) ||
    rawBase.replace(/[._]/g, ' ').trim();

  if (mediaType === 'series' && !episodeTitle && episodeNumber !== null) {
    episodeTitle = `Episódio ${String(episodeNumber).padStart(2, '0')}`;
  }

  return {
    mediaType,
    parsedTitle,
    parsedYear,
    seasonNumber,
    episodeNumber,
    episodeTitle,
    resolution,
    codec,
    sourceType,
    audioInfo,
    extension,
  };
}

export function formatEpisodeCode(season: number | null, episode: number | null): string {
  const s = season !== null ? `T${String(season).padStart(2, '0')}` : 'T01';
  const e = episode !== null ? `E${String(episode).padStart(2, '0')}` : 'E01';
  return `${s}${e}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let value = bytes;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx++;
  }
  return `${value >= 100 || idx <= 1 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}

export function formatRuntime(minutes: number | null): string {
  if (!minutes || minutes <= 0) return '';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h}h` : `${h}h ${m}min`;
}

const NON_DCU_EXCLUSION_PATTERN =
  /\b(coringa|joker|cavaleiro\s+das\s+trevas|dark\s+knight|batman\s+begins|the\s+batman|batman\s+o\s+retorno|batman\s+returns|batman\s+eternamente|batman\s+forever|batman\s*(?:&|e)\s*robin|superman\s+o\s+retorno|superman\s+returns|superman\s*(?:&|and|e)\s*lois|lanterna\s+verde|green\s+lantern|mulher[- ]gato|catwoman|constantine|watchmen|v\s+de\s+vingan[cç]a|v\s+for\s+vendetta|jonah\s+hex|super[- ]?pets|lego\s+batman|smallville|gotham|arrow|titans|tit[aã]s|doom\s+patrol|patrulha\s+do\s+destino|pinguim|the\s+penguin)\b/i;

const NON_MCU_EXCLUSION_PATTERN =
  /\b(venom|morbius|madame\s+(?:teia|web)|kraven|espetacular\s+homem[- ]aranha|amazing\s+spider[- ]?man|aranhaverso|spider[- ]?verse|x[- ]?men|\blogan\b|origens\s+wolverine|wolverine\s+imortal|novos\s+mutantes|new\s+mutants|motoqueiro\s+fantasma|ghost\s+rider|elektra|legion|the\s+gifted)\b/i;

const DCU_TITLE_PATTERN =
  /\b(homem\s+de\s+a[cç]o|man\s+of\s+steel|batman\s+v(?:s)?\.?\s+superman|origem\s+da\s+justi[cç]a|dawn\s+of\s+justice|esquadr[aã]o\s+suicida|suicide\s+squad|mulher[- ]maravilha|wonder\s+woman|liga\s+da\s+justi[cç]a|justice\s+league|aquaman|shazam|aves\s+de\s+rapina|birds\s+of\s+prey|ad[aã]o\s+negro|black\s+adam|the\s+flash|besouro\s+azul|blue\s+beetle|mulher\s+do\s+amanh[aã]|woman\s+of\s+tomorrow|clayface|cara[- ]de[- ]barro|pacificador|peacemaker|comando\s+das\s+criaturas|creature\s+commandos)\b/i;

const DCU_SYNOPSIS_PATTERN =
  /\b(dcu|dceu|dc\s*studios|universo\s+estendido\s+dc|universo\s+dc)\b/i;

const MCU_TITLE_PATTERN =
  /\b(homem\s+de\s+ferro|iron\s+man|incr[ií]vel\s+hulk|incredible\s+hulk|\bthor\b|capit[aã]o\s+am[eé]rica|captain\s+america|vingadores|avengers|o\s+primeiro\s+vingador|first\s+avenger|soldado\s+invernal|winter\s+soldier|era\s+de\s+ultron|age\s+of\s+ultron|guerra\s+infinita|infinity\s+war|avengers\s+endgame|mundo\s+sombrio|dark\s+world|multiverso\s+da\s+loucura|multiverse\s+of\s+madness|amor\s+e\s+trov[aã]o|love\s+and\s+thunder|doutor\s+destino|doomsday|guardi[oõ]es\s+da\s+gal[aá]xia|guardians\s+of\s+the\s+galaxy|homem[- ]formiga|ant[- ]?man|quantumania|(?:dr\.?|doutor|doctor)\s+estranho|doctor\s+strange|homem[- ]aranha.*(?:de\s+volta|longe\s+de\s+casa|sem\s+volta|um\s+novo\s+dia)|spider[- ]?man.*(?:homecoming|far\s+from\s+home|no\s+way\s+home|brand\s+new\s+day)|pantera\s+negra|black\s+panther|wakanda\s+(?:para\s+sempre|forever)|capit[aã]\s+marvel|captain\s+marvel|as\s+marvels|the\s+marvels|vi[uú]va\s+negra|black\s+widow|shang[- ]?chi|lenda\s+dos\s+dez\s+an[eé]is|legend\s+of\s+the\s+ten\s+rings|eternos|eternals|deadpool\s*(?:(?:&|e|and|vs\.?)\s*wolverine|\b3\b)|thunderbolts|os\s+novos\s+vingadores|the\s+new\s+avengers|lobisomem\s+na\s+noite|werewolf\s+by\s+night|quarteto\s+fant[aá]stico.*primeiros\s+passos|fantastic\s+four.*first\s+steps)\b/i;

const MCU_SERIES_TITLE_PATTERN =
  /\b(wandavision|wanda\s+vision|falc[aã]o\s+e\s+o\s+soldado\s+invernal|falcon\s+and\s+the\s+winter\s+soldier|\bloki\b|what\s+if|gavi[aã]o\s+arqueiro|hawkeye|cavaleiro\s+da\s+lua|moon\s+knight|ms\.?\s+marvel|eu\s+sou\s+groot|i\s+am\s+groot|mulher[- ]hulk|she[- ]?hulk|invas[aã]o\s+secreta|secret\s+invasion|x[- ]?men\s*'?97|agatha\s+(?:desde\s+sempre|all\s+along)|seu\s+amig[aã]o\s+da\s+vizinhan[cç]a|friendly\s+neighborhood\s+spider[- ]?man|demolidor\s*:?\s*renascido|daredevil\s*:?\s*born\s+again|cora[cç][aã]o\s+de\s+ferro|ironheart|olhos\s+de\s+wakanda|eyes\s+of\s+wakanda|marvel\s+zombies|wonder\s+man|vision\s*quest|(?:agents?\s+of|agentes?\s+da)\s+s\s*h\s*i\s*e\s*l\s*d|agent(?:e)?\s+carter|jessica\s+jones|luke\s+cage|punho\s+de\s+ferro|iron\s+fist|os\s+defensores|the\s+defenders|inumanos|inhumans|manto\s+e\s+adaga|cloak\s*(?:&|e|and)\s*dagger|helstrom)\b/i;

const MCU_SYNOPSIS_PATTERN =
  /\b(mcu|marvel\s*studios|universo\s+cinematogr[aá]fico\s+marvel|universo\s+cinematogr[aá]fico\s+da\s+marvel)\b/i;

const MCU_SPIDERMAN_YEARS = new Set([2017, 2019, 2021, 2026, 2027]);

export function detectFranchise(input: {
  title?: string;
  originalTitle?: string;
  fileName?: string;
  relativePath?: string;
  synopsis?: string;
  year?: number | null;
  mediaType?: MediaType;
}): FranchiseType {
  const stripAccents = (v: string) =>
    v.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

  const titleOnly = stripAccents(
    [input.title || '', input.originalTitle || '', input.fileName || '']
      .join(' ')
      .replace(/[._]/g, ' ')
  );

  const titleAndPath = stripAccents(
    [titleOnly, input.relativePath || '']
      .join(' ')
      .replace(/[._]/g, ' ')
  );

  const synopsis = stripAccents(input.synopsis || '');
  const year = input.year ?? null;
  const mediaType = input.mediaType ?? 'movie';

  // Explicit folder/name universe tags take priority
  if (/\b(dcu|dceu|dc\s*studios)\b/i.test(titleAndPath)) return 'dc';
  if (/\b(mcu|marvel\s*studios)\b/i.test(titleAndPath)) return 'marvel';

  // Explicit MCU exceptions that overlap with Fox/Netflix franchise names
  if (/\bx[- ]?men\s*'?97\b/i.test(titleOnly)) return 'marvel';
  if (/\b(demolidor\s*:?\s*renascido|daredevil\s*:?\s*born\s+again)\b/i.test(titleOnly)) {
    return 'marvel';
  }
  if (mediaType === 'series' && /\b(demolidor|daredevil|justiceiro|punisher)\b/i.test(titleOnly)) {
    return 'marvel';
  }
  if (/\b(demolidor|daredevil)\b/i.test(titleOnly)) {
    return year && year >= 2015 ? 'marvel' : null;
  }
  if (/\b(justiceiro|punisher)\b/i.test(titleOnly)) {
    return year && year >= 2017 ? 'marvel' : null;
  }

  // Reject standalone / Sony / Fox / Elseworlds films & non-MCU/non-DCU series
  if (NON_DCU_EXCLUSION_PATTERN.test(titleOnly)) return null;
  if (NON_MCU_EXCLUSION_PATTERN.test(titleOnly)) return null;
  if (/\bblade\b/i.test(titleOnly) && (!year || year < 2025)) return null;

  // Reject pre-MCU Captain America (1979/1990), Avengers (1998), pre-MCU Fantastic Four (< 2025)
  if (
    /\b(capit[aã]o\s+am[eé]rica|captain\s+america|vingadores|avengers)\b/i.test(titleOnly) &&
    year &&
    year < 2008
  ) {
    return null;
  }
  if (/\b(quarteto\s+fant[aá]stico|fantastic\s+four)\b/i.test(titleOnly)) {
    if ((year && year >= 2025) || /\b(primeiros\s+passos|first\s+steps)\b/i.test(titleOnly)) {
      return 'marvel';
    }
    return null;
  }
  if (/\bhulk\b/i.test(titleOnly) && !/\b(incr[ií]vel|incredible|mulher[- ]hulk|she[- ]?hulk)\b/i.test(titleOnly)) {
    return year === 2008 ? 'marvel' : null;
  }
  if (/\b(homem[- ]aranha|spider[- ]?man)\b/i.test(titleOnly)) {
    if (
      /\b(seu\s+amig[aã]o\s+da\s+vizinhan[cç]a|friendly\s+neighborhood|de\s+volta|longe\s+de\s+casa|sem\s+volta|um\s+novo\s+dia|homecoming|far\s+from\s+home|no\s+way\s+home|brand\s+new\s+day)\b/i.test(
        titleOnly
      ) ||
      (year && MCU_SPIDERMAN_YEARS.has(year))
    ) {
      return 'marvel';
    }
    return null;
  }
  if (/\bdeadpool\b/i.test(titleOnly) && !/\b(wolverine|\b3\b)\b/i.test(titleOnly)) {
    return null;
  }
  if (
    /\bbatman\b/i.test(titleOnly) &&
    !/\bsuperman\b/i.test(titleOnly) &&
    !/\bliga\s+da\s+justi[cç]a|justice\s+league\b/i.test(titleOnly)
  ) {
    return null;
  }

  // Year/context-sensitive MCU titles
  if (/\badmir[aá]vel\s+mundo\s+novo\b/i.test(titleOnly) && (year ? year >= 2024 : true)) {
    return 'marvel';
  }
  if (/\bultimato\b/i.test(titleOnly) && year === 2019) {
    return 'marvel';
  }
  if (/^\s*(eco|echo)\s*$/i.test(input.title || '') && mediaType === 'series' && (!year || year >= 2023)) {
    return 'marvel';
  }
  if (/\bmagnum\b/i.test(titleOnly) && ((year && year >= 2025) || /\b(wonder\s+man|marvel)\b/i.test(`${titleAndPath} ${synopsis}`))) {
    return 'marvel';
  }
  if (/\bfugitivos|runaways\b/i.test(titleOnly) && mediaType === 'series' && (!year || (year >= 2017 && year <= 2020))) {
    return 'marvel';
  }

  // Year-sensitive DCU titles (Superman 2025+, Supergirl 2026+, Lanterns 2025+)
  if (/^\s*superman\b/i.test(titleOnly) && !/batman|homem\s+de\s+a[cç]o|man\s+of\s+steel/i.test(titleOnly)) {
    if ((year && year >= 2025) || /\b(2025|james\s+gunn|dcu)\b/i.test(`${titleAndPath} ${synopsis}`)) {
      return 'dc';
    }
    return null;
  }
  if (/\bsupergirl\b/i.test(titleOnly)) {
    if ((year && year >= 2025) || /\b(mulher\s+do\s+amanh[aã]|woman\s+of\s+tomorrow|dcu)\b/i.test(`${titleAndPath} ${synopsis}`)) {
      return 'dc';
    }
    return null;
  }
  if (/\blanternas|lanterns\b/i.test(titleOnly) && mediaType === 'series' && ((year && year >= 2025) || /\b(dcu|dc\s*studios)\b/i.test(`${titleAndPath} ${synopsis}`))) {
    return 'dc';
  }
  if (
    /\b(?:the\s+)?flash\b/i.test(titleOnly) &&
    mediaType === 'movie' &&
    (year === 2023 || (/\bthe\s+flash\b/i.test(titleOnly) && (!year || year >= 2022)))
  ) {
    return 'dc';
  }

  if (DCU_TITLE_PATTERN.test(titleOnly) || DCU_SYNOPSIS_PATTERN.test(synopsis)) {
    return 'dc';
  }

  if (
    MCU_TITLE_PATTERN.test(titleOnly) ||
    MCU_SERIES_TITLE_PATTERN.test(titleOnly) ||
    MCU_SYNOPSIS_PATTERN.test(synopsis)
  ) {
    return 'marvel';
  }

  return null;
}

export function formatPlaybackTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function getPlaybackProgressPct(
  positionSeconds?: number,
  durationSeconds?: number
): number {
  if (!positionSeconds || positionSeconds < 2 || !durationSeconds || durationSeconds <= 0) {
    return 0;
  }
  return Math.min(100, Math.max(2, Math.round((positionSeconds / durationSeconds) * 100)));
}
