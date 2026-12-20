import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import app from './src/app.js';
import cfg from './src/config.js';
import db from './src/db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = cfg.port;

async function startServer() {
  await db.init();

  if (!cfg.adminKey) {
    console.warn('NOTE: ADMIN_KEY is not set in environment; first-run admin setup is active at /admin.');
  }

  const serverApp = express();
  serverApp.set('trust proxy', 1);

  // Payment verifier APIs, /admin, and /pay/:id routes
  serverApp.use(app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    serverApp.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    serverApp.use(express.static(distDir));
    serverApp.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  serverApp.listen(PORT, '0.0.0.0', () => {
    console.log(`PayVerify SMS running on http://0.0.0.0:${PORT} (storage: ${db.mode})`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
