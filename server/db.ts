import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import type {
  ConversionSettings,
  JobStatus,
  Library,
  LibrarySettingsOverride,
  StatsSummary,
  VideoJob,
} from './types.js';

export const DEFAULT_SETTINGS: ConversionSettings = {
  encoder: 'libx265',
  rateControl: 'crf',
  crf: 22,
  bitrateKbps: 4000,
  maxBitrateKbps: 0,
  bufsizeKbps: 0,
  twoPass: false,
  preset: 'medium',
  bitDepthMode: 'auto',
  hevcProfile: 'auto',
  hevcLevel: 'auto',
  tune: 'none',
  aqMode: -1,
  preserveHdrMetadata: true,
  dolbyVisionMode: 'preserve',
  x265Params: '',
  extraArgs: '-max_muxing_queue_size 4096',

  maxResolution: 'original',
  deinterlace: 'none',
  customVideoFilter: '',

  audioMode: 'copy',
  audioBitrateKbps: 192,
  audioChannels: 'original',
  keepAudioLanguages: '',
  subtitleMode: 'copy',
  keepSubtitles: true,
  keepMetadata: true,

  concurrency: 1,
  threadsPerWorker: 0,
  processPriority: 'below_normal',
  tempDirMode: 'alongside',
  customTempDir: '/config/temp',
  scheduleEnabled: false,
  scheduleStartHour: 1,
  scheduleEndHour: 7,

  outputContainer: 'mkv',
  originalAction: 'replace',
  backupDir: '/config/backups',
  skipAlreadyHevc: true,
  skipAv1: true,
  minBitrateKbps: 0,
  minFileSizeMb: 50,
  onlyIfSmaller: true,
  minSavingsPercent: 5,
  preserveTimestamps: true,
  autoQueueOnScan: true,
  autoStartQueue: false,

  notificationsEnabled: false,
  webhookUrl: '',
  notifyOnQueueComplete: true,
  notifyOnJobFailed: true,
  browserNotifications: false,
};

export function getConfigDir(): string {
  if (process.env.CONFIG_DIR) {
    return process.env.CONFIG_DIR;
  }
  return fs.existsSync('/config') ? '/config' : path.resolve(process.cwd(), 'data');
}

export function getDefaultMediaRoot(): string {
  if (process.env.MEDIA_DIR) {
    return process.env.MEDIA_DIR;
  }
  return fs.existsSync('/media') ? '/media' : process.cwd();
}

export class AppDatabase {
  private db: DatabaseSync;

  constructor(dbPath?: string) {
    const resolvedPath = dbPath ?? path.join(getConfigDir(), 'optimizer.db');
    if (resolvedPath !== ':memory:') {
      fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
    }
    this.db = new DatabaseSync(resolvedPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS libraries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        path TEXT NOT NULL UNIQUE,
        include_subfolders INTEGER NOT NULL DEFAULT 1,
        extensions TEXT NOT NULL DEFAULT '[".mkv",".mp4",".avi",".mov",".ts",".m4v"]',
        enabled INTEGER NOT NULL DEFAULT 1,
        watch_enabled INTEGER NOT NULL DEFAULT 0,
        settings_overrides TEXT,
        last_scanned_at TEXT,
        file_count INTEGER NOT NULL DEFAULT 0,
        hevc_count INTEGER NOT NULL DEFAULT 0,
        pending_count INTEGER NOT NULL DEFAULT 0,
        total_size_bytes INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS jobs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        library_id INTEGER REFERENCES libraries(id) ON DELETE SET NULL,
        file_path TEXT NOT NULL UNIQUE,
        file_name TEXT NOT NULL,
        output_path TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        original_codec TEXT,
        original_bit_depth INTEGER,
        target_bit_depth INTEGER,
        is_hdr INTEGER NOT NULL DEFAULT 0,
        is_dolby_vision INTEGER NOT NULL DEFAULT 0,
        dv_profile TEXT,
        original_width INTEGER,
        original_height INTEGER,
        original_bitrate INTEGER,
        duration_sec REAL,
        original_size_bytes INTEGER NOT NULL DEFAULT 0,
        new_size_bytes INTEGER,
        space_saved_bytes INTEGER,
        progress_percent REAL NOT NULL DEFAULT 0,
        fps REAL,
        speed TEXT,
        eta_seconds INTEGER,
        current_output_bytes INTEGER,
        error_message TEXT,
        skip_reason TEXT,
        started_at TEXT,
        completed_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);
      CREATE INDEX IF NOT EXISTS idx_jobs_library ON jobs(library_id);
    `);

    // Safe schema migration for existing DBs
    const cols = this.db
      .prepare(`PRAGMA table_info(jobs)`)
      .all() as Array<{ name: string }>;
    const colNames = new Set(cols.map((c) => c.name));
    if (!colNames.has('original_bit_depth')) {
      this.db.exec('ALTER TABLE jobs ADD COLUMN original_bit_depth INTEGER;');
    }
    if (!colNames.has('target_bit_depth')) {
      this.db.exec('ALTER TABLE jobs ADD COLUMN target_bit_depth INTEGER;');
    }
    if (!colNames.has('is_hdr')) {
      this.db.exec('ALTER TABLE jobs ADD COLUMN is_hdr INTEGER NOT NULL DEFAULT 0;');
    }
    if (!colNames.has('is_dolby_vision')) {
      this.db.exec('ALTER TABLE jobs ADD COLUMN is_dolby_vision INTEGER NOT NULL DEFAULT 0;');
    }
    if (!colNames.has('dv_profile')) {
      this.db.exec('ALTER TABLE jobs ADD COLUMN dv_profile TEXT;');
    }

    const libCols = this.db
      .prepare(`PRAGMA table_info(libraries)`)
      .all() as Array<{ name: string }>;
    const libColNames = new Set(libCols.map((c) => c.name));
    if (!libColNames.has('watch_enabled')) {
      this.db.exec('ALTER TABLE libraries ADD COLUMN watch_enabled INTEGER NOT NULL DEFAULT 0;');
    }
    if (!libColNames.has('settings_overrides')) {
      this.db.exec('ALTER TABLE libraries ADD COLUMN settings_overrides TEXT;');
    }

    const existing = this.db
      .prepare('SELECT value FROM settings WHERE key = ?')
      .get('conversion') as { value: string } | undefined;

    if (!existing) {
      this.db
        .prepare('INSERT INTO settings (key, value) VALUES (?, ?)')
        .run('conversion', JSON.stringify(DEFAULT_SETTINGS));
    }
  }

  resetInterruptedJobs(): number {
    const res = this.db
      .prepare(
        `UPDATE jobs
         SET status = 'pending',
             progress_percent = 0,
             fps = NULL,
             speed = NULL,
             eta_seconds = NULL,
             current_output_bytes = NULL,
             started_at = NULL
         WHERE status IN ('processing', 'probing')`
      )
      .run();
    return Number(res.changes);
  }

  getSettings(): ConversionSettings {
    const row = this.db
      .prepare('SELECT value FROM settings WHERE key = ?')
      .get('conversion') as { value: string } | undefined;
    if (!row) return { ...DEFAULT_SETTINGS };
    try {
      const parsed = JSON.parse(row.value) as Partial<ConversionSettings> & {
        pixelFormat?: string;
      };
      // Migrate legacy pixelFormat if present without bitDepthMode
      let bitDepthMode = parsed.bitDepthMode;
      if (!bitDepthMode && parsed.pixelFormat) {
        bitDepthMode = parsed.pixelFormat === 'yuv420p' ? '8bit' : '10bit';
      }
      return {
        ...DEFAULT_SETTINGS,
        ...parsed,
        bitDepthMode: bitDepthMode ?? DEFAULT_SETTINGS.bitDepthMode,
      };
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  saveSettings(partial: Partial<ConversionSettings>): ConversionSettings {
    const current = this.getSettings();
    const nextSubtitleMode =
      partial.subtitleMode ??
      (partial.keepSubtitles === false ? 'drop' : current.subtitleMode);

    const merged: ConversionSettings = {
      ...current,
      ...partial,
      subtitleMode: nextSubtitleMode,
      keepSubtitles: nextSubtitleMode !== 'drop',
      crf: clampNumber(partial.crf ?? current.crf, 0, 51),
      bitrateKbps: Math.max(100, Number(partial.bitrateKbps ?? current.bitrateKbps) || 4000),
      maxBitrateKbps: Math.max(0, Number(partial.maxBitrateKbps ?? current.maxBitrateKbps) || 0),
      bufsizeKbps: Math.max(0, Number(partial.bufsizeKbps ?? current.bufsizeKbps) || 0),
      audioBitrateKbps: Math.max(
        32,
        Number(partial.audioBitrateKbps ?? current.audioBitrateKbps) || 192
      ),
      minFileSizeMb: Math.max(0, Number(partial.minFileSizeMb ?? current.minFileSizeMb) || 0),
      minBitrateKbps: Math.max(0, Number(partial.minBitrateKbps ?? current.minBitrateKbps) || 0),
      minSavingsPercent: clampNumber(
        partial.minSavingsPercent ?? current.minSavingsPercent,
        0,
        95
      ),
      concurrency: clampNumber(partial.concurrency ?? current.concurrency, 1, 8),
      threadsPerWorker: clampNumber(
        partial.threadsPerWorker ?? current.threadsPerWorker,
        0,
        64
      ),
      aqMode: clampNumber(partial.aqMode ?? current.aqMode, -1, 4),
      scheduleStartHour: clampNumber(
        partial.scheduleStartHour ?? current.scheduleStartHour,
        0,
        23
      ),
      scheduleEndHour: clampNumber(partial.scheduleEndHour ?? current.scheduleEndHour, 0, 23),
    };

    this.db
      .prepare(
        `INSERT INTO settings (key, value) VALUES ('conversion', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`
      )
      .run(JSON.stringify(merged));
    return merged;
  }

  listLibraries(): Library[] {
    const rows = this.db
      .prepare('SELECT * FROM libraries ORDER BY id ASC')
      .all() as Array<Record<string, unknown>>;
    return rows.map(mapLibraryRow);
  }

  getLibrary(id: number): Library | null {
    const row = this.db
      .prepare('SELECT * FROM libraries WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return row ? mapLibraryRow(row) : null;
  }

  createLibrary(input: {
    name: string;
    path: string;
    includeSubfolders?: boolean;
    extensions?: string[];
    enabled?: boolean;
    watchEnabled?: boolean;
    settingsOverrides?: LibrarySettingsOverride | null;
  }): Library {
    const normalizedPath = path.resolve(input.path);
    const extensions = JSON.stringify(
      input.extensions && input.extensions.length > 0
        ? input.extensions.map((e) => (e.startsWith('.') ? e.toLowerCase() : `.${e.toLowerCase()}`))
        : ['.mkv', '.mp4', '.avi', '.mov', '.ts', '.m4v']
    );
    const overridesJson = sanitizeOverrides(input.settingsOverrides);
    const res = this.db
      .prepare(
        `INSERT INTO libraries (name, path, include_subfolders, extensions, enabled, watch_enabled, settings_overrides)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.name.trim() || path.basename(normalizedPath) || normalizedPath,
        normalizedPath,
        input.includeSubfolders === false ? 0 : 1,
        extensions,
        input.enabled === false ? 0 : 1,
        input.watchEnabled ? 1 : 0,
        overridesJson
      );
    return this.getLibrary(Number(res.lastInsertRowid))!;
  }

  updateLibrary(
    id: number,
    input: Partial<{
      name: string;
      path: string;
      includeSubfolders: boolean;
      extensions: string[];
      enabled: boolean;
      watchEnabled: boolean;
      settingsOverrides: LibrarySettingsOverride | null;
    }>
  ): Library | null {
    const current = this.getLibrary(id);
    if (!current) return null;
    const nextPath = input.path ? path.resolve(input.path) : current.path;
    const nextExtensions = input.extensions
      ? input.extensions.map((e) => (e.startsWith('.') ? e.toLowerCase() : `.${e.toLowerCase()}`))
      : current.extensions;
    const nextOverrides =
      input.settingsOverrides !== undefined
        ? sanitizeOverrides(input.settingsOverrides)
        : sanitizeOverrides(current.settingsOverrides);

    this.db
      .prepare(
        `UPDATE libraries
         SET name = ?, path = ?, include_subfolders = ?, extensions = ?, enabled = ?, watch_enabled = ?, settings_overrides = ?
         WHERE id = ?`
      )
      .run(
        input.name !== undefined ? input.name.trim() || current.name : current.name,
        nextPath,
        input.includeSubfolders !== undefined
          ? input.includeSubfolders
            ? 1
            : 0
          : current.includeSubfolders
            ? 1
            : 0,
        JSON.stringify(nextExtensions),
        input.enabled !== undefined ? (input.enabled ? 1 : 0) : current.enabled ? 1 : 0,
        input.watchEnabled !== undefined
          ? input.watchEnabled
            ? 1
            : 0
          : current.watchEnabled
            ? 1
            : 0,
        nextOverrides,
        id
      );
    return this.getLibrary(id);
  }

  updateLibraryStats(
    id: number,
    stats: {
      fileCount: number;
      hevcCount: number;
      pendingCount: number;
      totalSizeBytes: number;
    }
  ): void {
    this.db
      .prepare(
        `UPDATE libraries
         SET last_scanned_at = datetime('now'),
             file_count = ?,
             hevc_count = ?,
             pending_count = ?,
             total_size_bytes = ?
         WHERE id = ?`
      )
      .run(
        stats.fileCount,
        stats.hevcCount,
        stats.pendingCount,
        stats.totalSizeBytes,
        id
      );
  }

  deleteLibrary(id: number): boolean {
    const res = this.db.prepare('DELETE FROM libraries WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  upsertJob(input: {
    libraryId: number | null;
    filePath: string;
    originalSizeBytes: number;
    originalCodec?: string | null;
    originalBitDepth?: number | null;
    isHdr?: boolean;
    isDolbyVision?: boolean;
    dolbyVisionProfile?: string | null;
    originalWidth?: number | null;
    originalHeight?: number | null;
    originalBitrate?: number | null;
    durationSec?: number | null;
    status?: JobStatus;
    skipReason?: string | null;
  }): { job: VideoJob; inserted: boolean } {
    const existing = this.db
      .prepare('SELECT * FROM jobs WHERE file_path = ?')
      .get(input.filePath) as Record<string, unknown> | undefined;

    if (existing) {
      const mapped = mapJobRow(existing);
      if (mapped.status === 'cancelled' || mapped.status === 'failed') {
        this.db
          .prepare(
            `UPDATE jobs
             SET library_id = ?,
                 original_size_bytes = ?,
                 status = ?,
                 error_message = NULL,
                 skip_reason = ?,
                 progress_percent = 0
             WHERE id = ?`
          )
          .run(
            input.libraryId,
            input.originalSizeBytes,
            input.status ?? 'pending',
            input.skipReason ?? null,
            mapped.id
          );
      }
      return { job: this.getJob(mapped.id)!, inserted: false };
    }

    const res = this.db
      .prepare(
        `INSERT INTO jobs (
           library_id, file_path, file_name, status,
           original_codec, original_bit_depth, is_hdr, is_dolby_vision, dv_profile,
           original_width, original_height, original_bitrate,
           duration_sec, original_size_bytes, skip_reason
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.libraryId,
        input.filePath,
        path.basename(input.filePath),
        input.status ?? 'pending',
        input.originalCodec ?? null,
        input.originalBitDepth ?? null,
        input.isHdr ? 1 : 0,
        input.isDolbyVision ? 1 : 0,
        input.dolbyVisionProfile ?? null,
        input.originalWidth ?? null,
        input.originalHeight ?? null,
        input.originalBitrate ?? null,
        input.durationSec ?? null,
        input.originalSizeBytes,
        input.skipReason ?? null
      );

    return { job: this.getJob(Number(res.lastInsertRowid))!, inserted: true };
  }

  getJob(id: number): VideoJob | null {
    const row = this.db
      .prepare('SELECT * FROM jobs WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return row ? mapJobRow(row) : null;
  }

  listJobs(filterStatus?: string, limit = 500): VideoJob[] {
    if (filterStatus && filterStatus !== 'all') {
      const rows = this.db
        .prepare(
          `SELECT * FROM jobs WHERE status = ?
           ORDER BY
             CASE status
               WHEN 'processing' THEN 0
               WHEN 'probing' THEN 1
               WHEN 'pending' THEN 2
               WHEN 'failed' THEN 3
               WHEN 'completed' THEN 4
               ELSE 5
             END,
             id DESC
           LIMIT ?`
        )
        .all(filterStatus, limit) as Array<Record<string, unknown>>;
      return rows.map(mapJobRow);
    }

    const rows = this.db
      .prepare(
        `SELECT * FROM jobs
         ORDER BY
           CASE status
             WHEN 'processing' THEN 0
             WHEN 'probing' THEN 1
             WHEN 'pending' THEN 2
             WHEN 'failed' THEN 3
             WHEN 'completed' THEN 4
             ELSE 5
           END,
           id DESC
         LIMIT ?`
      )
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map(mapJobRow);
  }

  getNextPendingJob(): VideoJob | null {
    const row = this.db
      .prepare(`SELECT * FROM jobs WHERE status = 'pending' ORDER BY id ASC LIMIT 1`)
      .get() as Record<string, unknown> | undefined;
    return row ? mapJobRow(row) : null;
  }

  updateJob(
    id: number,
    patch: Partial<{
      filePath: string;
      fileName: string;
      outputPath: string | null;
      status: JobStatus;
      originalCodec: string | null;
      originalBitDepth: number | null;
      targetBitDepth: number | null;
      isHdr: boolean;
      isDolbyVision: boolean;
      dolbyVisionProfile: string | null;
      originalWidth: number | null;
      originalHeight: number | null;
      originalBitrate: number | null;
      durationSec: number | null;
      originalSizeBytes: number;
      newSizeBytes: number | null;
      spaceSavedBytes: number | null;
      progressPercent: number;
      fps: number | null;
      speed: string | null;
      etaSeconds: number | null;
      currentOutputBytes: number | null;
      errorMessage: string | null;
      skipReason: string | null;
      startedAt: string | null;
      completedAt: string | null;
    }>
  ): VideoJob | null {
    const colMap: Record<string, string> = {
      filePath: 'file_path',
      fileName: 'file_name',
      outputPath: 'output_path',
      status: 'status',
      originalCodec: 'original_codec',
      originalBitDepth: 'original_bit_depth',
      targetBitDepth: 'target_bit_depth',
      isHdr: 'is_hdr',
      isDolbyVision: 'is_dolby_vision',
      dolbyVisionProfile: 'dv_profile',
      originalWidth: 'original_width',
      originalHeight: 'original_height',
      originalBitrate: 'original_bitrate',
      durationSec: 'duration_sec',
      originalSizeBytes: 'original_size_bytes',
      newSizeBytes: 'new_size_bytes',
      spaceSavedBytes: 'space_saved_bytes',
      progressPercent: 'progress_percent',
      fps: 'fps',
      speed: 'speed',
      etaSeconds: 'eta_seconds',
      currentOutputBytes: 'current_output_bytes',
      errorMessage: 'error_message',
      skipReason: 'skip_reason',
      startedAt: 'started_at',
      completedAt: 'completed_at',
    };

    const sets: string[] = [];
    const values: unknown[] = [];
    for (const [key, val] of Object.entries(patch)) {
      const col = colMap[key];
      if (col) {
        sets.push(`${col} = ?`);
        values.push(key === 'isHdr' || key === 'isDolbyVision' ? (val ? 1 : 0) : val);
      }
    }
    if (sets.length === 0) return this.getJob(id);
    values.push(id);
    this.db.prepare(`UPDATE jobs SET ${sets.join(', ')} WHERE id = ?`).run(...(values as never[]));
    return this.getJob(id);
  }

  deleteJob(id: number): boolean {
    const res = this.db
      .prepare(`DELETE FROM jobs WHERE id = ? AND status NOT IN ('processing', 'probing')`)
      .run(id);
    return Number(res.changes) > 0;
  }

  retryFailedJobs(): number {
    const res = this.db
      .prepare(
        `UPDATE jobs
         SET status = 'pending',
             error_message = NULL,
             skip_reason = NULL,
             progress_percent = 0,
             fps = NULL,
             speed = NULL,
             eta_seconds = NULL,
             current_output_bytes = NULL,
             started_at = NULL,
             completed_at = NULL
         WHERE status IN ('failed', 'cancelled')`
      )
      .run();
    return Number(res.changes);
  }

  retryJob(id: number): boolean {
    const res = this.db
      .prepare(
        `UPDATE jobs
         SET status = 'pending',
             error_message = NULL,
             skip_reason = NULL,
             progress_percent = 0,
             fps = NULL,
             speed = NULL,
             eta_seconds = NULL,
             current_output_bytes = NULL,
             started_at = NULL,
             completed_at = NULL
         WHERE id = ? AND status IN ('failed', 'cancelled', 'skipped')`
      )
      .run(id);
    return Number(res.changes) > 0;
  }

  clearFinishedJobs(): number {
    const res = this.db
      .prepare(`DELETE FROM jobs WHERE status IN ('completed', 'skipped', 'cancelled', 'failed')`)
      .run();
    return Number(res.changes);
  }

  clearPendingJobs(): number {
    const res = this.db.prepare(`DELETE FROM jobs WHERE status = 'pending'`).run();
    return Number(res.changes);
  }

  getAggregates(): {
    pendingCount: number;
    completedCount: number;
    skippedCount: number;
    failedCount: number;
    totalOriginalBytes: number;
    totalNewBytes: number;
    totalSavedBytes: number;
  } {
    const counts = this.db
      .prepare(
        `SELECT
           SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pendingCount,
           SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completedCount,
           SUM(CASE WHEN status = 'skipped' THEN 1 ELSE 0 END) AS skippedCount,
           SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failedCount,
           SUM(CASE WHEN status = 'completed' THEN original_size_bytes ELSE 0 END) AS totalOriginalBytes,
           SUM(CASE WHEN status = 'completed' THEN COALESCE(new_size_bytes, 0) ELSE 0 END) AS totalNewBytes,
           SUM(CASE WHEN status = 'completed' THEN COALESCE(space_saved_bytes, 0) ELSE 0 END) AS totalSavedBytes
         FROM jobs`
      )
      .get() as Record<string, number | null>;

    return {
      pendingCount: Number(counts.pendingCount ?? 0),
      completedCount: Number(counts.completedCount ?? 0),
      skippedCount: Number(counts.skippedCount ?? 0),
      failedCount: Number(counts.failedCount ?? 0),
      totalOriginalBytes: Number(counts.totalOriginalBytes ?? 0),
      totalNewBytes: Number(counts.totalNewBytes ?? 0),
      totalSavedBytes: Number(counts.totalSavedBytes ?? 0),
    };
  }

  getStats(): StatsSummary {
    const agg = this.getAggregates();
    const averageSavingsPercent =
      agg.totalOriginalBytes > 0
        ? Number(((agg.totalSavedBytes / agg.totalOriginalBytes) * 100).toFixed(1))
        : 0;

    const libRows = this.db
      .prepare(
        `SELECT
           j.library_id AS libraryId,
           COALESCE(l.name, 'Unassigned') AS libraryName,
           COUNT(*) AS completedCount,
           SUM(j.original_size_bytes) AS originalBytes,
           SUM(COALESCE(j.new_size_bytes, 0)) AS newBytes,
           SUM(COALESCE(j.space_saved_bytes, 0)) AS savedBytes
         FROM jobs j
         LEFT JOIN libraries l ON j.library_id = l.id
         WHERE j.status = 'completed'
         GROUP BY j.library_id
         ORDER BY savedBytes DESC`
      )
      .all() as Array<Record<string, unknown>>;

    const codecRows = this.db
      .prepare(
        `SELECT
           LOWER(COALESCE(original_codec, 'unknown')) AS codec,
           COUNT(*) AS count,
           SUM(original_size_bytes) AS originalBytes,
           SUM(COALESCE(space_saved_bytes, 0)) AS savedBytes
         FROM jobs
         WHERE status = 'completed'
         GROUP BY LOWER(COALESCE(original_codec, 'unknown'))
         ORDER BY savedBytes DESC`
      )
      .all() as Array<Record<string, unknown>>;

    const dailyRows = this.db
      .prepare(
        `SELECT
           SUBSTR(completed_at, 1, 10) AS date,
           COUNT(*) AS count,
           SUM(COALESCE(space_saved_bytes, 0)) AS savedBytes,
           SUM(original_size_bytes) AS originalBytes
         FROM jobs
         WHERE status = 'completed' AND completed_at IS NOT NULL
         GROUP BY SUBSTR(completed_at, 1, 10)
         ORDER BY date DESC
         LIMIT 30`
      )
      .all() as Array<Record<string, unknown>>;

    return {
      totalCompleted: agg.completedCount,
      totalSkipped: agg.skippedCount,
      totalFailed: agg.failedCount,
      totalOriginalBytes: agg.totalOriginalBytes,
      totalNewBytes: agg.totalNewBytes,
      totalSavedBytes: agg.totalSavedBytes,
      averageSavingsPercent,
      byLibrary: libRows.map((r) => ({
        libraryId: r.libraryId !== null && r.libraryId !== undefined ? Number(r.libraryId) : null,
        libraryName: String(r.libraryName),
        completedCount: Number(r.completedCount ?? 0),
        originalBytes: Number(r.originalBytes ?? 0),
        newBytes: Number(r.newBytes ?? 0),
        savedBytes: Number(r.savedBytes ?? 0),
      })),
      byCodec: codecRows.map((r) => ({
        codec: String(r.codec),
        count: Number(r.count ?? 0),
        originalBytes: Number(r.originalBytes ?? 0),
        savedBytes: Number(r.savedBytes ?? 0),
      })),
      dailySavings: dailyRows
        .map((r) => ({
          date: String(r.date),
          count: Number(r.count ?? 0),
          savedBytes: Number(r.savedBytes ?? 0),
          originalBytes: Number(r.originalBytes ?? 0),
        }))
        .reverse(),
    };
  }

  close(): void {
    this.db.close();
  }
}

function clampNumber(val: number, min: number, max: number): number {
  const num = Number(val);
  if (Number.isNaN(num)) return min;
  return Math.min(max, Math.max(min, num));
}

export function resolveEffectiveSettings(
  globalSettings: ConversionSettings,
  library?: Library | null
): ConversionSettings {
  if (!library?.settingsOverrides) return globalSettings;
  const o = library.settingsOverrides;
  return {
    ...globalSettings,
    ...(o.crf !== undefined ? { crf: clampNumber(o.crf, 0, 51) } : {}),
    ...(o.preset !== undefined ? { preset: o.preset } : {}),
    ...(o.tune !== undefined ? { tune: o.tune } : {}),
    ...(o.bitDepthMode !== undefined ? { bitDepthMode: o.bitDepthMode } : {}),
    ...(o.audioMode !== undefined ? { audioMode: o.audioMode } : {}),
    ...(o.maxResolution !== undefined ? { maxResolution: o.maxResolution } : {}),
    ...(o.dolbyVisionMode !== undefined ? { dolbyVisionMode: o.dolbyVisionMode } : {}),
  };
}

function sanitizeOverrides(
  overrides: LibrarySettingsOverride | null | undefined
): string | null {
  if (!overrides) return null;
  const cleaned: LibrarySettingsOverride = {};
  if (overrides.crf !== undefined && !Number.isNaN(Number(overrides.crf))) {
    cleaned.crf = clampNumber(overrides.crf, 0, 51);
  }
  if (overrides.preset) cleaned.preset = overrides.preset;
  if (overrides.tune) cleaned.tune = overrides.tune;
  if (overrides.bitDepthMode) cleaned.bitDepthMode = overrides.bitDepthMode;
  if (overrides.audioMode) cleaned.audioMode = overrides.audioMode;
  if (overrides.maxResolution) cleaned.maxResolution = overrides.maxResolution;
  if (overrides.dolbyVisionMode) cleaned.dolbyVisionMode = overrides.dolbyVisionMode;
  return Object.keys(cleaned).length > 0 ? JSON.stringify(cleaned) : null;
}

function mapLibraryRow(row: Record<string, unknown>): Library {
  let extensions: string[] = ['.mkv', '.mp4'];
  try {
    extensions = JSON.parse(String(row.extensions ?? '[]'));
  } catch {
    extensions = ['.mkv'];
  }
  let settingsOverrides: LibrarySettingsOverride | null = null;
  if (row.settings_overrides) {
    try {
      const parsed = JSON.parse(String(row.settings_overrides)) as LibrarySettingsOverride;
      if (parsed && Object.keys(parsed).length > 0) {
        settingsOverrides = parsed;
      }
    } catch {
      settingsOverrides = null;
    }
  }
  return {
    id: Number(row.id),
    name: String(row.name),
    path: String(row.path),
    includeSubfolders: Number(row.include_subfolders) === 1,
    extensions,
    enabled: Number(row.enabled) === 1,
    watchEnabled: Number(row.watch_enabled ?? 0) === 1,
    settingsOverrides,
    lastScannedAt: row.last_scanned_at ? String(row.last_scanned_at) : null,
    fileCount: Number(row.file_count ?? 0),
    hevcCount: Number(row.hevc_count ?? 0),
    pendingCount: Number(row.pending_count ?? 0),
    totalSizeBytes: Number(row.total_size_bytes ?? 0),
    createdAt: String(row.created_at),
  };
}

function mapJobRow(row: Record<string, unknown>): VideoJob {
  return {
    id: Number(row.id),
    libraryId: row.library_id !== null && row.library_id !== undefined ? Number(row.library_id) : null,
    filePath: String(row.file_path),
    fileName: String(row.file_name),
    outputPath: row.output_path ? String(row.output_path) : null,
    status: String(row.status) as JobStatus,
    originalCodec: row.original_codec ? String(row.original_codec) : null,
    originalBitDepth:
      row.original_bit_depth !== null && row.original_bit_depth !== undefined
        ? Number(row.original_bit_depth)
        : null,
    targetBitDepth:
      row.target_bit_depth !== null && row.target_bit_depth !== undefined
        ? Number(row.target_bit_depth)
        : null,
    isHdr: Number(row.is_hdr ?? 0) === 1,
    isDolbyVision: Number(row.is_dolby_vision ?? 0) === 1,
    dolbyVisionProfile: row.dv_profile ? String(row.dv_profile) : null,
    originalWidth: row.original_width !== null ? Number(row.original_width) : null,
    originalHeight: row.original_height !== null ? Number(row.original_height) : null,
    originalBitrate: row.original_bitrate !== null ? Number(row.original_bitrate) : null,
    durationSec: row.duration_sec !== null ? Number(row.duration_sec) : null,
    originalSizeBytes: Number(row.original_size_bytes ?? 0),
    newSizeBytes: row.new_size_bytes !== null ? Number(row.new_size_bytes) : null,
    spaceSavedBytes: row.space_saved_bytes !== null ? Number(row.space_saved_bytes) : null,
    progressPercent: Number(row.progress_percent ?? 0),
    fps: row.fps !== null ? Number(row.fps) : null,
    speed: row.speed ? String(row.speed) : null,
    etaSeconds: row.eta_seconds !== null ? Number(row.eta_seconds) : null,
    currentOutputBytes:
      row.current_output_bytes !== null ? Number(row.current_output_bytes) : null,
    errorMessage: row.error_message ? String(row.error_message) : null,
    skipReason: row.skip_reason ? String(row.skip_reason) : null,
    startedAt: row.started_at ? String(row.started_at) : null,
    completedAt: row.completed_at ? String(row.completed_at) : null,
    createdAt: String(row.created_at),
  };
}
