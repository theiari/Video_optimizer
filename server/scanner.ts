import fs from 'node:fs/promises';
import path from 'node:path';
import type { AppDatabase } from './db.js';
import { isAv1Codec, isHevcCodec, probeVideo } from './ffprobe.js';
import { sse } from './sse.js';
import type { Library } from './types.js';

export interface DirectoryEntry {
  name: string;
  path: string;
  isDirectory: boolean;
}

export interface DirectoryListing {
  currentPath: string;
  parentPath: string | null;
  entries: DirectoryEntry[];
}

export async function browseDirectory(targetPath?: string): Promise<DirectoryListing> {
  let resolved = targetPath ? path.resolve(targetPath) : getInitialBrowsePath();

  try {
    const stat = await fs.stat(resolved);
    if (!stat.isDirectory()) {
      resolved = path.dirname(resolved);
    }
  } catch {
    resolved = getInitialBrowsePath();
  }

  const dirents = await fs.readdir(resolved, { withFileTypes: true });
  const entries: DirectoryEntry[] = [];

  for (const d of dirents) {
    if (!d.isDirectory()) continue;
    if (d.name.startsWith('.') || d.name === '$RECYCLE.BIN' || d.name === 'System Volume Information') {
      continue;
    }
    entries.push({
      name: d.name,
      path: path.join(resolved, d.name),
      isDirectory: true,
    });
  }

  entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));

  const parent = path.dirname(resolved);
  return {
    currentPath: resolved,
    parentPath: parent !== resolved ? parent : null,
    entries,
  };
}

function getInitialBrowsePath(): string {
  if (process.env.MEDIA_DIR) return path.resolve(process.env.MEDIA_DIR);
  if (process.platform !== 'win32') {
    return '/';
  }
  return process.cwd();
}

export interface ScanResult {
  libraryId: number;
  scannedFiles: number;
  hevcFiles: number;
  queuedFiles: number;
  skippedFiles: number;
  totalSizeBytes: number;
}

export async function scanLibrary(
  db: AppDatabase,
  library: Library,
  options?: { queueCandidates?: boolean }
): Promise<ScanResult> {
  const settings = db.getSettings();
  const shouldQueue = options?.queueCandidates ?? settings.autoQueueOnScan;
  const allowedExts = new Set(
    library.extensions.map((e) => (e.startsWith('.') ? e.toLowerCase() : `.${e.toLowerCase()}`))
  );

  const discovered: Array<{ filePath: string; sizeBytes: number }> = [];
  await walkFolder(library.path, library.includeSubfolders, allowedExts, discovered);

  let hevcFiles = 0;
  let queuedFiles = 0;
  let skippedFiles = 0;
  let totalSizeBytes = 0;
  const minBytes = settings.minFileSizeMb * 1024 * 1024;

  const existingJobs = new Map(db.listJobs('all', 50000).map((j) => [j.filePath, j]));

  for (let i = 0; i < discovered.length; i++) {
    const item = discovered[i];
    totalSizeBytes += item.sizeBytes;

    const existing = existingJobs.get(item.filePath);
    if (existing) {
      if (isHevcCodec(existing.originalCodec) || existing.status === 'completed') {
        hevcFiles++;
      } else if (existing.status === 'pending' || existing.status === 'processing') {
        queuedFiles++;
      } else if (existing.status === 'skipped') {
        skippedFiles++;
      }
      continue;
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
      const probe = await probeVideo(item.filePath);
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
      // ffprobe unavailable or unreadable file
    }

    if (codec && isHevcCodec(codec)) {
      hevcFiles++;
      if (settings.skipAlreadyHevc) {
        continue;
      }
    }

    if (codec && isAv1Codec(codec) && settings.skipAv1) {
      skippedFiles++;
      continue;
    }

    if (item.sizeBytes < minBytes) {
      skippedFiles++;
      continue;
    }

    if (shouldQueue) {
      db.upsertJob({
        libraryId: library.id,
        filePath: item.filePath,
        originalSizeBytes: item.sizeBytes,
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
      queuedFiles++;
    }

    if (i % 10 === 0 || i === discovered.length - 1) {
      sse.emit('scan_progress', {
        libraryId: library.id,
        processed: i + 1,
        total: discovered.length,
        queuedFiles,
      });
    }
  }

  db.updateLibraryStats(library.id, {
    fileCount: discovered.length,
    hevcCount: hevcFiles,
    pendingCount: queuedFiles,
    totalSizeBytes,
  });

  return {
    libraryId: library.id,
    scannedFiles: discovered.length,
    hevcFiles,
    queuedFiles,
    skippedFiles,
    totalSizeBytes,
  };
}

async function walkFolder(
  dirPath: string,
  recursive: boolean,
  allowedExts: Set<string>,
  results: Array<{ filePath: string; sizeBytes: number }>
): Promise<void> {
  let dirents;
  try {
    dirents = await fs.readdir(dirPath, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of dirents) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      if (recursive && !entry.name.startsWith('.')) {
        await walkFolder(fullPath, recursive, allowedExts, results);
      }
    } else if (entry.isFile()) {
      if (
        entry.name.startsWith('.opti-tmp-') ||
        entry.name.endsWith('.opti-bak') ||
        entry.name.includes('.hevc.')
      ) {
        continue;
      }
      const ext = path.extname(entry.name).toLowerCase();
      if (allowedExts.has(ext)) {
        try {
          const stat = await fs.stat(fullPath);
          results.push({ filePath: fullPath, sizeBytes: stat.size });
        } catch {
          // ignore
        }
      }
    }
  }
}
