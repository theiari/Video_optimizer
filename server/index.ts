import cors from 'cors';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AppDatabase } from './db.js';
import { OptimizerEngine } from './optimizer.js';
import { createApiRouter } from './routes.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 8484);

export function createApp(dbPath?: string) {
  const db = new AppDatabase(dbPath);
  const resetCount = db.resetInterruptedJobs();
  const engine = new OptimizerEngine(db);

  if (resetCount > 0) {
    engine.addLog('warn', `Reset ${resetCount} interrupted job(s) back to pending`);
  }

  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '1mb' }));

  app.use('/api', createApiRouter(db, engine));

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

  return { app, db, engine };
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  const { app, db, engine } = createApp();
  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Video Optimizer listening on http://0.0.0.0:${PORT}`);
  });

  const shutdown = () => {
    engine.stopAll();
    server.close(() => {
      db.close();
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
