import type { MovieEntry, SeriesGroup } from '../types/movie';

export type McuOrderMode = 'default' | 'release' | 'chronological';

export interface McuOrderMetadata {
  releaseRank: number;
  chronologicalRank: number;
  timelinePeriod: string;
  phaseLabel: string;
}

interface McuCatalogRule {
  pattern: RegExp;
  releaseRank: number;
  chronologicalRank: number;
  timelinePeriod: string;
  phaseLabel: string;
}

// Ordered from most specific patterns to general patterns so sequels/subtitles match accurately
const MCU_CATALOG_RULES: McuCatalogRule[] = [
  // Infinity Saga & Multiverse Saga Movies + Series + Specials
  {
    pattern: /\b(olhos\s+de\s+wakanda|eyes\s+of\s+wakanda)\b/i,
    releaseRank: 68,
    chronologicalRank: 1,
    timelinePeriod: 'Passado antigo',
    phaseLabel: 'Fase 6',
  },
  {
    pattern: /\b(primeiro\s+vingador|first\s+avenger)\b/i,
    releaseRank: 5,
    chronologicalRank: 2,
    timelinePeriod: '1943–1945',
    phaseLabel: 'Fase 1',
  },
  {
    pattern: /\b(agent(?:e)?\s+carter)\b/i,
    releaseRank: 12,
    chronologicalRank: 3,
    timelinePeriod: '1946',
    phaseLabel: 'Série',
  },
  {
    pattern: /\b(capit[aã]\s+marvel|captain\s+marvel)\b/i,
    releaseRank: 32,
    chronologicalRank: 4,
    timelinePeriod: '1995',
    phaseLabel: 'Fase 3',
  },
  {
    pattern: /\b(homem\s+de\s+ferro\s*3|iron\s+man\s*3)\b/i,
    releaseRank: 7,
    chronologicalRank: 11,
    timelinePeriod: '2012–2013',
    phaseLabel: 'Fase 2',
  },
  {
    pattern: /\b(homem\s+de\s+ferro\s*2|iron\s+man\s*2)\b/i,
    releaseRank: 3,
    chronologicalRank: 6,
    timelinePeriod: '2010',
    phaseLabel: 'Fase 1',
  },
  {
    pattern: /\b(homem\s+de\s+ferro|iron\s+man)\b/i,
    releaseRank: 1,
    chronologicalRank: 5,
    timelinePeriod: '2008–2010',
    phaseLabel: 'Fase 1',
  },
  {
    pattern: /\b(incr[ií]vel\s+hulk|incredible\s+hulk)\b/i,
    releaseRank: 2,
    chronologicalRank: 7,
    timelinePeriod: '2010',
    phaseLabel: 'Fase 1',
  },
  {
    pattern: /\b(thor\s*:?\s*(?:o\s+)?mundo\s+sombrio|dark\s+world)\b/i,
    releaseRank: 9,
    chronologicalRank: 13,
    timelinePeriod: '2013',
    phaseLabel: 'Fase 2',
  },
  {
    pattern: /\b(thor\s*:?\s*ragnarok)\b/i,
    releaseRank: 25,
    chronologicalRank: 32,
    timelinePeriod: '2017',
    phaseLabel: 'Fase 3',
  },
  {
    pattern: /\b(thor\s*:?\s*amor\s+e\s+trov[aã]o|love\s+and\s+thunder)\b/i,
    releaseRank: 48,
    chronologicalRank: 51,
    timelinePeriod: '2025',
    phaseLabel: 'Fase 4',
  },
  {
    pattern: /\bthor\b/i,
    releaseRank: 4,
    chronologicalRank: 8,
    timelinePeriod: '2010',
    phaseLabel: 'Fase 1',
  },
  {
    pattern: /\b(era\s+de\s+ultron|age\s+of\s+ultron)\b/i,
    releaseRank: 14,
    chronologicalRank: 20,
    timelinePeriod: '2015',
    phaseLabel: 'Fase 2',
  },
  {
    pattern: /\b(guerra\s+infinita|infinity\s+war)\b/i,
    releaseRank: 29,
    chronologicalRank: 34,
    timelinePeriod: '2018',
    phaseLabel: 'Fase 3',
  },
  {
    pattern: /\b(ultimato|endgame)\b/i,
    releaseRank: 33,
    chronologicalRank: 35,
    timelinePeriod: '2023',
    phaseLabel: 'Fase 3',
  },
  {
    pattern: /\b(doutor\s+destino|doomsday)\b/i,
    releaseRank: 72,
    chronologicalRank: 70,
    timelinePeriod: 'Fase 6',
    phaseLabel: 'Fase 6',
  },
  {
    pattern: /\b(os\s+vingadores|the\s+avengers|vingadores)\b/i,
    releaseRank: 6,
    chronologicalRank: 9,
    timelinePeriod: '2012',
    phaseLabel: 'Fase 1',
  },
  {
    pattern: /\b(agents?\s+of\s+s\s*h\s*i\s*e\s*l\s*d|agentes?\s+da\s+s\s*h\s*i\s*e\s*l\s*d)\b/i,
    releaseRank: 8,
    chronologicalRank: 12,
    timelinePeriod: '2013–2020',
    phaseLabel: 'Série',
  },
  {
    pattern: /\b(falc[aã]o\s+e\s+o\s+soldado\s+invernal|falcon\s+and\s+the\s+winter\s+soldier)\b/i,
    releaseRank: 37,
    chronologicalRank: 39,
    timelinePeriod: '2024',
    phaseLabel: 'Fase 4',
  },
  {
    pattern: /\b(soldado\s+invernal|winter\s+soldier)\b/i,
    releaseRank: 10,
    chronologicalRank: 14,
    timelinePeriod: '2014',
    phaseLabel: 'Fase 2',
  },
  {
    pattern: /\b(guerra\s+civil|civil\s+war)\b/i,
    releaseRank: 17,
    chronologicalRank: 25,
    timelinePeriod: '2016',
    phaseLabel: 'Fase 3',
  },
  {
    pattern: /\b(admir[aá]vel\s+mundo\s+novo|brave\s+new\s+world)\b/i,
    releaseRank: 63,
    chronologicalRank: 62,
    timelinePeriod: '2027',
    phaseLabel: 'Fase 5',
  },
  {
    pattern: /\b(guardi[oõ]es.*especial\s+de\s+festas|guardians.*holiday\s+special)\b/i,
    releaseRank: 53,
    chronologicalRank: 53,
    timelinePeriod: '2025',
    phaseLabel: 'Fase 4',
  },
  {
    pattern: /\b(guardi[oõ]es.*vol\.?\s*3|guardians.*vol\.?\s*3)\b/i,
    releaseRank: 55,
    chronologicalRank: 55,
    timelinePeriod: '2026',
    phaseLabel: 'Fase 5',
  },
  {
    pattern: /\b(guardi[oõ]es.*vol\.?\s*2|guardians.*vol\.?\s*2)\b/i,
    releaseRank: 21,
    chronologicalRank: 16,
    timelinePeriod: '2014',
    phaseLabel: 'Fase 3',
  },
  {
    pattern: /\b(guardi[oõ]es\s+da\s+gal[aá]xia|guardians\s+of\s+the\s+galaxy)\b/i,
    releaseRank: 11,
    chronologicalRank: 15,
    timelinePeriod: '2014',
    phaseLabel: 'Fase 2',
  },
  {
    pattern: /\b(eu\s+sou\s+groot|i\s+am\s+groot)\b/i,
    releaseRank: 49,
    chronologicalRank: 17,
    timelinePeriod: '2014',
    phaseLabel: 'Fase 4',
  },
  {
    pattern: /\b(demolidor\s*:?\s*renascido|daredevil\s*:?\s*born\s+again)\b/i,
    releaseRank: 64,
    chronologicalRank: 61,
    timelinePeriod: '2026–2027',
    phaseLabel: 'Fase 5',
  },
  {
    pattern: /\b(demolidor|daredevil)\b/i,
    releaseRank: 13,
    chronologicalRank: 18,
    timelinePeriod: '2014–2018',
    phaseLabel: 'Série',
  },
  {
    pattern: /\bjessica\s+jones\b/i,
    releaseRank: 16,
    chronologicalRank: 19,
    timelinePeriod: '2015–2019',
    phaseLabel: 'Série',
  },
  {
    pattern: /\bluke\s+cage\b/i,
    releaseRank: 18,
    chronologicalRank: 22,
    timelinePeriod: '2015–2018',
    phaseLabel: 'Série',
  },
  {
    pattern: /\b(punho\s+de\s+ferro|iron\s+fist)\b/i,
    releaseRank: 20,
    chronologicalRank: 23,
    timelinePeriod: '2016–2018',
    phaseLabel: 'Série',
  },
  {
    pattern: /\b(os\s+defensores|the\s+defenders)\b/i,
    releaseRank: 23,
    chronologicalRank: 24,
    timelinePeriod: '2016',
    phaseLabel: 'Série',
  },
  {
    pattern: /\b(justiceiro|punisher)\b/i,
    releaseRank: 26,
    chronologicalRank: 29,
    timelinePeriod: '2016–2017',
    phaseLabel: 'Série',
  },
  {
    pattern: /\binumanos|inhumans\b/i,
    releaseRank: 24,
    chronologicalRank: 31,
    timelinePeriod: '2017',
    phaseLabel: 'Série',
  },
  {
    pattern: /\bfugitivos|runaways\b/i,
    releaseRank: 27,
    chronologicalRank: 31.2,
    timelinePeriod: '2017',
    phaseLabel: 'Série',
  },
  {
    pattern: /\bmanto\s+e\s+adaga|cloak\s*(?:&|e|and)\s*dagger\b/i,
    releaseRank: 30,
    chronologicalRank: 31.4,
    timelinePeriod: '2017–2018',
    phaseLabel: 'Série',
  },
  {
    pattern: /\bhelstrom\b/i,
    releaseRank: 35,
    chronologicalRank: 37.5,
    timelinePeriod: '2020',
    phaseLabel: 'Série',
  },
  {
    pattern: /\bquantumania\b/i,
    releaseRank: 54,
    chronologicalRank: 54,
    timelinePeriod: '2026',
    phaseLabel: 'Fase 5',
  },
  {
    pattern: /\b(homem[- ]formiga\s+e\s+a\s+vespa|ant[- ]?man\s+and\s+the\s+wasp)\b/i,
    releaseRank: 31,
    chronologicalRank: 33,
    timelinePeriod: '2018',
    phaseLabel: 'Fase 3',
  },
  {
    pattern: /\b(homem[- ]formiga|ant[- ]?man)\b/i,
    releaseRank: 15,
    chronologicalRank: 21,
    timelinePeriod: '2015',
    phaseLabel: 'Fase 2',
  },
  {
    pattern: /\b(multiverso\s+da\s+loucura|multiverse\s+of\s+madness)\b/i,
    releaseRank: 46,
    chronologicalRank: 44,
    timelinePeriod: '2024',
    phaseLabel: 'Fase 4',
  },
  {
    pattern: /\b((?:dr\.?|doutor|doctor)\s+estranho|doctor\s+strange)\b/i,
    releaseRank: 19,
    chronologicalRank: 30,
    timelinePeriod: '2016–2017',
    phaseLabel: 'Fase 3',
  },
  {
    pattern: /\b(seu\s+amig[aã]o\s+da\s+vizinhan[cç]a|friendly\s+neighborhood)\b/i,
    releaseRank: 62,
    chronologicalRank: 67,
    timelinePeriod: 'Multiverso',
    phaseLabel: 'Fase 5',
  },
  {
    pattern: /\b(de\s+volta\s+ao\s+lar|homecoming)\b/i,
    releaseRank: 22,
    chronologicalRank: 28,
    timelinePeriod: '2016',
    phaseLabel: 'Fase 3',
  },
  {
    pattern: /\b(longe\s+de\s+casa|far\s+from\s+home)\b/i,
    releaseRank: 34,
    chronologicalRank: 42,
    timelinePeriod: '2024',
    phaseLabel: 'Fase 3',
  },
  {
    pattern: /\b(sem\s+volta\s+para\s+casa|no\s+way\s+home)\b/i,
    releaseRank: 44,
    chronologicalRank: 43,
    timelinePeriod: '2024',
    phaseLabel: 'Fase 4',
  },
  {
    pattern: /\b(um\s+novo\s+dia|brand\s+new\s+day)\b/i,
    releaseRank: 71,
    chronologicalRank: 69,
    timelinePeriod: 'Fase 6',
    phaseLabel: 'Fase 6',
  },
  {
    pattern: /\b(wakanda\s+(?:para\s+sempre|forever))\b/i,
    releaseRank: 52,
    chronologicalRank: 47,
    timelinePeriod: '2025',
    phaseLabel: 'Fase 4',
  },
  {
    pattern: /\b(pantera\s+negra|black\s+panther)\b/i,
    releaseRank: 28,
    chronologicalRank: 27,
    timelinePeriod: '2016',
    phaseLabel: 'Fase 3',
  },
  {
    pattern: /\b(vi[uú]va\s+negra|black\s+widow)\b/i,
    releaseRank: 39,
    chronologicalRank: 26,
    timelinePeriod: '2016',
    phaseLabel: 'Fase 4',
  },
  {
    pattern: /\b(wandavision|wanda\s+vision)\b/i,
    releaseRank: 36,
    chronologicalRank: 38,
    timelinePeriod: '2023',
    phaseLabel: 'Fase 4',
  },
  {
    pattern: /\bloki\b/i,
    releaseRank: 38,
    chronologicalRank: 36,
    timelinePeriod: 'Pós-Ultimato / TVA',
    phaseLabel: 'Fase 4',
  },
  {
    pattern: /\bwhat\s+if\b/i,
    releaseRank: 40,
    chronologicalRank: 37,
    timelinePeriod: 'Multiverso',
    phaseLabel: 'Fase 4',
  },
  {
    pattern: /\bshang[- ]?chi\b/i,
    releaseRank: 41,
    chronologicalRank: 40,
    timelinePeriod: '2024',
    phaseLabel: 'Fase 4',
  },
  {
    pattern: /\b(eternos|eternals)\b/i,
    releaseRank: 42,
    chronologicalRank: 41,
    timelinePeriod: '2024',
    phaseLabel: 'Fase 4',
  },
  {
    pattern: /\b(gavi[aã]o\s+arqueiro|hawkeye)\b/i,
    releaseRank: 43,
    chronologicalRank: 45,
    timelinePeriod: 'Dez. 2024',
    phaseLabel: 'Fase 4',
  },
  {
    pattern: /\b(cavaleiro\s+da\s+lua|moon\s+knight)\b/i,
    releaseRank: 45,
    chronologicalRank: 46,
    timelinePeriod: '2025',
    phaseLabel: 'Fase 4',
  },
  {
    pattern: /\bms\.?\s+marvel\b/i,
    releaseRank: 47,
    chronologicalRank: 50,
    timelinePeriod: '2025',
    phaseLabel: 'Fase 4',
  },
  {
    pattern: /\b(mulher[- ]hulk|she[- ]?hulk)\b/i,
    releaseRank: 50,
    chronologicalRank: 49,
    timelinePeriod: '2025',
    phaseLabel: 'Fase 4',
  },
  {
    pattern: /\b(lobisomem\s+na\s+noite|werewolf\s+by\s+night)\b/i,
    releaseRank: 51,
    chronologicalRank: 52,
    timelinePeriod: '2025',
    phaseLabel: 'Fase 4',
  },
  {
    pattern: /\b(invas[aã]o\s+secreta|secret\s+invasion)\b/i,
    releaseRank: 56,
    chronologicalRank: 56,
    timelinePeriod: '2026',
    phaseLabel: 'Fase 5',
  },
  {
    pattern: /\b(as\s+marvels|the\s+marvels)\b/i,
    releaseRank: 57,
    chronologicalRank: 57,
    timelinePeriod: '2026',
    phaseLabel: 'Fase 5',
  },
  {
    pattern: /^\s*(?:eco|echo)\s*$/i,
    releaseRank: 58,
    chronologicalRank: 48,
    timelinePeriod: '2025',
    phaseLabel: 'Fase 5',
  },
  {
    pattern: /\bx[- ]?men\s*'?97\b/i,
    releaseRank: 59,
    chronologicalRank: 66,
    timelinePeriod: 'Multiverso',
    phaseLabel: 'Fase 5',
  },
  {
    pattern: /\bdeadpool\b/i,
    releaseRank: 60,
    chronologicalRank: 58,
    timelinePeriod: 'Multiverso / 2024',
    phaseLabel: 'Fase 5',
  },
  {
    pattern: /\b(agatha\s+(?:desde\s+sempre|all\s+along))\b/i,
    releaseRank: 61,
    chronologicalRank: 59,
    timelinePeriod: '2026',
    phaseLabel: 'Fase 5',
  },
  {
    pattern: /\b(thunderbolts|novos\s+vingadores|new\s+avengers)\b/i,
    releaseRank: 65,
    chronologicalRank: 63,
    timelinePeriod: '2027',
    phaseLabel: 'Fase 5',
  },
  {
    pattern: /\b(cora[cç][aã]o\s+de\s+ferro|ironheart)\b/i,
    releaseRank: 66,
    chronologicalRank: 60,
    timelinePeriod: '2025–2026',
    phaseLabel: 'Fase 5',
  },
  {
    pattern: /\b(quarteto\s+fant[aá]stico|fantastic\s+four)\b/i,
    releaseRank: 67,
    chronologicalRank: 64,
    timelinePeriod: 'Multiverso / Fase 6',
    phaseLabel: 'Fase 6',
  },
  {
    pattern: /\bmarvel\s+zombies\b/i,
    releaseRank: 69,
    chronologicalRank: 68,
    timelinePeriod: 'Multiverso',
    phaseLabel: 'Fase 6',
  },
  {
    pattern: /\b(magnum|wonder\s+man)\b/i,
    releaseRank: 70,
    chronologicalRank: 65,
    timelinePeriod: '2026–2027',
    phaseLabel: 'Fase 6',
  },
];

function stripAccents(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

export function getMcuOrderMetadata(input: {
  title: string;
  originalTitle?: string;
  fileName?: string;
  year?: number | null;
}): McuOrderMetadata {
  const candidates = [
    stripAccents(input.title || ''),
    stripAccents(input.originalTitle || ''),
    stripAccents((input.fileName || '').replace(/[._]/g, ' ')),
  ];

  for (const text of candidates) {
    if (!text.trim()) continue;
    for (const rule of MCU_CATALOG_RULES) {
      if (rule.pattern.test(text)) {
        return {
          releaseRank: rule.releaseRank,
          chronologicalRank: rule.chronologicalRank,
          timelinePeriod: rule.timelinePeriod,
          phaseLabel: rule.phaseLabel,
        };
      }
    }
  }

  // Fallback for custom MCU entries using their release year
  const fallbackRank = input.year && input.year > 1900 ? 1000 + input.year : 9999;
  return {
    releaseRank: fallbackRank,
    chronologicalRank: fallbackRank,
    timelinePeriod: input.year ? String(input.year) : 'MCU',
    phaseLabel: 'MCU',
  };
}

export type UnifiedMcuEntry =
  | { kind: 'movie'; movie: MovieEntry; order: McuOrderMetadata }
  | { kind: 'series'; series: SeriesGroup; order: McuOrderMetadata };

export function buildOrderedMcuList(
  movies: MovieEntry[],
  seriesGroups: SeriesGroup[],
  mode: Exclude<McuOrderMode, 'default'>
): UnifiedMcuEntry[] {
  const combined: UnifiedMcuEntry[] = [
    ...movies.map((movie) => ({
      kind: 'movie' as const,
      movie,
      order: getMcuOrderMetadata({
        title: movie.title,
        originalTitle: movie.originalTitle,
        fileName: movie.fileName,
        year: movie.year,
      }),
    })),
    ...seriesGroups.map((series) => ({
      kind: 'series' as const,
      series,
      order: getMcuOrderMetadata({
        title: series.title,
        originalTitle: series.originalTitle,
        fileName: series.episodes[0]?.fileName,
        year: series.year,
      }),
    })),
  ];

  combined.sort((a, b) => {
    const rankA =
      mode === 'chronological' ? a.order.chronologicalRank : a.order.releaseRank;
    const rankB =
      mode === 'chronological' ? b.order.chronologicalRank : b.order.releaseRank;
    if (rankA !== rankB) return rankA - rankB;

    const yearA = (a.kind === 'movie' ? a.movie.year : a.series.year) ?? 9999;
    const yearB = (b.kind === 'movie' ? b.movie.year : b.series.year) ?? 9999;
    if (yearA !== yearB) return yearA - yearB;

    const titleA = a.kind === 'movie' ? a.movie.title : a.series.title;
    const titleB = b.kind === 'movie' ? b.movie.title : b.series.title;
    return titleA.localeCompare(titleB, 'pt-BR');
  });

  return combined;
}
