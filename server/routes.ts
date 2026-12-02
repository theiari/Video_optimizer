import { Router } from 'express';
import fs from 'node:fs/promises';
import type { AppDatabase } from './db.js';
import { buildFfmpegArgs, detectCapabilities } from './ffprobe.js';
import { NotificationService } from './notifications.js';
import type { OptimizerEngine } from './optimizer.js';
import { browseDirectory, scanLibrary } from './scanner.js';
import { sse } from './sse.js';
import type { LibrarySettingsOverride } from './types.js';
import type { LibraryWatcher } from './watcher.js';

export function createApiRouter(
  db: AppDatabase,
  engine: OptimizerEngine,
  watcher?: LibraryWatcher,
  notifications = new NotificationService()
): Router {
  const router = Router();

  router.get('/health', (_req, res) => {
    res.json({ ok: true, timestamp: new Date().toISOString() });
  });

  router.get('/capabilities', async (_req, res) => {
    const caps = await detectCapabilities();
    res.json(caps);
  });

  router.get('/events', (req, res) => {
    sse.addClient(res);
    res.write(`event: dashboard\ndata: ${JSON.stringify(engine.getSummary())}\n\n`);
    const heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(heartbeat);
      }
    }, 20000);
    req.on('close', () => clearInterval(heartbeat));
  });

  router.get('/dashboard', (_req, res) => {
    res.json(engine.getSummary());
  });

  // Queue controls
  router.post('/queue/start', (_req, res) => {
    engine.start();
    res.json(engine.getSummary());
  });

  router.post('/queue/pause', (_req, res) => {
    engine.pause();
    res.json(engine.getSummary());
  });

  router.post('/queue/stop', (_req, res) => {
    engine.stopAll();
    res.json(engine.getSummary());
  });

  // Jobs
  router.get('/jobs', (req, res) => {
    const status = typeof req.query.status === 'string' ? req.query.status : 'all';
    const limit = Number(req.query.limit ?? 500) || 500;
    res.json(db.listJobs(status, limit));
  });

  router.post('/jobs/:id/cancel', (req, res) => {
    const id = Number(req.params.id);
    const ok = engine.cancelJob(id);
    if (!ok) {
      res.status(404).json({ error: 'Job not active or pending' });
      return;
    }
    res.json({ ok: true });
  });

  router.post('/jobs/:id/skip', (req, res) => {
    const id = Number(req.params.id);
    const ok = engine.skipJob(id);
    if (!ok) {
      res.status(404).json({ error: 'Job not active or pending' });
      return;
    }
    res.json({ ok: true });
  });

  router.post('/jobs/:id/retry', (req, res) => {
    const id = Number(req.params.id);
    const ok = db.retryJob(id);
    if (!ok) {
      res.status(400).json({ error: 'Job cannot be retried' });
      return;
    }
    engine.emitDashboard(true);
    sse.emit('jobs_changed', {});
    res.json({ ok: true });
  });

  router.delete('/jobs/:id', (req, res) => {
    const id = Number(req.params.id);
    const ok = db.deleteJob(id);
    if (!ok) {
      res.status(400).json({ error: 'Cannot delete active or missing job' });
      return;
    }
    engine.emitDashboard(true);
    sse.emit('jobs_changed', {});
    res.json({ ok: true });
  });

  router.post('/jobs/retry-failed', (_req, res) => {
    const count = db.retryFailedJobs();
    engine.emitDashboard(true);
    sse.emit('jobs_changed', {});
    res.json({ count });
  });

  router.post('/jobs/clear-finished', (_req, res) => {
    const count = db.clearFinishedJobs();
    engine.emitDashboard(true);
    sse.emit('jobs_changed', {});
    res.json({ count });
  });

  router.post('/jobs/clear-pending', (_req, res) => {
    const count = db.clearPendingJobs();
    engine.emitDashboard(true);
    sse.emit('jobs_changed', {});
    res.json({ count });
  });

  // Libraries
  router.get('/libraries', (_req, res) => {
    res.json(db.listLibraries());
  });

  router.post('/libraries', async (req, res) => {
    const body = req.body as {
      name?: string;
      path?: string;
      includeSubfolders?: boolean;
      extensions?: string[];
      enabled?: boolean;
      watchEnabled?: boolean;
      settingsOverrides?: LibrarySettingsOverride | null;
    };

    if (!body?.path || typeof body.path !== 'string') {
      res.status(400).json({ error: 'Folder path is required' });
      return;
    }

    try {
      const stat = await fs.stat(body.path);
      if (!stat.isDirectory()) {
        res.status(400).json({ error: 'Path must be a directory' });
        return;
      }
    } catch {
      res.status(400).json({ error: `Directory does not exist: ${body.path}` });
      return;
    }

    try {
      const lib = db.createLibrary({
        name: body.name ?? '',
        path: body.path,
        includeSubfolders: body.includeSubfolders,
        extensions: body.extensions,
        enabled: body.enabled,
        watchEnabled: body.watchEnabled,
        settingsOverrides: body.settingsOverrides,
      });
      watcher?.syncWatchers();
      res.status(201).json(lib);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create library';
      res.status(400).json({ error: msg });
    }
  });

  router.put('/libraries/:id', (req, res) => {
    const id = Number(req.params.id);
    const updated = db.updateLibrary(id, req.body);
    if (!updated) {
      res.status(404).json({ error: 'Library not found' });
      return;
    }
    watcher?.restartLibraryWatcher(id);
    res.json(updated);
  });

  router.delete('/libraries/:id', (req, res) => {
    const id = Number(req.params.id);
    const ok = db.deleteLibrary(id);
    if (!ok) {
      res.status(404).json({ error: 'Library not found' });
      return;
    }
    watcher?.syncWatchers();
    res.json({ ok: true });
  });

  router.post('/libraries/:id/scan', async (req, res) => {
    const id = Number(req.params.id);
    const lib = db.getLibrary(id);
    if (!lib) {
      res.status(404).json({ error: 'Library not found' });
      return;
    }

    const queueCandidates =
      typeof req.body?.queueCandidates === 'boolean' ? req.body.queueCandidates : true;
    const result = await scanLibrary(db, lib, { queueCandidates });
    engine.addLog(
      'info',
      `Scanned "${lib.name}": ${result.scannedFiles} videos (${result.hevcFiles} HEVC, ${result.queuedFiles} queued)`
    );
    engine.emitDashboard(true);
    sse.emit('jobs_changed', {});

    const settings = db.getSettings();
    if (settings.autoStartQueue && result.queuedFiles > 0) {
      engine.start();
    }

    res.json({ library: db.getLibrary(id), result });
  });

  router.post('/libraries/scan-all', async (_req, res) => {
    const libs = db.listLibraries().filter((l) => l.enabled);
    const results = [];
    let totalQueued = 0;
    for (const lib of libs) {
      const result = await scanLibrary(db, lib, { queueCandidates: true });
      results.push(result);
      totalQueued += result.queuedFiles;
    }
    engine.addLog('info', `Scanned ${libs.length} enabled libraries (${totalQueued} queued)`);
    engine.emitDashboard(true);
    sse.emit('jobs_changed', {});

    const settings = db.getSettings();
    if (settings.autoStartQueue && totalQueued > 0) {
      engine.start();
    }

    res.json({ results, libraries: db.listLibraries() });
  });

  // Filesystem folder browser for Unraid / Docker volume picking
  router.get('/fs/browse', async (req, res) => {
    const target = typeof req.query.path === 'string' ? req.query.path : undefined;
    try {
      const listing = await browseDirectory(target);
      res.json(listing);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to browse directory';
      res.status(400).json({ error: msg });
    }
  });

  // Stats & Notifications
  router.get('/stats', (_req, res) => {
    res.json(db.getStats());
  });

  router.post('/notifications/test', async (req, res) => {
    const settings = { ...db.getSettings(), ...(req.body?.settings ?? {}) };
    const result = await notifications.send(settings, {
      event: 'test',
      level: 'info',
      title: 'HEVC Video Optimizer Test',
      message: 'Webhook and browser notifications are configured properly!',
    });
    if (result.error) {
      res.status(400).json({ ok: false, error: result.error });
      return;
    }
    res.json({ ok: true, sentWebhook: result.sentWebhook });
  });

  // Settings
  router.get('/settings', (_req, res) => {
    res.json(db.getSettings());
  });

  router.put('/settings', (req, res) => {
    const updated = db.saveSettings(req.body ?? {});
    engine.addLog(
      'info',
      `Settings updated (${updated.encoder}, ${updated.rateControl}, ${updated.bitDepthMode}, ${updated.concurrency} runner(s))`
    );
    engine.emitDashboard(true);
    res.json(updated);
  });

  router.post('/settings/preview-command', (req, res) => {
    const sampleBitDepth = Number(req.body?.sampleBitDepth ?? 8);
    const settings = { ...db.getSettings(), ...(req.body?.settings ?? {}) };
    const sampleProbe = {
      durationSec: 3600,
      videoCodec: 'h264',
      videoProfile: sampleBitDepth >= 10 ? 'High 10' : 'High',
      width: 1920,
      height: 1080,
      bitrate: 10_000_000,
      pixelFormat: sampleBitDepth >= 10 ? 'yuv420p10le' : 'yuv420p',
      bitDepth: sampleBitDepth,
      isHdr: false,
      isDolbyVision: false,
      dolbyVisionProfile: null,
      colorPrimaries: null,
      colorTransfer: null,
      colorSpace: null,
      audioStreams: [{ index: 1, codec: 'dts', language: 'eng', channels: 6 }],
      subtitleStreams: [{ index: 2, codec: 'subrip', language: 'eng' }],
    };

    const useTwoPass = Boolean(settings.twoPass && settings.rateControl === 'bitrate');
    if (useTwoPass) {
      const pass1Args = buildFfmpegArgs(
        '/media/Movies/Sample.mkv',
        '/dev/null',
        settings,
        sampleProbe,
        { pass: 1, passLogFile: '/media/Movies/.opti-pass' }
      );
      const pass2Args = buildFfmpegArgs(
        '/media/Movies/Sample.mkv',
        '/media/Movies/.opti-tmp.mkv',
        settings,
        sampleProbe,
        { pass: 2, passLogFile: '/media/Movies/.opti-pass' }
      );
      res.json({
        command: `Pass 1: ffmpeg ${pass1Args.join(' ')}\nPass 2: ffmpeg ${pass2Args.join(' ')}`,
      });
      return;
    }

    const args = buildFfmpegArgs(
      '/media/Movies/Sample.mkv',
      '/media/Movies/.opti-tmp.mkv',
      settings,
      sampleProbe
    );
    res.json({ command: `ffmpeg ${args.join(' ')}` });
  });

  return router;
}
