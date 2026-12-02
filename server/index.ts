import cors from 'cors';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AppDatabase } from './db.js';
import { NotificationService } from './notifications.js';
import { OptimizerEngine } from './optimizer.js';
import { createApiRouter } from './routes.js';
import { LibraryWatcher } from './watcher.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 8484);

export function createApp(dbPath?: string) {
  const db = new AppDatabase(dbPath);
  const resetCount = db.resetInterruptedJobs();
  const notifications = new NotificationService();
  const engine = new OptimizerEngine(db, notifications);
  const watcher = new LibraryWatcher(db, engine);

  if (resetCount > 0) {
    engine.addLog('warn', `Reset ${resetCount} interrupted job(s) back to pending`);
  }

  void engine.cleanupStaleTempFiles();
  watcher.syncWatchers();

  const app = express();
  app.use((_req, res, next) => {
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self' data:; frame-ancestors 'self'"
    );
    next();
  });
  app.use(cors());
  app.use(express.json({ limit: '1mb' }));

  app.use('/api', createApiRouter(db, engine, watcher, notifications));

  // Serve built frontend in production (dist/server/index.js -> ../web)
  const webDistCandidates = [
    path.resolve(__dirname, '../web'),
    path.resolve(process.cwd(), 'dist/web'),
  ];
  const webDistDir = webDistCandidates.find((dir) => fs.existsSync(path.join(dir, 'index.html')));

  if (webDistDir) {
    app.use(express.static(webDistDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api')) {
        next();
        return;
      }
      res.sendFile(path.join(webDistDir, 'index.html'));
    });
  }

  return { app, db, engine, watcher };
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  const { app, db, engine, watcher } = createApp();
  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Video Optimizer listening on http://0.0.0.0:${PORT}`);
  });

  const shutdown = () => {
    watcher.closeAll();
    engine.shutdown();
    server.close(() => {
      db.close();
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
