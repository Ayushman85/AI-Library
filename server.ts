import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { interpretAndRecommend } from './server/geminiInterpreter.ts';
import { AI_TOOLS_DATABASE } from './src/data/aiTools.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();

  app.use(express.json({ limit: '32kb' }));

  // Simple in-memory per-IP rate guard for recommendation requests
  const requestWindowMs = 60_000;
  const maxRequestsPerWindow = 40;
  const ipBuckets = new Map<string, { count: number; resetAt: number }>();

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.get('/api/tools/meta', (_req, res) => {
    const categories = new Set<string>();
    for (const tool of AI_TOOLS_DATABASE) {
      categories.add(tool.mainCategory);
      for (const sub of tool.subcategories) categories.add(sub);
    }
    res.json({
      totalTools: AI_TOOLS_DATABASE.length,
      totalCategories: categories.size,
      lastVerified: 'Dec 2026',
    });
  });

  app.post('/api/recommend', async (req, res) => {
    const ip = req.ip || 'unknown';
    const now = Date.now();
    const bucket = ipBuckets.get(ip);
    if (!bucket || now > bucket.resetAt) {
      ipBuckets.set(ip, { count: 1, resetAt: now + requestWindowMs });
    } else if (bucket.count >= maxRequestsPerWindow) {
      res.status(429).json({
        error: 'Too many searches in a short time. Please wait a moment and try again.',
      });
      return;
    } else {
      bucket.count += 1;
    }

    const rawQuery = req.body?.query;
    if (typeof rawQuery !== 'string') {
      res.status(400).json({ error: 'Please describe the task you want to perform.' });
      return;
    }

    const query = rawQuery.trim();
    if (!query) {
      res.status(400).json({ error: 'Please describe the task you want to perform.' });
      return;
    }
    if (query.length > 600) {
      res.status(400).json({
        error: 'Task description is too long. Please keep it under 600 characters.',
      });
      return;
    }

    try {
      const result = await interpretAndRecommend(query);
      res.json(result);
    } catch {
      res.status(500).json({
        error: "We couldn't analyze your task right now. Please try again.",
      });
    }
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`AI Library server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start AI Library server:', err);
  process.exit(1);
});
