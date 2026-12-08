import { catalogMedia } from './_lib/catalogService.js';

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

    const { title, year, rawFilename, mediaType } = (rawBody ?? {}) as {
      title?: string;
      year?: number | null;
      rawFilename?: string;
      mediaType?: 'movie' | 'series';
    };

    if (!title || typeof title !== 'string') {
      res.status(400).json({ error: 'Título é obrigatório.' });
      return;
    }

    const resolvedType = mediaType === 'series' ? 'series' : 'movie';
    const result = await catalogMedia(
      title,
      typeof year === 'number' ? year : null,
      typeof rawFilename === 'string' ? rawFilename : title,
      resolvedType
    );

    res.status(200).json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Erro ao catalogar mídia.';
    res.status(500).json({ error: message });
  }
}
