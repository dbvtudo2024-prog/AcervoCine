import { searchCatalogCandidates } from '../_lib/catalogService.js';

interface VercelReq {
  method?: string;
  body?: unknown;
}

interface VercelRes {
  status: (code: number) => VercelRes;
  json: (data: unknown) => void;
  end: () => void;
}

export default async function handler(req: VercelReq, res: VercelRes) {
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  try {
    let rawBody = req.body;
    if (Buffer.isBuffer(rawBody)) {
      rawBody = JSON.parse(rawBody.toString('utf8'));
    } else if (typeof rawBody === 'string') {
      rawBody = JSON.parse(rawBody);
    }

    const { query, year, mediaType } = (rawBody ?? {}) as {
      query?: string;
      year?: number | null;
      mediaType?: 'movie' | 'series';
    };

    if (!query || typeof query !== 'string') {
      res.status(400).json({ error: 'Termo de busca é obrigatório.' });
      return;
    }

    const resolvedType = mediaType === 'series' ? 'series' : 'movie';
    const candidates = await searchCatalogCandidates(
      query,
      typeof year === 'number' ? year : null,
      resolvedType
    );

    res.status(200).json({ candidates });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Erro na busca.';
    res.status(500).json({ error: message });
  }
}
