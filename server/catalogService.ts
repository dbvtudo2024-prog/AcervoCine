import { GoogleGenAI, ThinkingLevel } from '@google/genai';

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
  franchise?: 'dc' | 'marvel' | null;
}

interface ImdbSuggestion {
  id?: string;
  l?: string;
  q?: string;
  qid?: string;
  y?: number;
  s?: string;
  i?: {
    imageUrl?: string;
  };
}

interface TvMazeSearchResult {
  score?: number;
  show?: {
    id?: number;
    name?: string;
    premiered?: string;
    genres?: string[];
    averageRuntime?: number;
    runtime?: number;
    summary?: string;
    image?: {
      medium?: string;
      original?: string;
    };
    externals?: {
      imdb?: string;
    };
    network?: {
      name?: string;
    };
    webChannel?: {
      name?: string;
    };
  };
}

let cachedAi: GoogleGenAI | null | undefined;

function getAiClient(): GoogleGenAI | null {
  if (cachedAi !== undefined) return cachedAi;
  const key = process.env.GEMINI_API_KEY;
  if (key && key !== 'MY_GEMINI_API_KEY') {
    cachedAi = new GoogleGenAI({
      apiKey: key,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  } else {
    cachedAi = null;
  }
  return cachedAi;
}

const STOP_WORDS = new Set([
  'a',
  'o',
  'as',
  'os',
  'e',
  'de',
  'da',
  'do',
  'das',
  'dos',
  'em',
  'na',
  'no',
  'the',
  'and',
  'of',
  'in',
  'on',
  'to',
  'part',
  'parte',
]);

const GENRE_PT_MAP: Record<string, string> = {
  action: 'Ação',
  adventure: 'Aventura',
  'adventure television series': 'Aventura',
  animation: 'Animação',
  anime: 'Anime',
  biography: 'Biografia',
  comedy: 'Comédia',
  crime: 'Crime',
  documentary: 'Documentário',
  drama: 'Drama',
  'drama televisivo': 'Drama',
  family: 'Família',
  fantasy: 'Fantasia',
  history: 'História',
  horror: 'Terror',
  music: 'Música',
  musical: 'Musical',
  mystery: 'Mistério',
  'post-apocalyptic television series': 'Pós-Apocalíptico',
  romance: 'Romance',
  'sci-fi': 'Ficção Científica',
  'science-fiction': 'Ficção Científica',
  'science fiction': 'Ficção Científica',
  supernatural: 'Sobrenatural',
  thriller: 'Suspense',
  'thriller television series': 'Suspense',
  war: 'Guerra',
  western: 'Faroeste',
  espionage: 'Espionagem',
  medical: 'Médico',
  legal: 'Jurídico',
  sports: 'Esportes',
};

function translateGenreToPt(raw: string): string {
  const cleaned = raw
    .replace(/^filme de\s+/i, '')
    .replace(/^teless[eé]rie de\s+/i, '')
    .replace(/^s[eé]rie televisiva de\s+/i, '')
    .replace(/^s[eé]rie de (?:televis[aã]o de\s+)?/i, '')
    .replace(/\s+television series$/i, '')
    .trim();
  const mapped = GENRE_PT_MAP[cleaned.toLowerCase()];
  if (mapped) return mapped;
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

export function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' ')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripHtmlTags(html?: string): string {
  if (!html) return '';
  return html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
}

function scoreMatch(
  candidateTitle: string,
  candidateYear: number | null,
  queryTitle: string,
  queryYear: number | null
): number {
  const normCand = normalizeText(candidateTitle);
  const normQuery = normalizeText(queryTitle);
  let score = 0;

  if (!normCand || !normQuery) return 0;

  if (normCand === normQuery) {
    score += 100;
  } else if (normCand.includes(normQuery) || normQuery.includes(normCand)) {
    score += 75;
  } else {
    const queryWords = normQuery
      .split(' ')
      .filter((w) => w.length > 0 && !STOP_WORDS.has(w));
    const candWords = new Set(
      normCand.split(' ').filter((w) => w.length > 0 && !STOP_WORDS.has(w))
    );
    const effectiveQuery = queryWords.length > 0 ? queryWords : normQuery.split(' ').filter(Boolean);
    const hits = effectiveQuery.filter((w) => candWords.has(w)).length;
    if (effectiveQuery.length > 0) {
      score += Math.round((hits / effectiveQuery.length) * 65);
    }
  }

  if (queryYear && candidateYear) {
    const diff = Math.abs(queryYear - candidateYear);
    if (diff === 0) score += 35;
    else if (diff === 1) score += 15;
    else if (diff > 3) score -= 25;
  }

  return score;
}

function looksPortugueseTitle(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (/[áàâãéêíóôõúç]/i.test(t)) return true;
  return /\b(o|a|os|as|um|uma|de|da|do|das|dos|em|na|no|para|com|sem|entre|contra|sobre|até|após|antes|homem|mulher|aranha|capitão|américa|vingadores|liga|justiça|guerra|mundo|novo|parte|dois|três|grande|inundação|dilúvio|noite|dia|amor|vida|morte|último|última|volta|casa|cidade|reino|segredo|mistério|aventura|lenda|história|caminho|sangue|fogo|sombra|estrelas|planeta|origem|futuro|passado)\b/i.test(
    t
  );
}

function upgradeImdbPoster(url?: string): string | null {
  if (!url) return null;
  return url.replace(/\._V1_.*\.(jpg|png)$/i, '._V1_UX600_.$1');
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 8000): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'AcervoCine/1.0 (https://acervocine.local)',
        Accept: 'application/json',
      },
    });
    if (!res.ok) return null;
    const text = await res.text();
    if (!text) return null;
    return JSON.parse(text) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function translateToPortuguese(text: string): Promise<string> {
  const clean = text.trim();
  if (!clean) return '';

  const ai = getAiClient();
  if (ai) {
    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Traduza a seguinte sinopse de filme/série para português do Brasil de forma natural e fluente (retorne apenas o texto traduzido):\n\n${clean}`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });
      const out = response.text?.trim();
      if (out) return out;
    } catch {
      // Fall back to GTX below
    }
  }

  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=pt-BR&dt=t&q=${encodeURIComponent(
      clean.slice(0, 1800)
    )}`;
    const data = await fetchJsonWithTimeout<Array<Array<[string]>>>(url, 6000);
    if (Array.isArray(data?.[0])) {
      const translated = data[0].map((chunk) => chunk[0] ?? '').join('').trim();
      if (translated) return translated;
    }
  } catch {
    // Ignore translation failure
  }

  return clean;
}

export async function searchTvMaze(
  query: string,
  year: number | null
): Promise<CatalogCandidate[]> {
  const url = `https://api.tvmaze.com/search/shows?q=${encodeURIComponent(query)}`;
  const data = await fetchJsonWithTimeout<TvMazeSearchResult[]>(url);
  if (!Array.isArray(data) || data.length === 0) return [];

  return data
    .filter((item) => Boolean(item.show?.name))
    .slice(0, 6)
    .map((item) => {
      const show = item.show!;
      const premieredYear = show.premiered ? new Date(show.premiered).getUTCFullYear() : null;
      return {
        id: `tvmaze-${show.id}`,
        title: show.name ?? query,
        originalTitle: show.name ?? query,
        year: Number.isFinite(premieredYear) ? premieredYear : null,
        synopsis: stripHtmlTags(show.summary),
        posterUrl: show.image?.original || show.image?.medium || null,
        director: show.network?.name || show.webChannel?.name || '',
        cast: [],
        genres: (show.genres ?? []).map(translateGenreToPt),
        runtimeMinutes: show.averageRuntime || show.runtime || null,
        source: 'TVMaze',
        imdbId: show.externals?.imdb,
      };
    })
    .sort(
      (a, b) =>
        scoreMatch(b.title, b.year, query, year) - scoreMatch(a.title, a.year, query, year)
    );
}

export async function searchImdb(
  query: string,
  year: number | null,
  mediaType: 'movie' | 'series'
): Promise<CatalogCandidate[]> {
  const cleaned = query.trim().toLowerCase();
  if (!cleaned) return [];

  const asciiNorm = normalizeText(cleaned);
  const firstChar = asciiNorm[0]?.match(/[a-z0-9]/) ? asciiNorm[0] : 'x';
  const url = `https://v3.sg.media-imdb.com/suggestion/${firstChar}/${encodeURIComponent(
    cleaned
  )}.json`;

  const data = await fetchJsonWithTimeout<{ d?: ImdbSuggestion[] }>(url);
  if (!data?.d?.length) return [];

  const filtered = data.d.filter((item) => {
    if (!item.id?.startsWith('tt')) return false;
    if (mediaType === 'series') {
      return (
        item.qid === 'tvSeries' ||
        item.qid === 'tvMiniSeries' ||
        item.q === 'TV series' ||
        item.q === 'TV mini-series' ||
        !item.qid
      );
    }
    return (
      item.qid === 'movie' ||
      item.qid === 'tvMovie' ||
      item.qid === 'video' ||
      item.q === 'feature' ||
      !item.qid
    );
  });

  return filtered
    .slice(0, 8)
    .map((item, idx) => ({
      cand: {
        id: `imdb-${item.id}`,
        title: item.l ?? query,
        originalTitle: item.l ?? query,
        year: item.y ?? null,
        synopsis: '',
        posterUrl: upgradeImdbPoster(item.i?.imageUrl),
        director: '',
        cast: item.s
          ? item.s
              .split(',')
              .map((name) => name.trim())
              .filter(Boolean)
          : [],
        genres: [],
        runtimeMinutes: null,
        source: 'IMDb',
        imdbId: item.id,
      } satisfies CatalogCandidate,
      idx,
    }))
    .sort((a, b) => {
      const scoreA =
        scoreMatch(a.cand.title, a.cand.year, query, year) +
        (a.cand.posterUrl ? 10 : 0) -
        a.idx * 4;
      const scoreB =
        scoreMatch(b.cand.title, b.cand.year, query, year) +
        (b.cand.posterUrl ? 10 : 0) -
        b.idx * 4;
      return scoreB - scoreA;
    })
    .map((x) => x.cand);
}

async function searchImdbById(imdbId: string): Promise<CatalogCandidate | null> {
  if (!imdbId.startsWith('tt')) return null;
  const url = `https://v3.sg.media-imdb.com/suggestion/t/${encodeURIComponent(imdbId)}.json`;
  const data = await fetchJsonWithTimeout<{ d?: ImdbSuggestion[] }>(url);
  const item = data?.d?.[0];
  if (!item) return null;

  return {
    id: `imdb-${item.id ?? imdbId}`,
    title: item.l ?? '',
    originalTitle: item.l ?? '',
    year: item.y ?? null,
    synopsis: '',
    posterUrl: upgradeImdbPoster(item.i?.imageUrl),
    director: '',
    cast: item.s
      ? item.s
          .split(',')
          .map((name) => name.trim())
          .filter(Boolean)
      : [],
    genres: [],
    runtimeMinutes: null,
    source: 'IMDb',
    imdbId: item.id ?? imdbId,
  };
}

interface WikidataEnrichment {
  ptTitle?: string;
  ptLang?: string;
  enTitle?: string;
  ptWikiTitle?: string;
  enWikiTitle?: string;
  genres: string[];
  director?: string;
  runtimeMinutes?: number | null;
  franchise?: 'dc' | 'marvel' | null;
}

interface JustWatchNode {
  objectType?: string;
  content?: {
    title?: string;
    originalTitle?: string;
    originalReleaseYear?: number;
    shortDescription?: string;
    posterUrl?: string;
    runtime?: number;
    genres?: Array<{ translation?: string }>;
    credits?: Array<{ name?: string; role?: string }>;
    externalIds?: { imdbId?: string };
  };
}

function cleanJustWatchTitle(title: string, originalTitle?: string): string {
  let clean = title.trim();
  if (originalTitle) {
    const dashMatch = clean.match(/^(.+?)\s*[-–]\s*(.+)$/);
    if (dashMatch) {
      const leftNorm = normalizeText(dashMatch[1]);
      const origNorm = normalizeText(originalTitle);
      if (leftNorm && origNorm && origNorm.startsWith(leftNorm)) {
        clean = dashMatch[2].trim();
      }
    }
  }
  return clean.replace(/\s*\((?:filme|s[eé]rie.*?|film|TV series)\)$/i, '').trim();
}

function splitJustWatchGenres(genres?: Array<{ translation?: string }>): string[] {
  const out = new Set<string>();
  for (const g of genres ?? []) {
    const raw = g.translation?.trim();
    if (!raw) continue;
    for (const part of raw.split(/\s*[&,/]\s*/)) {
      const cleaned = translateGenreToPt(part);
      if (cleaned) out.add(cleaned);
    }
  }
  return Array.from(out).slice(0, 4);
}

export async function searchJustWatchBr(
  query: string,
  year: number | null,
  mediaType: 'movie' | 'series'
): Promise<CatalogCandidate[]> {
  const cleaned = query.trim();
  if (!cleaned) return [];

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);

  try {
    const res = await fetch('https://apis.justwatch.com/graphql', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'AcervoCine/1.0 (https://acervocine.local)',
      },
      body: JSON.stringify({
        query: `query GetSuggestedTitles($country: Country!, $language: Language!, $genreLang: Language!, $first: Int!, $filter: TitleFilter) {
          popularTitles(country: $country, first: $first, filter: $filter) {
            edges {
              node {
                objectType
                content(country: $country, language: $language) {
                  title
                  originalTitle
                  originalReleaseYear
                  shortDescription
                  posterUrl
                  runtime
                  genres { translation(language: $genreLang) }
                  credits { name role }
                  externalIds { imdbId }
                }
              }
            }
          }
        }`,
        variables: {
          country: 'BR',
          language: 'pt-BR',
          genreLang: 'pt',
          first: 10,
          filter: {
            searchQuery: cleaned,
            objectTypes: [mediaType === 'series' ? 'SHOW' : 'MOVIE'],
          },
        },
      }),
    });

    if (!res.ok) return [];
    const json = (await res.json()) as {
      data?: { popularTitles?: { edges?: Array<{ node?: JustWatchNode }> } };
    };

    const edges = json?.data?.popularTitles?.edges ?? [];
    return edges
      .map((edge, idx) => {
        const c = edge.node?.content;
        if (!c?.title) return null;
        const origTitle = c.originalTitle?.trim() || c.title.trim();
        const ptTitle = cleanJustWatchTitle(c.title, origTitle);
        const poster = c.posterUrl
          ? `https://images.justwatch.com${c.posterUrl
              .replace('{profile}', 's718')
              .replace('{format}', 'jpg')}`
          : null;
        const directors = (c.credits ?? [])
          .filter((cr) => cr.role === 'DIRECTOR' && cr.name)
          .map((cr) => cr.name!.trim());
        const actors = (c.credits ?? [])
          .filter((cr) => cr.role === 'ACTOR' && cr.name)
          .map((cr) => cr.name!.trim());

        const cand: CatalogCandidate = {
          id: `justwatch-${c.externalIds?.imdbId || normalizeText(ptTitle)}-${c.originalReleaseYear ?? idx}`,
          title: ptTitle,
          originalTitle: origTitle,
          year: typeof c.originalReleaseYear === 'number' ? c.originalReleaseYear : null,
          synopsis: c.shortDescription?.trim() || '',
          posterUrl: poster,
          director: directors[0] || '',
          cast: actors.slice(0, 6),
          genres: splitJustWatchGenres(c.genres),
          runtimeMinutes: typeof c.runtime === 'number' && c.runtime > 0 ? c.runtime : null,
          source: 'JustWatch PT-BR',
          imdbId: c.externalIds?.imdbId || undefined,
        };

        const bestTitleScore = Math.max(
          scoreMatch(cand.title, cand.year, cleaned, year),
          scoreMatch(cand.originalTitle, cand.year, cleaned, year)
        );
        const yearPenalty =
          year && cand.year && Math.abs(year - cand.year) > 2 ? -55 : 0;

        return {
          cand,
          rankScore: bestTitleScore + yearPenalty + (poster ? 8 : 0) - idx * 4,
        };
      })
      .filter((x): x is { cand: CatalogCandidate; rankScore: number } => Boolean(x))
      .sort((a, b) => b.rankScore - a.rankScore)
      .map((x) => x.cand);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

const MCU_WIKIDATA_QIDS = new Set([
  'Q642878',
  'Q19800491',
  'Q55029880',
  'Q55029883',
  'Q55029887',
  'Q65934818',
  'Q106970296',
  'Q113293007',
  'Q108677751',
  'Q113293002',
]);

const DCU_WIKIDATA_QIDS = new Set([
  'Q18281265',
  'Q116546053',
  'Q126912858',
]);

async function fetchWikidataByImdbId(imdbId: string): Promise<WikidataEnrichment | null> {
  if (!imdbId.startsWith('tt')) return null;
  const allFranchiseQids = [...MCU_WIKIDATA_QIDS, ...DCU_WIKIDATA_QIDS]
    .map((q) => `wd:${q}`)
    .join(' ');
  const sparql = `SELECT ?item ?itemLabel ?ptwiki ?enwiki ?genreLabel ?dirLabel ?duration ?franchiseNode WHERE {
    ?item wdt:P345 "${imdbId.replace(/[^a-zA-Z0-9]/g, '')}".
    OPTIONAL { ?ptwiki schema:about ?item ; schema:isPartOf <https://pt.wikipedia.org/> . }
    OPTIONAL { ?enwiki schema:about ?item ; schema:isPartOf <https://en.wikipedia.org/> . }
    OPTIONAL { ?item wdt:P136 ?genre . }
    OPTIONAL { ?item wdt:P57 ?dir . }
    OPTIONAL { ?item wdt:P2047 ?duration . }
    OPTIONAL {
      ?item wdt:P361|wdt:P179|wdt:P1434 ?franchiseNode .
      VALUES ?franchiseNode { ${allFranchiseQids} }
    }
    SERVICE wikibase:label { bd:serviceParam wikibase:language "pt-br,pt". }
  } LIMIT 40`;

  const url = `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(sparql)}`;
  const data = await fetchJsonWithTimeout<{
    results?: {
      bindings?: Array<{
        itemLabel?: { value?: string; 'xml:lang'?: string };
        ptwiki?: { value?: string };
        enwiki?: { value?: string };
        genreLabel?: { value?: string };
        dirLabel?: { value?: string };
        duration?: { value?: string };
        franchiseNode?: { value?: string };
      }>;
    };
  }>(url, 9000);

  const rows = data?.results?.bindings ?? [];
  if (rows.length === 0) return null;

  const first = rows[0];
  const genresSet = new Set<string>();
  let detectedFranchise: 'dc' | 'marvel' | null = null;

  for (const r of rows) {
    const g = r.genreLabel?.value;
    if (g && !g.startsWith('Q')) {
      genresSet.add(translateGenreToPt(g));
    }
    const uri = r.franchiseNode?.value;
    if (uri) {
      const qid = uri.split('/').pop() || '';
      if (MCU_WIKIDATA_QIDS.has(qid)) detectedFranchise = 'marvel';
      else if (DCU_WIKIDATA_QIDS.has(qid) && !detectedFranchise) detectedFranchise = 'dc';
    }
  }

  const ptWikiUrl = first.ptwiki?.value;
  const enWikiUrl = first.enwiki?.value;
  const ptWikiTitle = ptWikiUrl ? decodeURIComponent(ptWikiUrl.split('/wiki/').pop() || '') : undefined;
  const enWikiTitle = enWikiUrl ? decodeURIComponent(enWikiUrl.split('/wiki/').pop() || '') : undefined;
  const durationNum = first.duration?.value ? Math.round(Number(first.duration.value)) : null;

  const rawItemLabel = first.itemLabel?.value;
  const labelLang = first.itemLabel?.['xml:lang'];
  const cleanPtTitle =
    rawItemLabel &&
    !rawItemLabel.startsWith('Q') &&
    (!labelLang || labelLang.startsWith('pt'))
      ? rawItemLabel.replace(/\s*\((?:filme|s[eé]rie.*?|film|TV series)\)$/i, '').trim()
      : undefined;

  return {
    ptTitle: cleanPtTitle,
    ptLang: labelLang,
    ptWikiTitle,
    enWikiTitle,
    genres: Array.from(genresSet).slice(0, 4),
    director: first.dirLabel?.value && !first.dirLabel.value.startsWith('Q') ? first.dirLabel.value : undefined,
    runtimeMinutes: durationNum && Number.isFinite(durationNum) ? durationNum : null,
    franchise: detectedFranchise,
  };
}

function wordOverlapRatio(candidate: string, query: string): number {
  const candWords = new Set(
    normalizeText(candidate)
      .split(' ')
      .filter((w) => w.length > 2 && !STOP_WORDS.has(w))
  );
  const queryWords = normalizeText(query)
    .split(' ')
    .filter((w) => w.length > 2 && !STOP_WORDS.has(w));
  if (queryWords.length === 0) {
    const rawQ = normalizeText(query).split(' ').filter(Boolean);
    const rawC = new Set(normalizeText(candidate).split(' ').filter(Boolean));
    if (rawQ.length === 0) return 0;
    return rawQ.filter((w) => rawC.has(w)).length / rawQ.length;
  }
  const hits = queryWords.filter((w) => candWords.has(w)).length;
  return hits / queryWords.length;
}

function isMediaWikipediaEntry(
  description: string | undefined,
  extract: string,
  mediaType: 'movie' | 'series'
): boolean {
  const combined = `${description ?? ''} ${extract.slice(0, 320)}`;
  if (mediaType === 'series') {
    return /\b(s[eé]rie|teless[eé]rie|miniss[eé]rie|seriado|sitcom|telenovela|anime|programa de televis[aã]o|television series|tv series|miniseries|television show|web series|animated series)\b/i.test(
      combined
    );
  }
  return /\b(filme|longa-metragem|curta-metragem|telefilme|document[aá]rio|anima[cç][aã]o|obra cinematogr[aá]fica|film|movie|motion picture|documentary|animated feature|television film|featurette)\b/i.test(
    combined
  );
}

async function fetchWikipediaSummary(
  lang: 'pt' | 'en',
  exactTitle: string
): Promise<{ title: string; description?: string; extract: string; posterUrl: string | null } | null> {
  const summaryUrl = `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(
    exactTitle
  )}`;
  const summary = await fetchJsonWithTimeout<{
    title?: string;
    description?: string;
    extract?: string;
    type?: string;
    thumbnail?: { source?: string };
    originalimage?: { source?: string };
  }>(summaryUrl);

  if (!summary?.extract || summary.type === 'disambiguation') return null;

  return {
    title: summary.title?.replace(/\s*\((?:filme|s[eé]rie|film|TV series).*?\)$/i, '').trim() || exactTitle,
    description: summary.description,
    extract: summary.extract.trim(),
    posterUrl: summary.originalimage?.source || summary.thumbnail?.source || null,
  };
}

async function searchWikipediaSummary(
  lang: 'pt' | 'en',
  query: string,
  year: number | null,
  mediaType: 'movie' | 'series',
  trustedReferenceTitle?: string
): Promise<{
  title: string;
  extract: string;
  posterUrl: string | null;
  ptTitleFromLanglink?: string;
  matchedViaSnippet?: boolean;
} | null> {
  const suffix =
    lang === 'pt'
      ? mediaType === 'series'
        ? 'série'
        : 'filme'
      : mediaType === 'series'
        ? 'TV series'
        : 'film';

  const searchTerm = year ? `${query} ${year} ${suffix}` : `${query} ${suffix}`;
  const searchUrl = `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
    searchTerm
  )}&srlimit=5&format=json&origin=*`;

  const searchData = await fetchJsonWithTimeout<{
    query?: { search?: Array<{ title: string; snippet?: string }> };
  }>(searchUrl);

  const searchResults = searchData?.query?.search ?? [];
  if (searchResults.length === 0) return null;

  const refTargets = [query, trustedReferenceTitle].filter((v): v is string => Boolean(v?.trim()));

  for (const cand of searchResults) {
    const rawWikiTitle = cand.title;
    const cleanWikiTitle = rawWikiTitle
      .replace(/\s*\((?:filme|s[eé]rie|film|TV series).*?\)$/i, '')
      .trim();

    const bestScore = Math.max(
      ...refTargets.map((t) => scoreMatch(cleanWikiTitle, null, t, null))
    );
    const bestOverlap = Math.max(
      ...refTargets.map((t) => wordOverlapRatio(cleanWikiTitle, t))
    );
    const snippetOverlap =
      lang === 'pt' && cand.snippet
        ? wordOverlapRatio(stripHtmlTags(cand.snippet), query)
        : 0;
    const matchedViaTitle = bestScore >= 55 && bestOverlap >= 0.6;
    const matchedViaSnippet = snippetOverlap >= 0.8;

    if (!matchedViaTitle && !matchedViaSnippet) {
      continue;
    }

    const summary = await fetchWikipediaSummary(lang, rawWikiTitle);
    if (!summary) continue;

    if (!isMediaWikipediaEntry(summary.description, summary.extract, mediaType)) {
      continue;
    }

    const braMatch = summary.extract.match(/\bbra:\s*([^;)\n]+)/i);
    const localizedTitle =
      lang === 'pt' && braMatch?.[1] && wordOverlapRatio(braMatch[1], query) >= 0.7
        ? braMatch[1].trim()
        : summary.title;

    let ptTitleFromLanglink: string | undefined;
    if (lang === 'en') {
      const llUrl = `https://en.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(
        rawWikiTitle
      )}&prop=langlinks&lllang=pt&format=json&origin=*`;
      const llData = await fetchJsonWithTimeout<{
        query?: { pages?: Record<string, { langlinks?: Array<{ '*': string }> }> };
      }>(llUrl);
      const pages = llData?.query?.pages ? Object.values(llData.query.pages) : [];
      ptTitleFromLanglink = pages[0]?.langlinks?.[0]?.['*'];
    }

    return {
      title: localizedTitle,
      extract: summary.extract,
      posterUrl: summary.posterUrl,
      ptTitleFromLanglink:
        localizedTitle !== summary.title ? summary.title : ptTitleFromLanglink,
      matchedViaSnippet,
    };
  }

  return null;
}

async function resolveViaWikidataPt(
  query: string,
  mediaType: 'movie' | 'series'
): Promise<{ enTitle?: string; ptTitle?: string; imdbId?: string } | null> {
  const searchUrl = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(
    query
  )}&language=pt&uselang=pt&format=json&limit=5`;

  const searchData = await fetchJsonWithTimeout<{
    search?: Array<{ id?: string; label?: string; description?: string }>;
  }>(searchUrl);

  const candidates = searchData?.search ?? [];
  if (candidates.length === 0) return null;

  const mediaPattern =
    mediaType === 'series'
      ? /\b(s[eé]rie|televis[aã]o|tv|programa|miniss[eé]rie|series)\b/i
      : /\b(filme|longa|anima[cç][aã]o|document[aá]rio|cinema|film)\b/i;

  const picked = candidates.find(
    (c) =>
      c.description &&
      mediaPattern.test(c.description) &&
      (wordOverlapRatio(c.label || '', query) >= 0.5 || scoreMatch(c.label || '', null, query, null) >= 60)
  );
  if (!picked?.id) return null;

  const entityUrl = `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(
    picked.id
  )}&props=labels|claims&languages=en|pt|pt-br&format=json`;

  const entityData = await fetchJsonWithTimeout<{
    entities?: Record<
      string,
      {
        labels?: { en?: { value?: string }; pt?: { value?: string }; 'pt-br'?: { value?: string } };
        claims?: {
          P345?: Array<{ mainsnak?: { datavalue?: { value?: string } } }>;
        };
      }
    >;
  }>(entityUrl);

  const entity = entityData?.entities?.[picked.id];
  if (!entity) return null;

  return {
    enTitle: entity.labels?.en?.value,
    ptTitle: entity.labels?.['pt-br']?.value || entity.labels?.pt?.value || picked.label,
    imdbId: entity.claims?.P345?.[0]?.mainsnak?.datavalue?.value,
  };
}

function decodeBasicHtmlEntities(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num)))
    .replace(/\s+/g, ' ')
    .trim();
}

function extractMetaContent(html: string, key: string): string {
  const regexA = new RegExp(
    `<meta[^>]+(?:property|name)=["']${key}["'][^>]+content=["']([^"']+)["']`,
    'i'
  );
  const regexB = new RegExp(
    `<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${key}["']`,
    'i'
  );
  const match = html.match(regexA) || html.match(regexB);
  return match?.[1] ? decodeBasicHtmlEntities(match[1]) : '';
}

async function resolveImdbViaWikidataEn(
  enTitle: string,
  mediaType: 'movie' | 'series'
): Promise<string | undefined> {
  const searchUrl = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(
    enTitle
  )}&language=en&uselang=en&format=json&limit=8`;

  const searchData = await fetchJsonWithTimeout<{
    search?: Array<{ id?: string; label?: string; description?: string }>;
  }>(searchUrl, 6000);

  const candidates = searchData?.search ?? [];
  const mediaPattern =
    mediaType === 'series'
      ? /\b(series|miniseries|television|tv)\b/i
      : /\b(film|movie|documentary|miniseries|series)\b/i;

  const picked = candidates.find(
    (c) =>
      c.description &&
      mediaPattern.test(c.description) &&
      normalizeText(c.label || '') === normalizeText(enTitle)
  );
  if (!picked?.id) return undefined;

  const entityUrl = `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(
    picked.id
  )}&props=claims&format=json`;
  const entityData = await fetchJsonWithTimeout<{
    entities?: Record<
      string,
      { claims?: { P345?: Array<{ mainsnak?: { datavalue?: { value?: string } } }> } }
    >;
  }>(entityUrl, 6000);

  return entityData?.entities?.[picked.id]?.claims?.P345?.[0]?.mainsnak?.datavalue?.value;
}

export async function searchFeliz7PlayPt(
  queryTitle: string,
  subtitleContext: string
): Promise<{ candidate: CatalogCandidate; imdbCandidate?: CatalogCandidate } | null> {
  const slug = queryTitle
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
  if (!slug || slug.length < 3) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5500);
  try {
    const res = await fetch(`https://www.feliz7play.com/pt/${slug}/`, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; AcervoCine/1.0)',
        'Accept-Language': 'pt-BR,pt;q=0.9',
      },
    });
    if (!res.ok) return null;
    const html = await res.text();
    if (!html || /P[aá]gina n[aã]o encontrada/i.test(html)) return null;

    const rawPageTitle = html.match(/<title>([^<]+)<\/title>/i)?.[1] ?? '';
    const f7Title = decodeBasicHtmlEntities(rawPageTitle)
      .replace(/\s*[-–|]\s*Feliz7Play.*$/i, '')
      .trim();
    if (!f7Title) return null;

    const f7Desc =
      extractMetaContent(html, 'og:description') || extractMetaContent(html, 'description');
    const f7Image = extractMetaContent(html, 'og:image');

    if (subtitleContext) {
      const ctxOverlap = wordOverlapRatio(`${f7Title} ${f7Desc}`, subtitleContext);
      const titleExact = normalizeText(f7Title) === normalizeText(queryTitle);
      if (ctxOverlap < 0.15 && !titleExact) return null;
    } else if (scoreMatch(f7Title, null, queryTitle, null) < 75) {
      return null;
    }

    const origMatch = f7Desc.match(/^([A-Z0-9][^()]{1,60}?)\s*\(em portugu[eê]s:/i);
    const extractedOrigTitle = origMatch?.[1]?.trim() || f7Title;

    let imdbCandidate: CatalogCandidate | undefined;
    if (extractedOrigTitle && normalizeText(extractedOrigTitle) !== normalizeText(f7Title)) {
      const imdbId = await resolveImdbViaWikidataEn(extractedOrigTitle, 'movie');
      if (imdbId) {
        const imdbData = await searchImdbById(imdbId);
        if (imdbData) {
          imdbCandidate = {
            ...imdbData,
            title: f7Title,
            originalTitle: extractedOrigTitle,
          };
        }
      }
    }

    const f7Candidate: CatalogCandidate = {
      id: `feliz7play-${slug}`,
      title: f7Title,
      originalTitle: extractedOrigTitle,
      year: imdbCandidate?.year ?? null,
      synopsis: f7Desc,
      posterUrl: f7Image || null,
      director: '',
      cast: imdbCandidate?.cast ?? [],
      genres: [],
      runtimeMinutes: null,
      source: 'Feliz7Play PT-BR',
      imdbId: imdbCandidate?.imdbId,
    };

    return { candidate: f7Candidate, imdbCandidate };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

interface GeminiEnrichment {
  title?: string;
  originalTitle?: string;
  year?: number | null;
  synopsis?: string;
  director?: string;
  cast?: string[];
  genres?: string[];
  runtimeMinutes?: number | null;
}

async function enrichWithGemini(
  rawFilename: string,
  parsedTitle: string,
  parsedYear: number | null,
  mediaType: 'movie' | 'series',
  partialCandidate: CatalogCandidate | null
): Promise<GeminiEnrichment | null> {
  const ai = getAiClient();
  if (!ai) return null;

  const kindLabel = mediaType === 'series' ? 'série de TV' : 'filme';
  const creatorLabel =
    mediaType === 'series' ? 'Criador(a) ou emissora' : 'Nome do diretor ou diretora';

  try {
    const prompt = `Identifique esta ${kindLabel} a partir do arquivo local e complete a ficha catalográfica em português brasileiro (PT-BR).
Nome do arquivo: "${rawFilename}"
Título extraído: "${parsedTitle}"${parsedYear ? ` (${parsedYear})` : ''}
${partialCandidate ? `Dados parciais já encontrados: Título "${partialCandidate.title}", Ano ${partialCandidate.year ?? 'desconhecido'}, Direção/Criador "${partialCandidate.director}", Elenco "${partialCandidate.cast.join(', ')}".` : ''}

Retorne APENAS um objeto JSON válido (sem markdown extra) com os campos:
{
  "title": "Título oficial no Brasil em português",
  "originalTitle": "Título original",
  "year": 2014,
  "synopsis": "Sinopse envolvente e precisa em português do Brasil (2 a 4 frases, sem spoilers)",
  "director": "${creatorLabel}",
  "cast": ["Ator 1", "Ator 2", "Ator 3", "Ator 4"],
  "genres": ["Gênero 1", "Gênero 2"],
  "runtimeMinutes": 50
}`;

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        tools: [{ googleSearch: {} }],
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });

    const text = response.text?.trim() ?? '';
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return null;
    return JSON.parse(jsonMatch[0]) as GeminiEnrichment;
  } catch {
    return null;
  }
}

const ALLOWED_POSTER_HOSTS = [
  'mzstatic.com',
  'media-amazon.com',
  'images-amazon.com',
  'wikimedia.org',
  'tmdb.org',
  'themoviedb.org',
  'tvmaze.com',
  'images.justwatch.com',
  'justwatch.com',
  'files.adventistas.org',
  'feliz7play.com',
];

export function isAllowedPosterUrl(urlString: string): boolean {
  try {
    const parsed = new URL(urlString);
    if (parsed.protocol !== 'https:') return false;
    return ALLOWED_POSTER_HOSTS.some(
      (host) => parsed.hostname === host || parsed.hostname.endsWith(`.${host}`)
    );
  } catch {
    return false;
  }
}

export function toProxiedPoster(url: string | null): string | null {
  if (!url) return null;
  const httpsUrl = url.startsWith('http://') ? url.replace(/^http:\/\//i, 'https://') : url;
  if (isAllowedPosterUrl(httpsUrl)) {
    return `/api/poster?url=${encodeURIComponent(httpsUrl)}`;
  }
  return null;
}

export async function catalogMedia(
  title: string,
  year: number | null,
  rawFilename: string,
  mediaType: 'movie' | 'series'
): Promise<{ bestMatch: CatalogCandidate | null; alternatives: CatalogCandidate[] }> {
  const searchQuery = title.trim();
  if (!searchQuery) {
    return { bestMatch: null, alternatives: [] };
  }

  const dashSplit = searchQuery.match(/^(.+?)\s+[-–]\s+(.+)$/);
  const shortQuery =
    dashSplit && dashSplit[1].trim().split(/\s+/).length >= 2 ? dashSplit[1].trim() : '';
  const subtitleContext = dashSplit ? dashSplit[2].trim() : '';

  const [justWatchList, imdbList, tvMazeList] = await Promise.all([
    searchJustWatchBr(searchQuery, year, mediaType),
    searchImdb(searchQuery, year, mediaType),
    mediaType === 'series' ? searchTvMaze(searchQuery, year) : Promise.resolve([]),
  ]);

  let topJw = justWatchList[0] ?? null;
  let topImdb = imdbList[0] ?? null;
  let topTvMaze = tvMazeList[0] ?? null;

  const computeJwScore = (cand: CatalogCandidate | null) =>
    cand
      ? Math.max(
          scoreMatch(cand.title, cand.year, searchQuery, year),
          scoreMatch(cand.originalTitle, cand.year, searchQuery, year)
        )
      : -1;
  const isYearOk = (cand: CatalogCandidate | null) =>
    !year || !cand?.year || Math.abs(year - cand.year) <= 2;

  let jwScore = computeJwScore(topJw);
  let imdbScore = topImdb ? scoreMatch(topImdb.title, topImdb.year, searchQuery, year) : -1;
  let tvMazeScore = topTvMaze ? scoreMatch(topTvMaze.title, topTvMaze.year, searchQuery, year) : -1;

  let jwYearOk = isYearOk(topJw);
  const imdbYearOk = isYearOk(topImdb);

  const jwImplicitMatch = Boolean(topJw && topJw.posterUrl && jwYearOk && jwScore >= 40);
  const imdbImplicitMatch = Boolean(topImdb && topImdb.posterUrl && imdbYearOk && imdbScore >= 45);

  if (!jwImplicitMatch && !imdbImplicitMatch && tvMazeScore < 45) {
    const wikiBridge = await resolveViaWikidataPt(searchQuery, mediaType);
    if (wikiBridge?.imdbId || wikiBridge?.enTitle) {
      const [bridgedJw, bridgedImdb, bridgedTvMaze] = await Promise.all([
        wikiBridge.enTitle
          ? searchJustWatchBr(wikiBridge.enTitle, year, mediaType).then((r) => r[0] ?? null)
          : Promise.resolve(null),
        wikiBridge.imdbId
          ? searchImdbById(wikiBridge.imdbId)
          : wikiBridge.enTitle
            ? searchImdb(wikiBridge.enTitle, year, mediaType).then((r) => r[0] ?? null)
            : Promise.resolve(null),
        mediaType === 'series' && wikiBridge.enTitle
          ? searchTvMaze(wikiBridge.enTitle, year).then((r) => r[0] ?? null)
          : Promise.resolve(null),
      ]);

      if (bridgedJw) {
        topJw = {
          ...bridgedJw,
          title:
            bridgedJw.title !== bridgedJw.originalTitle
              ? bridgedJw.title
              : wikiBridge.ptTitle || bridgedJw.title,
        };
      }
      if (bridgedImdb?.posterUrl) {
        topImdb = {
          ...bridgedImdb,
          title: wikiBridge.ptTitle || bridgedImdb.title,
        };
        imdbScore = 95;
      }
      if (bridgedTvMaze) {
        topTvMaze = {
          ...bridgedTvMaze,
          title: wikiBridge.ptTitle || bridgedTvMaze.title,
        };
        tvMazeScore = 95;
      }
    }
  }

  jwScore = computeJwScore(topJw);
  jwYearOk = isYearOk(topJw);

  if ((!topJw || !jwYearOk || jwScore < 45) && topImdb?.originalTitle && imdbYearOk) {
    const retryJw = await searchJustWatchBr(topImdb.originalTitle, topImdb.year ?? year, mediaType);
    const matchingJw =
      retryJw.find(
        (c) =>
          (!topImdb?.imdbId || !c.imdbId || c.imdbId === topImdb.imdbId) &&
          isYearOk(c)
      ) ?? retryJw[0];
    if (matchingJw && isYearOk(matchingJw)) {
      topJw = matchingJw;
      jwScore = computeJwScore(topJw);
      jwYearOk = isYearOk(topJw);
    }
  }

  const refOriginalForSeries = topJw?.originalTitle || topImdb?.originalTitle;
  if (mediaType === 'series' && (!topTvMaze || tvMazeScore < 45) && refOriginalForSeries) {
    const retryTvMaze = await searchTvMaze(refOriginalForSeries, topJw?.year ?? topImdb?.year ?? year);
    if (retryTvMaze[0]) {
      topTvMaze = retryTvMaze[0];
      tvMazeScore = 90;
    }
  }

  let merged: CatalogCandidate | null = null;
  let synopsisLanguage: 'pt' | 'en' | 'none' = 'none';
  let hasVerifiedPtTitle = false;

  const useJustWatchPrimary = Boolean(
    topJw &&
      jwYearOk &&
      (jwScore >= 55 ||
        (topJw.imdbId &&
          topImdb?.imdbId &&
          topJw.imdbId === topImdb.imdbId &&
          Math.max(jwScore, imdbScore) >= 40))
  );

  if (useJustWatchPrimary && topJw) {
    const matchedImdb =
      topImdb &&
      (!topJw.imdbId || !topImdb.imdbId || topJw.imdbId === topImdb.imdbId) &&
      imdbYearOk
        ? topImdb
        : null;

    merged = {
      ...topJw,
      posterUrl: topJw.posterUrl || matchedImdb?.posterUrl || topTvMaze?.posterUrl || null,
      cast: topJw.cast.length ? topJw.cast : matchedImdb?.cast.length ? matchedImdb.cast : topTvMaze?.cast ?? [],
      genres: topJw.genres.length ? topJw.genres : topTvMaze?.genres ?? [],
      director: topJw.director || topTvMaze?.director || '',
      runtimeMinutes: topJw.runtimeMinutes ?? topTvMaze?.runtimeMinutes ?? null,
      imdbId: topJw.imdbId || matchedImdb?.imdbId || topTvMaze?.imdbId,
    };
    hasVerifiedPtTitle =
      normalizeText(merged.title) !== normalizeText(merged.originalTitle) ||
      looksPortugueseTitle(merged.title);
    if (merged.synopsis) synopsisLanguage = 'pt';
  } else if (mediaType === 'series' && topTvMaze && tvMazeScore >= 45) {
    merged = {
      ...topTvMaze,
      posterUrl: topImdb?.posterUrl || topTvMaze.posterUrl || null,
      cast: topImdb?.cast.length ? topImdb.cast : topTvMaze.cast,
      imdbId: topImdb?.imdbId || topTvMaze.imdbId,
    };
    if (merged.synopsis) synopsisLanguage = 'en';
  } else if (topImdb && (imdbScore >= 45 || imdbImplicitMatch)) {
    merged = {
      ...topImdb,
      genres: topTvMaze?.genres ?? [],
      director: topTvMaze?.director ?? '',
      runtimeMinutes: topTvMaze?.runtimeMinutes ?? null,
    };
  }

  if (merged?.imdbId) {
    const wd = await fetchWikidataByImdbId(merged.imdbId);
    if (wd) {
      if (
        !hasVerifiedPtTitle &&
        wd.ptTitle &&
        looksPortugueseTitle(wd.ptTitle) &&
        normalizeText(wd.ptTitle) !== normalizeText(merged.originalTitle)
      ) {
        merged.title = wd.ptTitle;
        hasVerifiedPtTitle = true;
      }
      if (wd.franchise) merged.franchise = wd.franchise;
      if (wd.genres.length > 0 && merged.genres.length === 0) merged.genres = wd.genres;
      if (wd.director && !merged.director) merged.director = wd.director;
      if (wd.runtimeMinutes && !merged.runtimeMinutes) merged.runtimeMinutes = wd.runtimeMinutes;

      if (wd.ptWikiTitle && (!merged.synopsis || synopsisLanguage !== 'pt' || !hasVerifiedPtTitle || !merged.posterUrl)) {
        const ptWiki = await fetchWikipediaSummary('pt', wd.ptWikiTitle);
        if (ptWiki?.extract) {
          if (
            !hasVerifiedPtTitle &&
            ptWiki.title &&
            normalizeText(ptWiki.title) !== normalizeText(merged.originalTitle)
          ) {
            merged.title = ptWiki.title;
            hasVerifiedPtTitle = true;
          }
          if (!merged.synopsis || synopsisLanguage !== 'pt') {
            merged.synopsis = ptWiki.extract;
            synopsisLanguage = 'pt';
          }
          if (!merged.posterUrl && ptWiki.posterUrl) {
            merged.posterUrl = ptWiki.posterUrl;
          }
        }
      }

      if (synopsisLanguage === 'none' && wd.enWikiTitle) {
        const enWiki = await fetchWikipediaSummary('en', wd.enWikiTitle);
        if (enWiki?.extract) {
          merged.synopsis = enWiki.extract;
          synopsisLanguage = 'en';
        }
      }
    }
  }

  if (synopsisLanguage !== 'pt' || !hasVerifiedPtTitle) {
    const directPtWiki = await searchWikipediaSummary(
      'pt',
      merged?.title || searchQuery,
      merged?.year ?? year,
      mediaType,
      merged?.originalTitle
    );

    if (directPtWiki?.extract) {
      if (!merged) {
        const directScore = scoreMatch(directPtWiki.title, null, searchQuery, null);
        const directOverlap = wordOverlapRatio(directPtWiki.title, searchQuery);
        const extractOverlap = wordOverlapRatio(directPtWiki.extract, searchQuery);
        if ((directScore >= 60 && directOverlap >= 0.6) || extractOverlap >= 0.8 || directPtWiki.matchedViaSnippet) {
          const origLookup = directPtWiki.ptTitleFromLanglink || directPtWiki.title;
          const [jwFallback, imdbFallback] = await Promise.all([
            searchJustWatchBr(origLookup, year, mediaType).then((r) => r[0] ?? null),
            searchImdb(origLookup, year, mediaType).then((r) => r[0] ?? null),
          ]);
          const matchedJw = jwFallback && isYearOk(jwFallback) ? jwFallback : null;
          const matchedImdb = imdbFallback && isYearOk(imdbFallback) ? imdbFallback : null;
          merged = {
            id: matchedJw?.id || matchedImdb?.id || `wiki-pt-${directPtWiki.title}`,
            title:
              matchedJw && (looksPortugueseTitle(matchedJw.title) || matchedJw.title !== matchedJw.originalTitle)
                ? matchedJw.title
                : directPtWiki.title,
            originalTitle: matchedJw?.originalTitle || matchedImdb?.originalTitle || origLookup,
            year: matchedJw?.year ?? matchedImdb?.year ?? year,
            synopsis: matchedJw?.synopsis || directPtWiki.extract,
            posterUrl: matchedJw?.posterUrl || matchedImdb?.posterUrl || directPtWiki.posterUrl,
            director: matchedJw?.director || '',
            cast: matchedJw?.cast?.length ? matchedJw.cast : matchedImdb?.cast ?? [],
            genres: matchedJw?.genres ?? [],
            runtimeMinutes: matchedJw?.runtimeMinutes ?? null,
            source: matchedJw ? matchedJw.source : 'Wikipédia PT',
            imdbId: matchedJw?.imdbId || matchedImdb?.imdbId,
          };
          hasVerifiedPtTitle = true;
          synopsisLanguage = 'pt';
        }
      } else {
        if (
          !hasVerifiedPtTitle &&
          directPtWiki.title &&
          (!merged.originalTitle ||
            normalizeText(directPtWiki.title) !== normalizeText(merged.originalTitle))
        ) {
          merged.title = directPtWiki.title;
          hasVerifiedPtTitle = true;
        }
        if (synopsisLanguage !== 'pt') {
          merged.synopsis = directPtWiki.extract;
          synopsisLanguage = 'pt';
        }
        if (!merged.posterUrl && directPtWiki.posterUrl) {
          merged.posterUrl = directPtWiki.posterUrl;
        }
      }
    } else if (!merged || synopsisLanguage === 'none' || !hasVerifiedPtTitle) {
      const enWiki = await searchWikipediaSummary(
        'en',
        merged?.originalTitle || searchQuery,
        merged?.year ?? year,
        mediaType,
        merged?.title
      );
      if (enWiki?.ptTitleFromLanglink) {
        const linkedPt = await fetchWikipediaSummary('pt', enWiki.ptTitleFromLanglink);
        if (linkedPt?.extract && merged) {
          if (synopsisLanguage !== 'pt') {
            merged.synopsis = linkedPt.extract;
            synopsisLanguage = 'pt';
          }
          if (
            !hasVerifiedPtTitle &&
            linkedPt.title &&
            normalizeText(linkedPt.title) !== normalizeText(merged.originalTitle)
          ) {
            merged.title = linkedPt.title;
            hasVerifiedPtTitle = true;
          }
        }
      }
      if (synopsisLanguage !== 'pt' && enWiki?.extract) {
        if (!merged) {
          const enScore = scoreMatch(enWiki.title, null, searchQuery, null);
          const enOverlap = wordOverlapRatio(enWiki.title, searchQuery);
          if (enScore >= 60 && enOverlap >= 0.6) {
            merged = {
              id: `wiki-en-${enWiki.title}`,
              title: looksPortugueseTitle(searchQuery) ? searchQuery : enWiki.title,
              originalTitle: enWiki.title,
              year,
              synopsis: enWiki.extract,
              posterUrl: enWiki.posterUrl,
              director: '',
              cast: [],
              genres: [],
              runtimeMinutes: null,
              source: 'Wikipédia',
            };
            synopsisLanguage = 'en';
          }
        } else if (!merged.synopsis) {
          merged.synopsis = enWiki.extract;
          synopsisLanguage = 'en';
        }
      }
    }
  }

  const extraAlternatives: CatalogCandidate[] = [];
  if (!merged) {
    const f7Result = await searchFeliz7PlayPt(shortQuery || searchQuery, subtitleContext);
    if (f7Result) {
      const { candidate: f7Cand, imdbCandidate } = f7Result;
      let wdDetails: WikidataEnrichment | null = null;
      if (imdbCandidate?.imdbId) {
        wdDetails = await fetchWikidataByImdbId(imdbCandidate.imdbId);
      }
      merged = {
        ...f7Cand,
        year: imdbCandidate?.year ?? f7Cand.year,
        posterUrl: imdbCandidate?.posterUrl || f7Cand.posterUrl,
        director: wdDetails?.director || f7Cand.director,
        genres: wdDetails?.genres?.length ? wdDetails.genres : f7Cand.genres,
        runtimeMinutes: wdDetails?.runtimeMinutes ?? f7Cand.runtimeMinutes,
        cast: imdbCandidate?.cast?.length ? imdbCandidate.cast : f7Cand.cast,
      };
      hasVerifiedPtTitle = true;
      if (merged.synopsis) synopsisLanguage = 'pt';
      extraAlternatives.push(f7Cand);
      if (imdbCandidate) extraAlternatives.push(imdbCandidate);
    }
  }

  const ai = getAiClient();
  if (ai && (!merged || synopsisLanguage !== 'pt' || !merged.director || !hasVerifiedPtTitle)) {
    const enriched = await enrichWithGemini(rawFilename, searchQuery, year, mediaType, merged);
    if (enriched) {
      if (!merged) {
        merged = {
          id: `gemini-${Date.now()}`,
          title: enriched.title || searchQuery,
          originalTitle: enriched.originalTitle || searchQuery,
          year: enriched.year ?? year,
          synopsis: enriched.synopsis || '',
          posterUrl: topJw?.posterUrl || topImdb?.posterUrl || topTvMaze?.posterUrl || null,
          director: enriched.director || '',
          cast: enriched.cast || [],
          genres: enriched.genres || [],
          runtimeMinutes: enriched.runtimeMinutes ?? null,
          source: 'Busca Web',
        };
        if (merged.synopsis) synopsisLanguage = 'pt';
        if (enriched.title) hasVerifiedPtTitle = true;
      } else {
        if (enriched.title) {
          merged.title = enriched.title;
          hasVerifiedPtTitle = true;
        }
        merged.originalTitle = enriched.originalTitle || merged.originalTitle;
        merged.year = enriched.year ?? merged.year;
        if (enriched.synopsis) {
          merged.synopsis = enriched.synopsis;
          synopsisLanguage = 'pt';
        }
        merged.director = enriched.director || merged.director;
        if (enriched.cast?.length) merged.cast = enriched.cast;
        if (enriched.genres?.length) merged.genres = enriched.genres;
        merged.runtimeMinutes = enriched.runtimeMinutes ?? merged.runtimeMinutes;
      }

      if (!merged.posterUrl && (enriched.originalTitle || enriched.title)) {
        const retryJw = await searchJustWatchBr(
          enriched.title || enriched.originalTitle || searchQuery,
          merged.year,
          mediaType
        );
        if (retryJw[0]?.posterUrl) {
          merged.posterUrl = retryJw[0].posterUrl;
          merged.imdbId = merged.imdbId || retryJw[0].imdbId;
        } else {
          const retryImdb = await searchImdb(
            enriched.originalTitle || enriched.title || searchQuery,
            merged.year,
            mediaType
          );
          if (retryImdb[0]?.posterUrl) {
            merged.posterUrl = retryImdb[0].posterUrl;
            merged.imdbId = retryImdb[0].imdbId;
          }
        }
      }
    }
  }

  if (merged && !hasVerifiedPtTitle) {
    const queryDiffersFromOriginal =
      normalizeText(searchQuery) !== normalizeText(merged.originalTitle) &&
      scoreMatch(merged.originalTitle, null, searchQuery, null) < 55;
    if (
      (looksPortugueseTitle(searchQuery) && !looksPortugueseTitle(merged.title)) ||
      (queryDiffersFromOriginal &&
        normalizeText(merged.title) === normalizeText(merged.originalTitle))
    ) {
      merged.title = searchQuery;
    }
  }

  if (merged && merged.synopsis && synopsisLanguage === 'en') {
    merged.synopsis = await translateToPortuguese(merged.synopsis);
  }

  const allAlternatives = [...extraAlternatives, ...justWatchList, ...imdbList, ...tvMazeList]
    .filter((item) => item.posterUrl || item.synopsis)
    .slice(0, 12)
    .map((item) => ({
      ...item,
      posterUrl: toProxiedPoster(item.posterUrl),
    }));

  if (merged) {
    merged = {
      ...merged,
      posterUrl: toProxiedPoster(merged.posterUrl),
    };
  }

  return { bestMatch: merged, alternatives: allAlternatives };
}

export async function searchCatalogCandidates(
  query: string,
  year: number | null,
  mediaType: 'movie' | 'series'
): Promise<CatalogCandidate[]> {
  const dashParts = query.match(/^(.+?)\s+[-–]\s+(.+)$/);
  const shortQ =
    dashParts && dashParts[1].trim().split(/\s+/).length >= 2 ? dashParts[1].trim() : '';
  const subCtx = dashParts ? dashParts[2].trim() : '';

  const [justWatchList, imdbList, tvMazeList, feliz7Result] = await Promise.all([
    searchJustWatchBr(query, year, mediaType),
    searchImdb(query, year, mediaType),
    mediaType === 'series' ? searchTvMaze(query, year) : Promise.resolve([]),
    searchFeliz7PlayPt(shortQ || query, subCtx),
  ]);

  const combined: CatalogCandidate[] = [];
  const seen = new Set<string>();

  const feliz7List = feliz7Result
    ? [feliz7Result.imdbCandidate, feliz7Result.candidate].filter(
        (x): x is CatalogCandidate => Boolean(x)
      )
    : [];

  for (const item of [...feliz7List, ...justWatchList, ...tvMazeList, ...imdbList]) {
    const key = `${item.imdbId || normalizeText(item.title)}-${item.year ?? ''}-${item.source}`;
    if (!seen.has(key) || item.posterUrl) {
      seen.add(key);
      combined.push({
        ...item,
        posterUrl: toProxiedPoster(item.posterUrl),
      });
    }
  }

  return Promise.all(
    combined.slice(0, 12).map(async (c) => {
      if (c.synopsis && c.source === 'TVMaze') {
        return { ...c, synopsis: await translateToPortuguese(c.synopsis) };
      }
      return c;
    })
  );
}
