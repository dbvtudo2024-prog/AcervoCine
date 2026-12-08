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

function isAllowedPosterUrl(urlString: string): boolean {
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

interface VercelReq {
  method?: string;
  url?: string;
  query?: Record<string, string | string[] | undefined>;
}

interface VercelRes {
  status: (code: number) => VercelRes;
  setHeader: (name: string, value: string) => void;
  send: (body: Buffer | string) => void;
  end: () => void;
}

export default async function handler(req: VercelReq, res: VercelRes) {
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  if (req.method && req.method !== 'GET') {
    res.status(405).send('Method not allowed');
    return;
  }

  let rawUrl = '';
  const queryParam = req.query?.url;
  if (typeof queryParam === 'string') {
    rawUrl = queryParam;
  } else if (Array.isArray(queryParam) && queryParam[0]) {
    rawUrl = queryParam[0];
  } else if (req.url) {
    try {
      const parsed = new URL(req.url, 'http://localhost');
      rawUrl = parsed.searchParams.get('url') ?? '';
    } catch {
      rawUrl = '';
    }
  }

  if (!rawUrl || !isAllowedPosterUrl(rawUrl)) {
    res.status(400).send('Invalid poster URL');
    return;
  }

  try {
    const upstream = await fetch(rawUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0',
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
      },
    });

    if (!upstream.ok) {
      res.status(upstream.status).send('Poster unavailable');
      return;
    }

    const contentType = upstream.headers.get('content-type') || 'image/jpeg';
    const arrayBuffer = await upstream.arrayBuffer();
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, s-maxage=86400, max-age=86400');
    res.status(200).send(Buffer.from(arrayBuffer));
  } catch {
    res.status(502).send('Failed to load poster');
  }
}
