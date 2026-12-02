import fsSync, { type FSWatcher } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { AppDatabase } from './db.js';
import { isAv1Codec, isHevcCodec, probeVideo } from './ffprobe.js';
import type { OptimizerEngine } from './optimizer.js';
import { sse } from './sse.js';
import type { Library } from './types.js';

export class LibraryWatcher {
  private db: AppDatabase;
  private engine: OptimizerEngine;
  private watchers = new Map<number, FSWatcher>();
  private debounceTimers = new Map<string, NodeJS.Timeout>();
  private debounceMs: number;

  constructor(db: AppDatabase, engine: OptimizerEngine, debounceMs = 8000) {
    this.db = db;
    this.engine = engine;
    this.debounceMs = debounceMs;
  }

  syncWatchers(): void {
    const libs = this.db.listLibraries();
    const activeIds = new Set<number>();

    for (const lib of libs) {
      if (lib.enabled && lib.watchEnabled) {
        activeIds.add(lib.id);
        if (!this.watchers.has(lib.id)) {
          this.startWatching(lib);
        }
      }
    }

    for (const [id, watcher] of this.watchers.entries()) {
      if (!activeIds.has(id)) {
        watcher.close();
        this.watchers.delete(id);
      }
    }
  }

  restartLibraryWatcher(libraryId: number): void {
    const existing = this.watchers.get(libraryId);
    if (existing) {
      existing.close();
      this.watchers.delete(libraryId);
    }
    const lib = this.db.getLibrary(libraryId);
    if (lib && lib.enabled && lib.watchEnabled) {
      this.startWatching(lib);
    }
  }

  closeAll(): void {
    for (const watcher of this.watchers.values()) {
      try {
        watcher.close();
      } catch {
        // ignore
      }
    }
    this.watchers.clear();
    for (const timer of this.debounceTimers.values()) {
      clearTimeout(timer);
    }
    this.debounceTimers.clear();
  }

  private startWatching(lib: Library): void {
    if (!fsSync.existsSync(lib.path)) {
      return;
    }

    try {
      const watcher = fsSync.watch(
        lib.path,
        { recursive: lib.includeSubfolders },
        (_eventType, filename) => {
          if (!filename) return;
          const fullPath = path.join(lib.path, filename.toString());
          this.scheduleFileCheck(lib.id, fullPath);
        }
      );

      watcher.on('error', (err) => {
        this.engine.addLog('warn', `Watcher error on "${lib.name}": ${err.message}`);
      });

      this.watchers.set(lib.id, watcher);
      this.engine.addLog('info', `File watcher active on "${lib.name}"`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.engine.addLog('warn', `Unable to watch "${lib.name}": ${msg}`);
    }
  }

  private scheduleFileCheck(libraryId: number, filePath: string): void {
    const base = path.basename(filePath);
    if (
      base.startsWith('.') ||
      base.startsWith('.opti-tmp-') ||
      base.startsWith('.opti-pass-') ||
      base.endsWith('.opti-bak') ||
      base.includes('.hevc.')
    ) {
      return;
    }

    const existingTimer = this.debounceTimers.get(filePath);
    if (existingTimer) {
      clearTimeout(existingTimer);
    }

    const timer = setTimeout(() => {
      this.debounceTimers.delete(filePath);
      void this.handleDetectedFile(libraryId, filePath);
    }, this.debounceMs);
    timer.unref();
    this.debounceTimers.set(filePath, timer);
  }

  async handleDetectedFile(libraryId: number, filePath: string): Promise<boolean> {
    const lib = this.db.getLibrary(libraryId);
    if (!lib || !lib.enabled || !lib.watchEnabled) return false;

    const ext = path.extname(filePath).toLowerCase();
    const allowedExts = new Set(
      lib.extensions.map((e) => (e.startsWith('.') ? e.toLowerCase() : `.${e.toLowerCase()}`))
    );
    if (!allowedExts.has(ext)) return false;

    let stat;
    try {
      stat = await fs.stat(filePath);
      if (!stat.isFile()) return false;
    } catch {
      return false;
    }

    const settings = this.db.getSettings();
    const minBytes = settings.minFileSizeMb * 1024 * 1024;
    if (stat.size < minBytes) return false;

    const existingJobs = this.db.listJobs('all', 50000);
    if (existingJobs.some((j) => j.filePath === filePath)) {
      return false;
    }

    let codec: string | null = null;
    let bitDepth: number | null = null;
    let isHdr = false;
    let isDolbyVision = false;
    let dolbyVisionProfile: string | null = null;
    let width: number | null = null;
    let height: number | null = null;
    let bitrate: number | null = null;
    let durationSec: number | null = null;

    try {
      const probe = await probeVideo(filePath);
      codec = probe.videoCodec;
      bitDepth = probe.bitDepth;
      isHdr = probe.isHdr;
      isDolbyVision = probe.isDolbyVision;
      dolbyVisionProfile = probe.dolbyVisionProfile;
      width = probe.width;
      height = probe.height;
      bitrate = probe.bitrate;
      durationSec = probe.durationSec;
    } catch {
      // ffprobe unavailable or file unreadable
    }

    if (codec && isHevcCodec(codec) && settings.skipAlreadyHevc) return false;
    if (codec && isAv1Codec(codec) && settings.skipAv1) return false;

    const { inserted } = this.db.upsertJob({
      libraryId: lib.id,
      filePath,
      originalSizeBytes: stat.size,
      originalCodec: codec,
      originalBitDepth: bitDepth,
      isHdr,
      isDolbyVision,
      dolbyVisionProfile,
      originalWidth: width,
      originalHeight: height,
      originalBitrate: bitrate,
      durationSec,
      status: 'pending',
    });

    if (inserted) {
      this.engine.addLog('info', `Watcher queued ${path.basename(filePath)} (${lib.name})`);
      this.engine.emitDashboard(true);
      sse.emit('jobs_changed', {});
      if (settings.autoStartQueue) {
        this.engine.start();
      }
      return true;
    }
    return false;
  }
}
