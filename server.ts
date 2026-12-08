import dotenv from 'dotenv';
import express from 'express';
import type { Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  catalogMedia,
  isAllowedPosterUrl,
  searchCatalogCandidates,
} from './api/_lib/catalogService.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.post('/api/catalog', async (req: Request, res: Response) => {
    try {
      const { title, year, rawFilename, mediaType } = req.body as {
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

      res.json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Erro ao catalogar mídia.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/catalog/search', async (req: Request, res: Response) => {
    try {
      const { query, year, mediaType } = req.body as {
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

      res.json({ candidates });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Erro na busca.';
      res.status(500).json({ error: message });
    }
  });

  app.get('/api/poster', async (req: Request, res: Response) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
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
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(Buffer.from(arrayBuffer));
    } catch {
      res.status(502).send('Failed to load poster');
    }
  });

  const distDir = path.resolve(__dirname, 'dist');
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(distDir);

  if (isProd) {
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Acervo Cine server listening on http://localhost:${PORT}`);
  });
}

startServer();
