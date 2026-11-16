/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * Swasthya Wallet - Full-Stack Express + Vite Server Entrypoint (Port 3000 / Render PORT)
 * Official Slogan: Digital Health Locker for Citizens
 */

import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createAuthRouter } from './server/authRoutes.ts';
import { createCitizenAuthStore } from './server/authStore.ts';
import { isCorsOriginAllowed } from './server/cors.ts';

const PORT = Number(process.env.PORT || 3000);
const HOST = '0.0.0.0';
const IS_PROD = process.env.NODE_ENV === 'production';

async function startServer(): Promise<void> {
  const store = createCitizenAuthStore();
  await store.initialize();
  const storageInfo = store.getStorageInfo();
  if (storageInfo.backend !== 'external-postgres-required') {
    await store.checkConnectivity();
  }

  const app = express();
  app.set('trust proxy', 1);

  app.get('/healthz', (_req, res) => {
    res.status(200).json({
      ok: true,
      mode: IS_PROD ? 'production' : 'development',
      authStorage: storageInfo.backend,
    });
  });

  app.use((req, res, next) => {
    const origin = req.headers.origin;
    const requestHost = req.get('x-forwarded-host') || req.get('host') || '';
    if (origin && isCorsOriginAllowed({ origin, requestHost })) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    if (req.method === 'OPTIONS') {
      return res.sendStatus(204);
    }
    return next();
  });

  app.use(express.json({ limit: '64kb' }));

  const { router: authRouter } = createAuthRouter({ store });
  app.use('/api/auth', authRouter);

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir, { index: false }));
    app.get('*', (_req, res) => {
      const indexPath = path.join(distDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        res.status(404).send('Production bundle missing. Run npm run build first.');
      }
    });
  }

  const server = app.listen(PORT, HOST, () => {
    console.log(
      `[Swasthya Wallet] Server running on http://${HOST}:${PORT} (${IS_PROD ? 'production' : 'development'}, auth-db=${storageInfo.backend})`
    );
  });

  const shutdown = (signal: string) => {
    console.log(`[Swasthya Wallet] Received ${signal}, closing HTTP server & auth database pool...`);
    server.close(async () => {
      await store.close().catch(() => {});
      process.exit(0);
    });
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('[Swasthya Wallet] Server startup failure:', err);
  process.exit(1);
});
