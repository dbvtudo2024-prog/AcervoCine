import type { MediaType, MovieEntry, SeriesGroup } from '../types/movie';

export type McuOrderMode = 'default' | 'release' | 'chronological';

export interface McuCatalogRule {
  id: string;
  title: string;
  year: number;
  mediaType: MediaType;
  pattern: RegExp;
  releaseRank: number;
  chronologicalRank: number;
  timelinePeriod: string;
  phaseLabel: string;
  includeInGaps: boolean;
}

export interface McuOrderMetadata {
  ruleId: string | null;
  ruleTitle: string | null;
  ruleMediaType: MediaType | null;
  releaseRank: number;
  chronologicalRank: number;
  releaseNumber: number | null;
  timelinePeriod: string;
  phaseLabel: string;
}

// Ordered from most specific patterns to general patterns so sequels/subtitles match accurately.
// releaseRank follows official Marvel Studios release order (1..N for main MCU entries; decimals for Marvel TV extras).
// chronologicalRank follows official Disney+ Marvel Studios MCU Timeline order.
export const MCU_CATALOG_RULES: McuCatalogRule[] = [
  {
    id: 'eyes-of-wakanda',
    title: 'Olhos de Wakanda',
    year: 2025,
    mediaType: 'series',
    pattern: /\b(olhos\s+de\s+wakanda|eyes\s+of\s+wakanda)\b/i,
    releaseRank: 45.5,
    chronologicalRank: 0.5,
    timelinePeriod: 'Passado antigo',
    phaseLabel: 'Fase 6',
    includeInGaps: false,
  },
  {
    id: 'cap-first-avenger',
    title: 'Capitão América: O Primeiro Vingador',
    year: 2011,
    mediaType: 'movie',
    pattern: /\b(primeiro\s+vingador|first\s+avenger)\b/i,
    releaseRank: 5,
    chronologicalRank: 1,
    timelinePeriod: '1943–1945',
    phaseLabel: 'Fase 1',
    includeInGaps: true,
  },
  {
    id: 'agent-carter',
    title: 'Agente Carter',
    year: 2015,
    mediaType: 'series',
    pattern: /\b(agent(?:e)?\s+carter)\b/i,
    releaseRank: 10.5,
    chronologicalRank: 1.5,
    timelinePeriod: '1946',
    phaseLabel: 'Série',
    includeInGaps: false,
  },
  {
    id: 'captain-marvel',
    title: 'Capitã Marvel',
    year: 2019,
    mediaType: 'movie',
    pattern: /\b(capit[aã]\s+marvel|captain\s+marvel)\b/i,
    releaseRank: 21,
    chronologicalRank: 2,
    timelinePeriod: '1995',
    phaseLabel: 'Fase 3',
    includeInGaps: true,
  },
  {
    id: 'iron-man-3',
    title: 'Homem de Ferro 3',
    year: 2013,
    mediaType: 'movie',
    pattern: /\b(homem\s+de\s+ferro\s*3|iron\s+man\s*3)\b/i,
    releaseRank: 7,
    chronologicalRank: 8,
    timelinePeriod: '2012–2013',
    phaseLabel: 'Fase 2',
    includeInGaps: true,
  },
  {
    id: 'iron-man-2',
    title: 'Homem de Ferro 2',
    year: 2010,
    mediaType: 'movie',
    pattern: /\b(homem\s+de\s+ferro\s*2|iron\s+man\s*2)\b/i,
    releaseRank: 3,
    chronologicalRank: 4,
    timelinePeriod: '2010',
    phaseLabel: 'Fase 1',
    includeInGaps: true,
  },
  {
    id: 'iron-man-1',
    title: 'Homem de Ferro',
    year: 2008,
    mediaType: 'movie',
    pattern: /\b(homem\s+de\s+ferro|iron\s+man)\b/i,
    releaseRank: 1,
    chronologicalRank: 3,
    timelinePeriod: '2008–2010',
    phaseLabel: 'Fase 1',
    includeInGaps: true,
  },
  {
    id: 'incredible-hulk',
    title: 'O Incrível Hulk',
    year: 2008,
    mediaType: 'movie',
    pattern: /\b(incr[ií]vel\s+hulk|incredible\s+hulk)\b/i,
    releaseRank: 2,
    chronologicalRank: 5,
    timelinePeriod: '2010',
    phaseLabel: 'Fase 1',
    includeInGaps: true,
  },
  {
    id: 'thor-dark-world',
    title: 'Thor: O Mundo Sombrio',
    year: 2013,
    mediaType: 'movie',
    pattern: /\b(thor\s*:?\s*(?:o\s+)?mundo\s+sombrio|dark\s+world)\b/i,
    releaseRank: 8,
    chronologicalRank: 9,
    timelinePeriod: '2013',
    phaseLabel: 'Fase 2',
    includeInGaps: true,
  },
  {
    id: 'thor-ragnarok',
    title: 'Thor: Ragnarok',
    year: 2017,
    mediaType: 'movie',
    pattern: /\b(thor\s*:?\s*ragnarok)\b/i,
    releaseRank: 17,
    chronologicalRank: 20,
    timelinePeriod: '2017',
    phaseLabel: 'Fase 3',
    includeInGaps: true,
  },
  {
    id: 'thor-love-and-thunder',
    title: 'Thor: Amor e Trovão',
    year: 2022,
    mediaType: 'movie',
    pattern: /\b(thor\s*:?\s*amor\s+e\s+trov[aã]o|love\s+and\s+thunder)\b/i,
    releaseRank: 36,
    chronologicalRank: 37,
    timelinePeriod: '2025',
    phaseLabel: 'Fase 4',
    includeInGaps: true,
  },
  {
    id: 'thor-1',
    title: 'Thor',
    year: 2011,
    mediaType: 'movie',
    pattern: /\bthor\b/i,
    releaseRank: 4,
    chronologicalRank: 6,
    timelinePeriod: '2010',
    phaseLabel: 'Fase 1',
    includeInGaps: true,
  },
  {
    id: 'thunderbolts',
    title: 'Thunderbolts*',
    year: 2025,
    mediaType: 'movie',
    pattern: /\b(thunderbolts|novos\s+vingadores|new\s+avengers)\b/i,
    releaseRank: 50,
    chronologicalRank: 50,
    timelinePeriod: '2027',
    phaseLabel: 'Fase 5',
    includeInGaps: true,
  },
  {
    id: 'avengers-age-of-ultron',
    title: 'Vingadores: Era de Ultron',
    year: 2015,
    mediaType: 'movie',
    pattern: /\b(era\s+de\s+ultron|age\s+of\s+ultron)\b/i,
    releaseRank: 11,
    chronologicalRank: 13,
    timelinePeriod: '2015',
    phaseLabel: 'Fase 2',
    includeInGaps: true,
  },
  {
    id: 'avengers-infinity-war',
    title: 'Vingadores: Guerra Infinita',
    year: 2018,
    mediaType: 'movie',
    pattern: /\b(guerra\s+infinita|infinity\s+war)\b/i,
    releaseRank: 19,
    chronologicalRank: 22,
    timelinePeriod: '2018',
    phaseLabel: 'Fase 3',
    includeInGaps: true,
  },
  {
    id: 'avengers-endgame',
    title: 'Vingadores: Ultimato',
    year: 2019,
    mediaType: 'movie',
    pattern: /\b(ultimato|endgame)\b/i,
    releaseRank: 22,
    chronologicalRank: 23,
    timelinePeriod: '2023',
    phaseLabel: 'Fase 3',
    includeInGaps: true,
  },
  {
    id: 'avengers-doomsday',
    title: 'Vingadores: Doutor Destino',
    year: 2026,
    mediaType: 'movie',
    pattern: /\b(doutor\s+destino|doomsday)\b/i,
    releaseRank: 56,
    chronologicalRank: 56,
    timelinePeriod: 'Fase 6',
    phaseLabel: 'Fase 6',
    includeInGaps: false,
  },
  {
    id: 'avengers-1',
    title: 'Os Vingadores',
    year: 2012,
    mediaType: 'movie',
    pattern: /\b(os\s+vingadores|the\s+avengers|vingadores)\b/i,
    releaseRank: 6,
    chronologicalRank: 7,
    timelinePeriod: '2012',
    phaseLabel: 'Fase 1',
    includeInGaps: true,
  },
  {
    id: 'agents-of-shield',
    title: 'Agents of S.H.I.E.L.D.',
    year: 2013,
    mediaType: 'series',
    pattern: /\b(agents?\s+of\s+s\s*h\s*i\s*e\s*l\s*d|agentes?\s+da\s+s\s*h\s*i\s*e\s*l\s*d)\b/i,
    releaseRank: 7.5,
    chronologicalRank: 9.5,
    timelinePeriod: '2013–2020',
    phaseLabel: 'Série',
    includeInGaps: false,
  },
  {
    id: 'falcon-winter-soldier',
    title: 'Falcão e o Soldado Invernal',
    year: 2021,
    mediaType: 'series',
    pattern: /\b(falc[aã]o\s+e\s+o\s+soldado\s+invernal|falcon\s+and\s+the\s+winter\s+soldier)\b/i,
    releaseRank: 25,
    chronologicalRank: 27,
    timelinePeriod: '2024',
    phaseLabel: 'Fase 4',
    includeInGaps: true,
  },
  {
    id: 'cap-winter-soldier',
    title: 'Capitão América: O Soldado Invernal',
    year: 2014,
    mediaType: 'movie',
    pattern: /\b(soldado\s+invernal|winter\s+soldier)\b/i,
    releaseRank: 9,
    chronologicalRank: 10,
    timelinePeriod: '2014',
    phaseLabel: 'Fase 2',
    includeInGaps: true,
  },
  {
    id: 'cap-civil-war',
    title: 'Capitão América: Guerra Civil',
    year: 2016,
    mediaType: 'movie',
    pattern: /\b(guerra\s+civil|civil\s+war)\b/i,
    releaseRank: 13,
    chronologicalRank: 15,
    timelinePeriod: '2016',
    phaseLabel: 'Fase 3',
    includeInGaps: true,
  },
  {
    id: 'cap-brave-new-world',
    title: 'Capitão América: Admirável Mundo Novo',
    year: 2025,
    mediaType: 'movie',
    pattern: /\b(admir[aá]vel\s+mundo\s+novo|brave\s+new\s+world)\b/i,
    releaseRank: 48,
    chronologicalRank: 48,
    timelinePeriod: '2027',
    phaseLabel: 'Fase 5',
    includeInGaps: true,
  },
  {
    id: 'guardians-holiday-special',
    title: 'Guardiões da Galáxia: Especial de Festas',
    year: 2022,
    mediaType: 'movie',
    pattern: /\b(guardi[oõ]es.*especial\s+de\s+festas|guardians.*holiday\s+special)\b/i,
    releaseRank: 40,
    chronologicalRank: 41,
    timelinePeriod: '2025',
    phaseLabel: 'Fase 4',
    includeInGaps: true,
  },
  {
    id: 'guardians-3',
    title: 'Guardiões da Galáxia Vol. 3',
    year: 2023,
    mediaType: 'movie',
    pattern: /\b(guardi[oõ]es.*vol\.?\s*3|guardians.*vol\.?\s*3)\b/i,
    releaseRank: 42,
    chronologicalRank: 43,
    timelinePeriod: '2026',
    phaseLabel: 'Fase 5',
    includeInGaps: true,
  },
  {
    id: 'guardians-2',
    title: 'Guardiões da Galáxia Vol. 2',
    year: 2017,
    mediaType: 'movie',
    pattern: /\b(guardi[oõ]es.*vol\.?\s*2|guardians.*vol\.?\s*2)\b/i,
    releaseRank: 15,
    chronologicalRank: 12,
    timelinePeriod: '2014',
    phaseLabel: 'Fase 3',
    includeInGaps: true,
  },
  {
    id: 'guardians-1',
    title: 'Guardiões da Galáxia',
    year: 2014,
    mediaType: 'movie',
    pattern: /\b(guardi[oõ]es\s+da\s+gal[aá]xia|guardians\s+of\s+the\s+galaxy)\b/i,
    releaseRank: 10,
    chronologicalRank: 11,
    timelinePeriod: '2014',
    phaseLabel: 'Fase 2',
    includeInGaps: true,
  },
  {
    id: 'i-am-groot',
    title: 'Eu Sou Groot',
    year: 2022,
    mediaType: 'series',
    pattern: /\b(eu\s+sou\s+groot|i\s+am\s+groot)\b/i,
    releaseRank: 36.5,
    chronologicalRank: 12.5,
    timelinePeriod: '2014',
    phaseLabel: 'Fase 4',
    includeInGaps: false,
  },
  {
    id: 'daredevil-born-again',
    title: 'Demolidor: Renascido',
    year: 2025,
    mediaType: 'series',
    pattern: /\b(demolidor\s*:?\s*renascido|daredevil\s*:?\s*born\s+again)\b/i,
    releaseRank: 49,
    chronologicalRank: 49,
    timelinePeriod: '2026–2027',
    phaseLabel: 'Fase 5',
    includeInGaps: true,
  },
  {
    id: 'daredevil-netflix',
    title: 'Demolidor',
    year: 2015,
    mediaType: 'series',
    pattern: /\b(demolidor|daredevil)\b/i,
    releaseRank: 10.7,
    chronologicalRank: 12.7,
    timelinePeriod: '2014–2018',
    phaseLabel: 'Série',
    includeInGaps: false,
  },
  {
    id: 'jessica-jones',
    title: 'Jessica Jones',
    year: 2015,
    mediaType: 'series',
    pattern: /\bjessica\s+jones\b/i,
    releaseRank: 12.3,
    chronologicalRank: 12.8,
    timelinePeriod: '2015–2019',
    phaseLabel: 'Série',
    includeInGaps: false,
  },
  {
    id: 'luke-cage',
    title: 'Luke Cage',
    year: 2016,
    mediaType: 'series',
    pattern: /\bluke\s+cage\b/i,
    releaseRank: 13.3,
    chronologicalRank: 14.3,
    timelinePeriod: '2015–2018',
    phaseLabel: 'Série',
    includeInGaps: false,
  },
  {
    id: 'iron-fist',
    title: 'Punho de Ferro',
    year: 2017,
    mediaType: 'series',
    pattern: /\b(punho\s+de\s+ferro|iron\s+fist)\b/i,
    releaseRank: 14.3,
    chronologicalRank: 14.5,
    timelinePeriod: '2016–2018',
    phaseLabel: 'Série',
    includeInGaps: false,
  },
  {
    id: 'defenders',
    title: 'Os Defensores',
    year: 2017,
    mediaType: 'series',
    pattern: /\b(os\s+defensores|the\s+defenders)\b/i,
    releaseRank: 16.3,
    chronologicalRank: 14.7,
    timelinePeriod: '2016',
    phaseLabel: 'Série',
    includeInGaps: false,
  },
  {
    id: 'punisher',
    title: 'O Justiceiro',
    year: 2017,
    mediaType: 'series',
    pattern: /\b(justiceiro|punisher)\b/i,
    releaseRank: 17.3,
    chronologicalRank: 18.5,
    timelinePeriod: '2016–2017',
    phaseLabel: 'Série',
    includeInGaps: false,
  },
  {
    id: 'inhumans',
    title: 'Inumanos',
    year: 2017,
    mediaType: 'series',
    pattern: /\binumanos|inhumans\b/i,
    releaseRank: 16.5,
    chronologicalRank: 19.2,
    timelinePeriod: '2017',
    phaseLabel: 'Série',
    includeInGaps: false,
  },
  {
    id: 'runaways',
    title: 'Fugitivos',
    year: 2017,
    mediaType: 'series',
    pattern: /\bfugitivos|runaways\b/i,
    releaseRank: 17.5,
    chronologicalRank: 19.4,
    timelinePeriod: '2017',
    phaseLabel: 'Série',
    includeInGaps: false,
  },
  {
    id: 'cloak-dagger',
    title: 'Manto e Adaga',
    year: 2018,
    mediaType: 'series',
    pattern: /\bmanto\s+e\s+adaga|cloak\s*(?:&|e|and)\s*dagger\b/i,
    releaseRank: 19.5,
    chronologicalRank: 19.6,
    timelinePeriod: '2017–2018',
    phaseLabel: 'Série',
    includeInGaps: false,
  },
  {
    id: 'helstrom',
    title: 'Helstrom',
    year: 2020,
    mediaType: 'series',
    pattern: /\bhelstrom\b/i,
    releaseRank: 23.5,
    chronologicalRank: 25.5,
    timelinePeriod: '2020',
    phaseLabel: 'Série',
    includeInGaps: false,
  },
  {
    id: 'ant-man-quantumania',
    title: 'Homem-Formiga e a Vespa: Quantumania',
    year: 2023,
    mediaType: 'movie',
    pattern: /\bquantumania\b/i,
    releaseRank: 41,
    chronologicalRank: 42,
    timelinePeriod: '2026',
    phaseLabel: 'Fase 5',
    includeInGaps: true,
  },
  {
    id: 'ant-man-wasp',
    title: 'Homem-Formiga e a Vespa',
    year: 2018,
    mediaType: 'movie',
    pattern: /\b(homem[- ]formiga\s+e\s+a\s+vespa|ant[- ]?man\s+and\s+the\s+wasp)\b/i,
    releaseRank: 20,
    chronologicalRank: 21,
    timelinePeriod: '2018',
    phaseLabel: 'Fase 3',
    includeInGaps: true,
  },
  {
    id: 'ant-man-1',
    title: 'Homem-Formiga',
    year: 2015,
    mediaType: 'movie',
    pattern: /\b(homem[- ]formiga|ant[- ]?man)\b/i,
    releaseRank: 12,
    chronologicalRank: 14,
    timelinePeriod: '2015',
    phaseLabel: 'Fase 2',
    includeInGaps: true,
  },
  {
    id: 'doctor-strange-2',
    title: 'Doutor Estranho no Multiverso da Loucura',
    year: 2022,
    mediaType: 'movie',
    pattern: /\b(multiverso\s+da\s+loucura|multiverse\s+of\s+madness)\b/i,
    releaseRank: 34,
    chronologicalRank: 32,
    timelinePeriod: '2024',
    phaseLabel: 'Fase 4',
    includeInGaps: true,
  },
  {
    id: 'doctor-strange-1',
    title: 'Doutor Estranho',
    year: 2016,
    mediaType: 'movie',
    pattern: /\b((?:dr\.?|doutor|doctor)\s+estranho|doctor\s+strange)\b/i,
    releaseRank: 14,
    chronologicalRank: 19,
    timelinePeriod: '2016–2017',
    phaseLabel: 'Fase 3',
    includeInGaps: true,
  },
  {
    id: 'friendly-neighborhood-spiderman',
    title: 'Seu Amigão da Vizinhança Homem-Aranha',
    year: 2025,
    mediaType: 'series',
    pattern: /\b(seu\s+amig[aã]o\s+da\s+vizinhan[cç]a|friendly\s+neighborhood)\b/i,
    releaseRank: 47.5,
    chronologicalRank: 54,
    timelinePeriod: 'Multiverso',
    phaseLabel: 'Fase 5',
    includeInGaps: false,
  },
  {
    id: 'spiderman-homecoming',
    title: 'Homem-Aranha: De Volta ao Lar',
    year: 2017,
    mediaType: 'movie',
    pattern: /\b(de\s+volta\s+ao\s+lar|homecoming)\b/i,
    releaseRank: 16,
    chronologicalRank: 18,
    timelinePeriod: '2016',
    phaseLabel: 'Fase 3',
    includeInGaps: true,
  },
  {
    id: 'spiderman-far-from-home',
    title: 'Homem-Aranha: Longe de Casa',
    year: 2019,
    mediaType: 'movie',
    pattern: /\b(longe\s+de\s+casa|far\s+from\s+home)\b/i,
    releaseRank: 23,
    chronologicalRank: 28,
    timelinePeriod: '2024',
    phaseLabel: 'Fase 3',
    includeInGaps: true,
  },
  {
    id: 'spiderman-no-way-home',
    title: 'Homem-Aranha: Sem Volta para Casa',
    year: 2021,
    mediaType: 'movie',
    pattern: /\b(sem\s+volta\s+para\s+casa|no\s+way\s+home)\b/i,
    releaseRank: 32,
    chronologicalRank: 31,
    timelinePeriod: '2024',
    phaseLabel: 'Fase 4',
    includeInGaps: true,
  },
  {
    id: 'spiderman-brand-new-day',
    title: 'Homem-Aranha: Um Novo Dia',
    year: 2026,
    mediaType: 'movie',
    pattern: /\b(um\s+novo\s+dia|brand\s+new\s+day)\b/i,
    releaseRank: 55,
    chronologicalRank: 55,
    timelinePeriod: 'Fase 6',
    phaseLabel: 'Fase 6',
    includeInGaps: false,
  },
  {
    id: 'black-panther-wakanda-forever',
    title: 'Pantera Negra: Wakanda para Sempre',
    year: 2022,
    mediaType: 'movie',
    pattern: /\b(wakanda\s+(?:para\s+sempre|forever))\b/i,
    releaseRank: 39,
    chronologicalRank: 35,
    timelinePeriod: '2025',
    phaseLabel: 'Fase 4',
    includeInGaps: true,
  },
  {
    id: 'black-panther-1',
    title: 'Pantera Negra',
    year: 2018,
    mediaType: 'movie',
    pattern: /\b(pantera\s+negra|black\s+panther)\b/i,
    releaseRank: 18,
    chronologicalRank: 17,
    timelinePeriod: '2016',
    phaseLabel: 'Fase 3',
    includeInGaps: true,
  },
  {
    id: 'black-widow',
    title: 'Viúva Negra',
    year: 2021,
    mediaType: 'movie',
    pattern: /\b(vi[uú]va\s+negra|black\s+widow)\b/i,
    releaseRank: 27,
    chronologicalRank: 16,
    timelinePeriod: '2016',
    phaseLabel: 'Fase 4',
    includeInGaps: true,
  },
  {
    id: 'wandavision',
    title: 'WandaVision',
    year: 2021,
    mediaType: 'series',
    pattern: /\b(wandavision|wanda\s+vision)\b/i,
    releaseRank: 24,
    chronologicalRank: 26,
    timelinePeriod: '2023',
    phaseLabel: 'Fase 4',
    includeInGaps: true,
  },
  {
    id: 'loki',
    title: 'Loki',
    year: 2021,
    mediaType: 'series',
    pattern: /\bloki\b/i,
    releaseRank: 26,
    chronologicalRank: 24,
    timelinePeriod: 'Pós-Ultimato / TVA',
    phaseLabel: 'Fase 4',
    includeInGaps: true,
  },
  {
    id: 'what-if',
    title: 'What If...?',
    year: 2021,
    mediaType: 'series',
    pattern: /\bwhat\s+if\b/i,
    releaseRank: 28,
    chronologicalRank: 25,
    timelinePeriod: 'Multiverso',
    phaseLabel: 'Fase 4',
    includeInGaps: true,
  },
  {
    id: 'shang-chi',
    title: 'Shang-Chi e a Lenda dos Dez Anéis',
    year: 2021,
    mediaType: 'movie',
    pattern: /\bshang[- ]?chi\b/i,
    releaseRank: 29,
    chronologicalRank: 29,
    timelinePeriod: '2024',
    phaseLabel: 'Fase 4',
    includeInGaps: true,
  },
  {
    id: 'eternals',
    title: 'Eternos',
    year: 2021,
    mediaType: 'movie',
    pattern: /\b(eternos|eternals)\b/i,
    releaseRank: 30,
    chronologicalRank: 30,
    timelinePeriod: '2024',
    phaseLabel: 'Fase 4',
    includeInGaps: true,
  },
  {
    id: 'hawkeye',
    title: 'Gavião Arqueiro',
    year: 2021,
    mediaType: 'series',
    pattern: /\b(gavi[aã]o\s+arqueiro|hawkeye)\b/i,
    releaseRank: 31,
    chronologicalRank: 33,
    timelinePeriod: 'Dez. 2024',
    phaseLabel: 'Fase 4',
    includeInGaps: true,
  },
  {
    id: 'moon-knight',
    title: 'Cavaleiro da Lua',
    year: 2022,
    mediaType: 'series',
    pattern: /\b(cavaleiro\s+da\s+lua|moon\s+knight)\b/i,
    releaseRank: 33,
    chronologicalRank: 34,
    timelinePeriod: '2025',
    phaseLabel: 'Fase 4',
    includeInGaps: true,
  },
  {
    id: 'ms-marvel',
    title: 'Ms. Marvel',
    year: 2022,
    mediaType: 'series',
    pattern: /\bms\.?\s+marvel\b/i,
    releaseRank: 35,
    chronologicalRank: 36,
    timelinePeriod: '2025',
    phaseLabel: 'Fase 4',
    includeInGaps: true,
  },
  {
    id: 'she-hulk',
    title: 'Mulher-Hulk: Defensora de Heróis',
    year: 2022,
    mediaType: 'series',
    pattern: /\b(mulher[- ]hulk|she[- ]?hulk)\b/i,
    releaseRank: 37,
    chronologicalRank: 38,
    timelinePeriod: '2025',
    phaseLabel: 'Fase 4',
    includeInGaps: true,
  },
  {
    id: 'werewolf-by-night',
    title: 'Lobisomem na Noite',
    year: 2022,
    mediaType: 'movie',
    pattern: /\b(lobisomem\s+na\s+noite|werewolf\s+by\s+night)\b/i,
    releaseRank: 38,
    chronologicalRank: 40,
    timelinePeriod: '2025',
    phaseLabel: 'Fase 4',
    includeInGaps: true,
  },
  {
    id: 'secret-invasion',
    title: 'Invasão Secreta',
    year: 2023,
    mediaType: 'series',
    pattern: /\b(invas[aã]o\s+secreta|secret\s+invasion)\b/i,
    releaseRank: 43,
    chronologicalRank: 44,
    timelinePeriod: '2026',
    phaseLabel: 'Fase 5',
    includeInGaps: true,
  },
  {
    id: 'the-marvels',
    title: 'As Marvels',
    year: 2023,
    mediaType: 'movie',
    pattern: /\b(as\s+marvels|the\s+marvels)\b/i,
    releaseRank: 44,
    chronologicalRank: 45,
    timelinePeriod: '2026',
    phaseLabel: 'Fase 5',
    includeInGaps: true,
  },
  {
    id: 'echo',
    title: 'Eco',
    year: 2024,
    mediaType: 'series',
    pattern: /\b(?:eco|echo)\b/i,
    releaseRank: 45,
    chronologicalRank: 39,
    timelinePeriod: '2025',
    phaseLabel: 'Fase 5',
    includeInGaps: true,
  },
  {
    id: 'x-men-97',
    title: "X-Men '97",
    year: 2024,
    mediaType: 'series',
    pattern: /\bx[- ]?men\s*'?97\b/i,
    releaseRank: 45.2,
    chronologicalRank: 53.5,
    timelinePeriod: 'Multiverso',
    phaseLabel: 'Fase 5',
    includeInGaps: false,
  },
  {
    id: 'deadpool-wolverine',
    title: 'Deadpool & Wolverine',
    year: 2024,
    mediaType: 'movie',
    pattern: /\bdeadpool\b/i,
    releaseRank: 46,
    chronologicalRank: 46,
    timelinePeriod: 'Multiverso / 2024',
    phaseLabel: 'Fase 5',
    includeInGaps: true,
  },
  {
    id: 'agatha-all-along',
    title: 'Agatha Desde Sempre',
    year: 2024,
    mediaType: 'series',
    pattern: /\b(agatha\s+(?:desde\s+sempre|all\s+along))\b/i,
    releaseRank: 47,
    chronologicalRank: 47,
    timelinePeriod: '2026',
    phaseLabel: 'Fase 5',
    includeInGaps: true,
  },
  {
    id: 'ironheart',
    title: 'Coração de Ferro',
    year: 2025,
    mediaType: 'series',
    pattern: /\b(cora[cç][aã]o\s+de\s+ferro|ironheart)\b/i,
    releaseRank: 51,
    chronologicalRank: 51,
    timelinePeriod: '2025–2026',
    phaseLabel: 'Fase 5',
    includeInGaps: true,
  },
  {
    id: 'fantastic-four-first-steps',
    title: 'Quarteto Fantástico: Primeiros Passos',
    year: 2025,
    mediaType: 'movie',
    pattern: /\b(quarteto\s+fant[aá]stico|fantastic\s+four)\b/i,
    releaseRank: 52,
    chronologicalRank: 52,
    timelinePeriod: 'Multiverso / Fase 6',
    phaseLabel: 'Fase 6',
    includeInGaps: true,
  },
  {
    id: 'marvel-zombies',
    title: 'Marvel Zombies',
    year: 2025,
    mediaType: 'series',
    pattern: /\bmarvel\s+zombies\b/i,
    releaseRank: 53,
    chronologicalRank: 54.5,
    timelinePeriod: 'Multiverso',
    phaseLabel: 'Fase 6',
    includeInGaps: false,
  },
  {
    id: 'wonder-man',
    title: 'Magnum',
    year: 2026,
    mediaType: 'series',
    pattern: /\b(magnum|wonder\s+man)\b/i,
    releaseRank: 54,
    chronologicalRank: 53,
    timelinePeriod: '2026–2027',
    phaseLabel: 'Fase 6',
    includeInGaps: false,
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
          ruleId: rule.id,
          ruleTitle: rule.title,
          ruleMediaType: rule.mediaType,
          releaseRank: rule.releaseRank,
          chronologicalRank: rule.chronologicalRank,
          releaseNumber: Number.isInteger(rule.releaseRank) ? rule.releaseRank : null,
          timelinePeriod: rule.timelinePeriod,
          phaseLabel: rule.phaseLabel,
        };
      }
    }
  }

  // Fallback for custom MCU entries using their release year
  const fallbackRank = input.year && input.year > 1900 ? 1000 + input.year : 9999;
  return {
    ruleId: null,
    ruleTitle: null,
    ruleMediaType: null,
    releaseRank: fallbackRank,
    chronologicalRank: fallbackRank,
    releaseNumber: null,
    timelinePeriod: input.year ? String(input.year) : 'MCU',
    phaseLabel: 'MCU',
  };
}

export type UnifiedMcuEntry =
  | { kind: 'movie'; movie: MovieEntry; order: McuOrderMetadata }
  | { kind: 'series'; series: SeriesGroup; order: McuOrderMetadata }
  | { kind: 'missing'; rule: McuCatalogRule; order: McuOrderMetadata };

export function buildOrderedMcuList(
  movies: MovieEntry[],
  seriesGroups: SeriesGroup[],
  mode: Exclude<McuOrderMode, 'default'>,
  options?: { includeMissingGaps?: boolean; searchTerm?: string }
): UnifiedMcuEntry[] {
  const matchedRuleIds = new Set<string>();
  const combined: UnifiedMcuEntry[] = [];

  for (const movie of movies) {
    const order = getMcuOrderMetadata({
      title: movie.title,
      originalTitle: movie.originalTitle,
      fileName: movie.fileName,
      year: movie.year,
    });
    if (order.ruleId) matchedRuleIds.add(order.ruleId);
    combined.push({ kind: 'movie', movie, order });
  }

  for (const series of seriesGroups) {
    const order = getMcuOrderMetadata({
      title: series.title,
      originalTitle: series.originalTitle,
      fileName: series.episodes[0]?.fileName,
      year: series.year,
    });
    if (order.ruleId) matchedRuleIds.add(order.ruleId);
    combined.push({ kind: 'series', series, order });
  }

  if (options?.includeMissingGaps) {
    const q = stripAccents((options.searchTerm || '').trim().toLowerCase());
    for (const rule of MCU_CATALOG_RULES) {
      if (!rule.includeInGaps || matchedRuleIds.has(rule.id)) continue;
      if (q) {
        const haystack = stripAccents(`${rule.title} ${rule.year} ${rule.phaseLabel}`).toLowerCase();
        if (!haystack.includes(q)) continue;
      }
      combined.push({
        kind: 'missing',
        rule,
        order: {
          ruleId: rule.id,
          ruleTitle: rule.title,
          ruleMediaType: rule.mediaType,
          releaseRank: rule.releaseRank,
          chronologicalRank: rule.chronologicalRank,
          releaseNumber: Number.isInteger(rule.releaseRank) ? rule.releaseRank : null,
          timelinePeriod: rule.timelinePeriod,
          phaseLabel: rule.phaseLabel,
        },
      });
    }
  }

  combined.sort((a, b) => {
    const rankA =
      mode === 'chronological' ? a.order.chronologicalRank : a.order.releaseRank;
    const rankB =
      mode === 'chronological' ? b.order.chronologicalRank : b.order.releaseRank;
    if (rankA !== rankB) return rankA - rankB;

    const yearA =
      (a.kind === 'movie'
        ? a.movie.year
        : a.kind === 'series'
          ? a.series.year
          : a.rule.year) ?? 9999;
    const yearB =
      (b.kind === 'movie'
        ? b.movie.year
        : b.kind === 'series'
          ? b.series.year
          : b.rule.year) ?? 9999;
    if (yearA !== yearB) return yearA - yearB;

    const titleA =
      a.kind === 'movie'
        ? a.movie.title
        : a.kind === 'series'
          ? a.series.title
          : a.rule.title;
    const titleB =
      b.kind === 'movie'
        ? b.movie.title
        : b.kind === 'series'
          ? b.series.title
          : b.rule.title;
    return titleA.localeCompare(titleB, 'pt-BR');
  });

  return combined;
}
