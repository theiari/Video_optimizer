import { spawn, type ChildProcess } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { getConfigDir, resolveEffectiveSettings, type AppDatabase } from './db.js';
import {
  buildFfmpegArgs,
  isAv1Codec,
  isHevcCodec,
  probeVideo,
  resolveTargetBitDepth,
} from './ffprobe.js';
import { NotificationService } from './notifications.js';
import { sse } from './sse.js';
import type {
  ConversionSettings,
  DashboardSummary,
  LogEntry,
  ProcessPriority,
  VideoJob,
} from './types.js';

interface ActiveWorker {
  jobId: number;
  proc: ChildProcess | null;
  tempPath: string | null;
  passLogFile: string | null;
  cancelled: boolean;
  skipRequested: boolean;
}

export class OptimizerEngine {
  private db: AppDatabase;
  private notifications: NotificationService;
  private running = false;
  private paused = false;
  private waitingForSchedule = false;
  private workers = new Map<number, ActiveWorker>();
  private logs: LogEntry[] = [];
  private logSeq = 1;
  private lastEmitAt = 0;
  private processedInRun = 0;
  private scheduleTimer: NodeJS.Timeout | null = null;

  constructor(db: AppDatabase, notifications = new NotificationService()) {
    this.db = db;
    this.notifications = notifications;
    this.scheduleTimer = setInterval(() => {
      if (this.running && !this.paused && this.waitingForSchedule) {
        this.fillWorkerSlots();
      }
    }, 30_000);
    this.scheduleTimer.unref();
  }

  addLog(level: LogEntry['level'], message: string): void {
    const entry: LogEntry = {
      id: this.logSeq++,
      timestamp: new Date().toISOString(),
      level,
      message,
    };
    this.logs.unshift(entry);
    if (this.logs.length > 80) {
      this.logs.length = 80;
    }
    sse.emit('log', entry);
  }

  getSummary(): DashboardSummary {
    const agg = this.db.getAggregates();
    const settings = this.db.getSettings();
    const activeJobs: VideoJob[] = [];
    for (const id of this.workers.keys()) {
      const job = this.db.getJob(id);
      if (job) activeJobs.push(job);
    }

    return {
      queueRunning: this.running,
      queuePaused: this.paused,
      waitingForSchedule: this.waitingForSchedule,
      activeJobCount: this.workers.size,
      maxRunners: settings.concurrency,
      pendingCount: agg.pendingCount,
      completedCount: agg.completedCount,
      skippedCount: agg.skippedCount,
      failedCount: agg.failedCount,
      totalOriginalBytes: agg.totalOriginalBytes,
      totalNewBytes: agg.totalNewBytes,
      totalSavedBytes: agg.totalSavedBytes,
      activeJobs,
      recentLogs: this.logs.slice(0, 30),
    };
  }

  emitDashboard(force = false): void {
    const now = Date.now();
    if (!force && now - this.lastEmitAt < 1000) return;
    this.lastEmitAt = now;
    sse.emit('dashboard', this.getSummary());
  }

  start(): void {
    if (this.running && !this.paused) {
      this.fillWorkerSlots();
      return;
    }
    this.running = true;
    this.paused = false;
    this.processedInRun = 0;
    this.addLog('info', 'Optimization queue started');
    this.emitDashboard(true);
    this.fillWorkerSlots();
  }

  pause(): void {
    this.paused = true;
    this.addLog('info', 'Queue paused (active runners will finish before stopping)');
    this.emitDashboard(true);
  }

  stopAll(): void {
    this.running = false;
    this.paused = false;
    this.waitingForSchedule = false;
    for (const worker of this.workers.values()) {
      worker.cancelled = true;
      worker.proc?.kill('SIGTERM');
    }
    this.addLog('warn', 'Queue stopped and active runners cancelled');
    this.emitDashboard(true);
  }

  shutdown(): void {
    this.running = false;
    this.paused = false;
    this.waitingForSchedule = false;
    for (const worker of this.workers.values()) {
      worker.cancelled = true;
      try {
        worker.proc?.kill('SIGKILL');
      } catch {
        // ignore
      }
      if (worker.tempPath) {
        try {
          fsSync.unlinkSync(worker.tempPath);
        } catch {
          // ignore
        }
      }
      if (worker.passLogFile) {
        cleanupPassLogsSync(worker.passLogFile);
      }
    }
  }

  async cleanupStaleTempFiles(): Promise<number> {
    const dirs = new Set<string>();
    const settings = this.db.getSettings();
    if (settings.customTempDir.trim()) {
      dirs.add(settings.customTempDir.trim());
    }
    dirs.add(path.join(getConfigDir(), 'temp'));
    for (const lib of this.db.listLibraries()) {
      dirs.add(lib.path);
    }

    let removed = 0;
    for (const dir of dirs) {
      removed += await removeTempFilesInDir(dir, true);
    }
    if (removed > 0) {
      this.addLog('info', `Cleaned up ${removed} stale temporary file(s) from previous run`);
    }
    return removed;
  }

  cancelJob(jobId: number): boolean {
    const worker = this.workers.get(jobId);
    if (worker) {
      worker.cancelled = true;
      worker.proc?.kill('SIGTERM');
      return true;
    }
    const job = this.db.getJob(jobId);
    if (job && job.status === 'pending') {
      this.db.updateJob(jobId, {
        status: 'cancelled',
        completedAt: new Date().toISOString(),
      });
      this.emitDashboard(true);
      sse.emit('jobs_changed', {});
      return true;
    }
    return false;
  }

  skipJob(jobId: number): boolean {
    const worker = this.workers.get(jobId);
    if (worker) {
      worker.skipRequested = true;
      worker.proc?.kill('SIGTERM');
      return true;
    }
    const job = this.db.getJob(jobId);
    if (job && job.status === 'pending') {
      this.db.updateJob(jobId, {
        status: 'skipped',
        skipReason: 'Skipped manually by user',
        completedAt: new Date().toISOString(),
      });
      this.emitDashboard(true);
      sse.emit('jobs_changed', {});
      return true;
    }
    return false;
  }

  private fillWorkerSlots(): void {
    if (!this.running || this.paused) {
      this.waitingForSchedule = false;
      if (this.workers.size === 0 && !this.paused) {
        this.running = false;
        this.emitDashboard(true);
      }
      return;
    }

    const settings = this.db.getSettings();
    if (settings.scheduleEnabled && !isWithinScheduleWindow(settings)) {
      this.waitingForSchedule = true;
      this.emitDashboard(true);
      return;
    }
    this.waitingForSchedule = false;

    while (this.workers.size < settings.concurrency) {
      const nextJob = this.db.getNextPendingJob();
      if (!nextJob) break;
      void this.runJob(nextJob, settings);
    }

    if (this.workers.size === 0) {
      this.running = false;
      this.addLog('info', 'Queue finished — no pending jobs remaining');
      this.emitDashboard(true);
      sse.emit('jobs_changed', {});

      if (this.processedInRun > 0 && settings.notifyOnQueueComplete) {
        const agg = this.db.getAggregates();
        const savedGb = (agg.totalSavedBytes / (1024 * 1024 * 1024)).toFixed(2);
        void this.notifications.send(settings, {
          event: 'queue_complete',
          level: 'success',
          title: 'Optimization Queue Finished',
          message: `Processed ${this.processedInRun} job(s). Total space saved: ${savedGb} GB across ${agg.completedCount} completed files.`,
        });
      }
      this.processedInRun = 0;
    }
  }

  private async runJob(job: VideoJob, globalSettings: ConversionSettings): Promise<void> {
    const library = job.libraryId ? this.db.getLibrary(job.libraryId) : null;
    const settings = resolveEffectiveSettings(globalSettings, library);
    const worker: ActiveWorker = {
      jobId: job.id,
      proc: null,
      tempPath: null,
      passLogFile: null,
      cancelled: false,
      skipRequested: false,
    };
    this.workers.set(job.id, worker);

    try {
      this.db.updateJob(job.id, {
        status: 'probing',
        startedAt: new Date().toISOString(),
        progressPercent: 0,
        errorMessage: null,
        skipReason: null,
      });
      this.emitDashboard(true);
      sse.emit('jobs_changed', {});

      const stat = await fs.stat(job.filePath);
      const originalSize = stat.size;

      const probe = await probeVideo(job.filePath);
      const targetBitDepth = resolveTargetBitDepth(settings, probe);

      this.db.updateJob(job.id, {
        originalCodec: probe.videoCodec,
        originalBitDepth: probe.bitDepth,
        targetBitDepth,
        isHdr: probe.isHdr,
        isDolbyVision: probe.isDolbyVision,
        dolbyVisionProfile: probe.dolbyVisionProfile,
        originalWidth: probe.width,
        originalHeight: probe.height,
        originalBitrate: probe.bitrate,
        durationSec: probe.durationSec,
        originalSizeBytes: originalSize,
      });

      if (probe.isDolbyVision && settings.dolbyVisionMode === 'skip') {
        const dvLabel = probe.dolbyVisionProfile
          ? `Dolby Vision (Profile ${probe.dolbyVisionProfile})`
          : 'Dolby Vision';
        this.db.updateJob(job.id, {
          status: 'skipped',
          skipReason: `${dvLabel} skipped by rule`,
          completedAt: new Date().toISOString(),
        });
        this.addLog('info', `Skipped ${job.fileName} (${dvLabel})`);
        return;
      }

      if (
        probe.isDolbyVision &&
        settings.dolbyVisionMode === 'strip_to_hdr10' &&
        probe.dolbyVisionProfile === '5'
      ) {
        this.addLog(
          'warn',
          `${job.fileName} is Dolby Vision Profile 5 (no HDR10 base layer); colors may shift when stripping DV`
        );
      }

      if (settings.skipAlreadyHevc && isHevcCodec(probe.videoCodec)) {
        this.db.updateJob(job.id, {
          status: 'skipped',
          skipReason: `Already encoded in ${probe.videoCodec.toUpperCase()}`,
          completedAt: new Date().toISOString(),
        });
        this.addLog('info', `Skipped ${job.fileName} (already ${probe.videoCodec.toUpperCase()})`);
        return;
      }

      if (settings.skipAv1 && isAv1Codec(probe.videoCodec)) {
        this.db.updateJob(job.id, {
          status: 'skipped',
          skipReason: 'Already encoded in AV1',
          completedAt: new Date().toISOString(),
        });
        this.addLog('info', `Skipped ${job.fileName} (already AV1)`);
        return;
      }

      if (
        settings.minBitrateKbps > 0 &&
        probe.bitrate > 0 &&
        probe.bitrate / 1000 < settings.minBitrateKbps
      ) {
        this.db.updateJob(job.id, {
          status: 'skipped',
          skipReason: `Source bitrate ${(probe.bitrate / 1000).toFixed(0)} kbps is below ${settings.minBitrateKbps} kbps threshold`,
          completedAt: new Date().toISOString(),
        });
        this.addLog('info', `Skipped ${job.fileName} (already low bitrate)`);
        return;
      }

      const minBytes = settings.minFileSizeMb * 1024 * 1024;
      if (originalSize < minBytes) {
        this.db.updateJob(job.id, {
          status: 'skipped',
          skipReason: `Below minimum size (${settings.minFileSizeMb} MB)`,
          completedAt: new Date().toISOString(),
        });
        this.addLog('info', `Skipped ${job.fileName} (below minimum file size)`);
        return;
      }

      const finalOutputPath = resolveOutputPath(job.filePath, settings);
      const outputExt = path.extname(finalOutputPath);
      const tempDir =
        settings.tempDirMode === 'custom' && settings.customTempDir.trim()
          ? settings.customTempDir.trim()
          : path.dirname(job.filePath);
      await fs.mkdir(tempDir, { recursive: true });
      const tempPath = path.join(tempDir, `.opti-tmp-${job.id}-${Date.now()}${outputExt}`);
      worker.tempPath = tempPath;

      const useTwoPass = settings.twoPass && settings.rateControl === 'bitrate';
      const passLogFile = useTwoPass
        ? path.join(tempDir, `.opti-pass-${job.id}-${Date.now()}`)
        : null;
      worker.passLogFile = passLogFile;

      this.db.updateJob(job.id, {
        status: 'processing',
        outputPath: finalOutputPath,
      });
      this.addLog(
        'info',
        `Optimizing ${job.fileName} (${probe.videoCodec} ${probe.bitDepth}-bit → HEVC ${targetBitDepth}-bit${useTwoPass ? ', 2-pass' : ''})`
      );
      this.emitDashboard(true);
      sse.emit('jobs_changed', {});

      if (useTwoPass && passLogFile) {
        const nullTarget = process.platform === 'win32' ? 'NUL' : '/dev/null';
        const pass1Args = buildFfmpegArgs(job.filePath, nullTarget, settings, probe, {
          pass: 1,
          passLogFile,
        });
        this.addLog('info', `${job.fileName}: Pass 1/2 (bitrate analysis)...`);
        await this.executeFfmpeg(
          job.id,
          pass1Args,
          nullTarget,
          probe.durationSec,
          settings.processPriority,
          worker,
          { progressOffset: 0, progressScale: 0.5 }
        );

        if (!worker.cancelled && !worker.skipRequested) {
          const pass2Args = buildFfmpegArgs(job.filePath, tempPath, settings, probe, {
            pass: 2,
            passLogFile,
          });
          this.addLog('info', `${job.fileName}: Pass 2/2 (final encode)...`);
          await this.executeFfmpeg(
            job.id,
            pass2Args,
            tempPath,
            probe.durationSec,
            settings.processPriority,
            worker,
            { progressOffset: 50, progressScale: 0.5 }
          );
        }
      } else {
        const ffmpegArgs = buildFfmpegArgs(job.filePath, tempPath, settings, probe);
        await this.executeFfmpeg(
          job.id,
          ffmpegArgs,
          tempPath,
          probe.durationSec,
          settings.processPriority,
          worker
        );
      }

      if (worker.cancelled) {
        await safeUnlink(tempPath);
        this.db.updateJob(job.id, {
          status: 'cancelled',
          progressPercent: 0,
          fps: null,
          speed: null,
          etaSeconds: null,
          completedAt: new Date().toISOString(),
        });
        this.addLog('warn', `Cancelled ${job.fileName}`);
        return;
      }

      if (worker.skipRequested) {
        await safeUnlink(tempPath);
        this.db.updateJob(job.id, {
          status: 'skipped',
          skipReason: 'Skipped manually by user',
          progressPercent: 0,
          completedAt: new Date().toISOString(),
        });
        this.addLog('info', `Skipped ${job.fileName}`);
        return;
      }

      const outStat = await fs.stat(tempPath);
      if (outStat.size === 0) {
        throw new Error('FFmpeg produced an empty output file');
      }

      const outProbe = await probeVideo(tempPath);
      if (!isHevcCodec(outProbe.videoCodec)) {
        throw new Error(`Unexpected output codec: ${outProbe.videoCodec}`);
      }
      if (probe.durationSec > 5 && outProbe.durationSec < probe.durationSec * 0.9) {
        throw new Error(
          `Output duration mismatch (${outProbe.durationSec.toFixed(1)}s vs ${probe.durationSec.toFixed(1)}s)`
        );
      }

      const savedBytes = originalSize - outStat.size;
      const savingsPct = originalSize > 0 ? (savedBytes / originalSize) * 100 : 0;

      if (settings.onlyIfSmaller && savingsPct < settings.minSavingsPercent) {
        await safeUnlink(tempPath);
        const reason =
          savedBytes <= 0
            ? `Output was larger (${formatSignedPct(savingsPct)})`
            : `Savings ${savingsPct.toFixed(1)}% below ${settings.minSavingsPercent}% threshold`;
        this.db.updateJob(job.id, {
          status: 'skipped',
          skipReason: reason,
          newSizeBytes: outStat.size,
          spaceSavedBytes: 0,
          progressPercent: 100,
          completedAt: new Date().toISOString(),
        });
        this.addLog('warn', `Skipped ${job.fileName}: ${reason}`);
        return;
      }

      await finalizeOutputFile(job.filePath, tempPath, finalOutputPath, settings, stat);

      this.db.updateJob(job.id, {
        status: 'completed',
        outputPath: finalOutputPath,
        newSizeBytes: outStat.size,
        spaceSavedBytes: savedBytes,
        progressPercent: 100,
        fps: null,
        speed: null,
        etaSeconds: 0,
        currentOutputBytes: outStat.size,
        completedAt: new Date().toISOString(),
      });

      this.addLog(
        'success',
        `Completed ${job.fileName}: saved ${(savedBytes / (1024 * 1024)).toFixed(1)} MB (${savingsPct.toFixed(1)}%)`
      );
    } catch (err) {
      if (worker.tempPath) {
        await safeUnlink(worker.tempPath);
      }
      const message = err instanceof Error ? err.message : String(err);
      if (worker.cancelled) {
        this.db.updateJob(job.id, {
          status: 'cancelled',
          completedAt: new Date().toISOString(),
        });
      } else if (worker.skipRequested) {
        this.db.updateJob(job.id, {
          status: 'skipped',
          skipReason: 'Skipped manually by user',
          completedAt: new Date().toISOString(),
        });
      } else {
        this.db.updateJob(job.id, {
          status: 'failed',
          errorMessage: message.slice(0, 1000),
          completedAt: new Date().toISOString(),
        });
        this.addLog('error', `Failed ${job.fileName}: ${message}`);
        if (globalSettings.notifyOnJobFailed) {
          void this.notifications.send(globalSettings, {
            event: 'job_failed',
            level: 'error',
            title: `Job Failed: ${job.fileName}`,
            message: message.slice(0, 300),
          });
        }
      }
    } finally {
      this.processedInRun++;
      if (worker.passLogFile) {
        await cleanupPassLogs(worker.passLogFile);
      }
      this.workers.delete(job.id);
      this.emitDashboard(true);
      sse.emit('jobs_changed', {});
      setImmediate(() => this.fillWorkerSlots());
    }
  }

  private executeFfmpeg(
    jobId: number,
    args: string[],
    tempPath: string,
    durationSec: number,
    priority: ProcessPriority,
    worker: ActiveWorker,
    progressMap: { progressOffset: number; progressScale: number } = {
      progressOffset: 0,
      progressScale: 1,
    }
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
      worker.proc = proc;

      if (proc.pid && priority !== 'normal') {
        applyProcessPriority(proc.pid, priority);
      }

      let stderrTail = '';
      let stdoutBuf = '';
      let latestFps: number | null = null;
      let latestSpeed: string | null = null;
      let latestOutTimeUs = 0;
      let latestTotalSize: number | null = null;
      const startedMs = Date.now();

      proc.stderr.on('data', (chunk: Buffer) => {
        stderrTail += chunk.toString('utf8');
        if (stderrTail.length > 4000) {
          stderrTail = stderrTail.slice(-4000);
        }
      });

      proc.stdout.on('data', (chunk: Buffer) => {
        stdoutBuf += chunk.toString('utf8');
        const lines = stdoutBuf.split(/\r?\n/);
        stdoutBuf = lines.pop() ?? '';

        for (const line of lines) {
          const idx = line.indexOf('=');
          if (idx === -1) continue;
          const key = line.slice(0, idx).trim();
          const val = line.slice(idx + 1).trim();

          if (key === 'fps') {
            const parsed = Number(val);
            if (!Number.isNaN(parsed)) latestFps = parsed;
          } else if (key === 'speed') {
            latestSpeed = val;
          } else if (key === 'out_time_us' || key === 'out_time_ms') {
            const num = Number(val);
            if (!Number.isNaN(num) && num >= 0) {
              latestOutTimeUs = num;
            }
          } else if (key === 'total_size') {
            const num = Number(val);
            if (!Number.isNaN(num) && num >= 0) {
              latestTotalSize = num;
            }
          } else if (key === 'progress') {
            const outSec = latestOutTimeUs / 1_000_000;
            const rawPct =
              durationSec > 0
                ? Math.min(99.9, Math.max(0, (outSec / durationSec) * 100))
                : 0;
            const pct = Math.min(
              99.9,
              progressMap.progressOffset + rawPct * progressMap.progressScale
            );

            let etaSeconds: number | null = null;
            if (durationSec > 0 && outSec > 1) {
              const speedFactor = parseSpeedMultiplier(latestSpeed);
              if (speedFactor && speedFactor > 0) {
                etaSeconds = Math.max(0, Math.round((durationSec - outSec) / speedFactor));
              } else {
                const elapsedSec = (Date.now() - startedMs) / 1000;
                const rate = outSec / elapsedSec;
                if (rate > 0) {
                  etaSeconds = Math.max(0, Math.round((durationSec - outSec) / rate));
                }
              }
            }

            this.db.updateJob(jobId, {
              progressPercent: Number(pct.toFixed(1)),
              fps: latestFps,
              speed: latestSpeed,
              etaSeconds,
              currentOutputBytes: latestTotalSize,
            });
            this.emitDashboard(false);
          }
        }
      });

      proc.on('error', (err) => {
        reject(err);
      });

      proc.on('close', async (code) => {
        if (worker.cancelled || worker.skipRequested) {
          resolve();
          return;
        }
        if (code === 0) {
          try {
            const st = await fs.stat(tempPath);
            this.db.updateJob(jobId, { currentOutputBytes: st.size });
          } catch {
            // ignore
          }
          resolve();
        } else {
          reject(new Error(stderrTail.trim() || `FFmpeg exited with code ${code}`));
        }
      });
    });
  }
}

export function isWithinScheduleWindow(settings: ConversionSettings, now = new Date()): boolean {
  const hour = now.getHours();
  const start = settings.scheduleStartHour;
  const end = settings.scheduleEndHour;
  if (start === end) return true;
  if (start < end) {
    return hour >= start && hour < end;
  }
  return hour >= start || hour < end;
}

function applyProcessPriority(pid: number, priority: ProcessPriority): void {
  try {
    const p = os.constants.priority;
    const map: Record<ProcessPriority, number> = {
      normal: p.PRIORITY_NORMAL,
      below_normal: p.PRIORITY_BELOW_NORMAL,
      low: p.PRIORITY_LOW,
      idle: p.PRIORITY_LOW,
    };
    os.setPriority(pid, map[priority]);
  } catch {
    // Ignore if OS denies priority lowering
  }
}

export function resolveOutputPath(inputPath: string, settings: ConversionSettings): string {
  const dir = path.dirname(inputPath);
  const origExt = path.extname(inputPath);
  const baseName = path.basename(inputPath, origExt);

  const targetExt =
    settings.outputContainer === 'keep'
      ? origExt || '.mkv'
      : `.${settings.outputContainer}`;

  if (settings.originalAction === 'keep_alongside') {
    return path.join(dir, `${baseName}.hevc${targetExt}`);
  }
  return path.join(dir, `${baseName}${targetExt}`);
}

async function finalizeOutputFile(
  originalPath: string,
  tempPath: string,
  finalOutputPath: string,
  settings: ConversionSettings,
  originalStat: { atime: Date; mtime: Date }
): Promise<void> {
  if (settings.originalAction === 'keep_alongside') {
    await moveFileSafe(tempPath, finalOutputPath);
  } else if (settings.originalAction === 'move_to_backup') {
    await fs.mkdir(settings.backupDir, { recursive: true });
    const backupTarget = path.join(
      settings.backupDir,
      `${Date.now()}-${path.basename(originalPath)}`
    );
    await moveFileSafe(originalPath, backupTarget);
    await moveFileSafe(tempPath, finalOutputPath);
  } else if (originalPath === finalOutputPath) {
    const bakPath = `${originalPath}.opti-bak`;
    await fs.rename(originalPath, bakPath);
    try {
      await moveFileSafe(tempPath, finalOutputPath);
      await safeUnlink(bakPath);
    } catch (err) {
      try {
        await fs.rename(bakPath, originalPath);
      } catch {
        // ignore
      }
      throw err;
    }
  } else {
    await moveFileSafe(tempPath, finalOutputPath);
    await safeUnlink(originalPath);
  }

  if (settings.preserveTimestamps) {
    try {
      await fs.utimes(finalOutputPath, originalStat.atime, originalStat.mtime);
    } catch {
      // ignore if filesystem disallows utimes
    }
  }
}

async function moveFileSafe(src: string, dest: string): Promise<void> {
  try {
    await fs.rename(src, dest);
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'EXDEV') {
      await fs.copyFile(src, dest);
      await fs.unlink(src);
    } else {
      throw err;
    }
  }
}

async function safeUnlink(filePath: string): Promise<void> {
  try {
    await fs.unlink(filePath);
  } catch {
    // ignore missing
  }
}

function parseSpeedMultiplier(speed: string | null): number | null {
  if (!speed) return null;
  const match = speed.match(/([\d.]+)x/i);
  if (!match) return null;
  const num = Number(match[1]);
  return Number.isNaN(num) || num <= 0 ? null : num;
}

function formatSignedPct(pct: number): string {
  return `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
}

async function cleanupPassLogs(passLogPrefix: string): Promise<void> {
  const dir = path.dirname(passLogPrefix);
  const base = path.basename(passLogPrefix);
  try {
    const entries = await fs.readdir(dir);
    for (const name of entries) {
      if (name.startsWith(base)) {
        await safeUnlink(path.join(dir, name));
      }
    }
  } catch {
    // ignore
  }
}

function cleanupPassLogsSync(passLogPrefix: string): void {
  const dir = path.dirname(passLogPrefix);
  const base = path.basename(passLogPrefix);
  try {
    const entries = fsSync.readdirSync(dir);
    for (const name of entries) {
      if (name.startsWith(base)) {
        try {
          fsSync.unlinkSync(path.join(dir, name));
        } catch {
          // ignore
        }
      }
    }
  } catch {
    // ignore
  }
}

async function removeTempFilesInDir(dirPath: string, recursive: boolean): Promise<number> {
  let removed = 0;
  let dirents;
  try {
    dirents = await fs.readdir(dirPath, { withFileTypes: true });
  } catch {
    return 0;
  }

  for (const entry of dirents) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      if (recursive && !entry.name.startsWith('.')) {
        removed += await removeTempFilesInDir(full, true);
      }
    } else if (
      entry.isFile() &&
      (entry.name.startsWith('.opti-tmp-') || entry.name.startsWith('.opti-pass-'))
    ) {
      try {
        await fs.unlink(full);
        removed++;
      } catch {
        // ignore
      }
    }
  }
  return removed;
}
