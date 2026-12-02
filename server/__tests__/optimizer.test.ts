import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { AppDatabase, DEFAULT_SETTINGS, resolveEffectiveSettings } from '../db.js';
import {
  buildFfmpegArgs,
  detectBitDepthFromStream,
  detectDolbyVisionFromStream,
  isHevcCodec,
  resolveTargetBitDepth,
} from '../ffprobe.js';
import { createApp } from '../index.js';
import { isWithinScheduleWindow, OptimizerEngine, resolveOutputPath } from '../optimizer.js';
import { browseDirectory, scanLibrary } from '../scanner.js';
import { LibraryWatcher } from '../watcher.js';
import type { ProbeResult } from '../types.js';

function makeProbe(overrides: Partial<ProbeResult> = {}): ProbeResult {
  return {
    durationSec: 120,
    videoCodec: 'h264',
    videoProfile: 'High',
    width: 1920,
    height: 1080,
    bitrate: 8_000_000,
    pixelFormat: 'yuv420p',
    bitDepth: 8,
    isHdr: false,
    isDolbyVision: false,
    dolbyVisionProfile: null,
    colorPrimaries: null,
    colorTransfer: null,
    colorSpace: null,
    audioStreams: [{ index: 1, codec: 'dts', language: 'eng', channels: 6 }],
    subtitleStreams: [{ index: 2, codec: 'subrip', language: 'eng' }],
    ...overrides,
  };
}

test('auto bit-depth detection keeps 8-bit as 8-bit and 10-bit/HDR as 10-bit', () => {
  assert.equal(detectBitDepthFromStream('yuv420p', 'High', 8), 8);
  assert.equal(detectBitDepthFromStream('yuv420p10le', 'Main 10', 10), 10);
  assert.equal(detectBitDepthFromStream('p010le', 'High 10', 0), 10);

  const probe8 = makeProbe({ bitDepth: 8, pixelFormat: 'yuv420p', isHdr: false });
  const probe10 = makeProbe({
    bitDepth: 10,
    pixelFormat: 'yuv420p10le',
    isHdr: true,
    colorPrimaries: 'bt2020',
    colorTransfer: 'smpte2084',
    colorSpace: 'bt2020nc',
  });

  assert.equal(resolveTargetBitDepth({ ...DEFAULT_SETTINGS, bitDepthMode: 'auto' }, probe8), 8);
  assert.equal(resolveTargetBitDepth({ ...DEFAULT_SETTINGS, bitDepthMode: 'auto' }, probe10), 10);

  const args8 = buildFfmpegArgs('/media/8bit.mkv', '/media/.tmp.mkv', DEFAULT_SETTINGS, probe8);
  assert.equal(args8[args8.indexOf('-pix_fmt') + 1], 'yuv420p');
  assert.equal(args8[args8.indexOf('-profile:v') + 1], 'main');

  const args10 = buildFfmpegArgs('/media/hdr.mkv', '/media/.tmp.mkv', DEFAULT_SETTINGS, probe10);
  assert.equal(args10[args10.indexOf('-pix_fmt') + 1], 'yuv420p10le');
  assert.equal(args10[args10.indexOf('-profile:v') + 1], 'main10');
  assert.ok(args10[args10.indexOf('-x265-params') + 1].includes('hdr10-opt=1'));
  assert.equal(args10[args10.indexOf('-color_trc') + 1], 'smpte2084');
});

test('buildFfmpegArgs applies runner threads, filters, smart audio, and language mapping', () => {
  const probe4k = makeProbe({
    width: 3840,
    height: 2160,
    audioStreams: [
      { index: 1, codec: 'dts', language: 'eng', channels: 6 },
      { index: 2, codec: 'ac3', language: 'fra', channels: 2 },
    ],
    subtitleStreams: [
      { index: 3, codec: 'hdmv_pgs_subtitle', language: 'eng' },
      { index: 4, codec: 'subrip', language: 'eng' },
    ],
  });

  const args = buildFfmpegArgs(
    '/media/4k.mkv',
    '/media/.tmp.mkv',
    {
      ...DEFAULT_SETTINGS,
      threadsPerWorker: 4,
      maxResolution: '1080p',
      deinterlace: 'bwdif',
      audioMode: 'smart_aac',
      audioBitrateKbps: 256,
      audioChannels: 'stereo',
      keepAudioLanguages: 'eng',
      subtitleMode: 'text_only',
      aqMode: 3,
      tune: 'grain',
    },
    probe4k
  );

  assert.equal(args[args.indexOf('-threads') + 1], '4');
  assert.equal(args[args.indexOf('-vf') + 1], "bwdif=0:-1:0,scale='min(1920,iw)':-2");
  assert.ok(args.includes('0:1'));
  assert.ok(!args.includes('0:2'));
  assert.ok(args.includes('0:4'));
  assert.ok(!args.includes('0:3'));
  assert.equal(args[args.indexOf('-c:a') + 1], 'aac');
  assert.equal(args[args.indexOf('-ac') + 1], '2');
  assert.ok(args[args.indexOf('-x265-params') + 1].includes('aq-mode=3'));
});

test('buildFfmpegArgs generates bitrate mode with maxrate/bufsize', () => {
  const args = buildFfmpegArgs('/media/show.avi', '/media/.tmp.mkv', {
    ...DEFAULT_SETTINGS,
    encoder: 'libx265',
    rateControl: 'bitrate',
    bitrateKbps: 3500,
    maxBitrateKbps: 5000,
    bufsizeKbps: 0,
    audioMode: 'opus',
    audioBitrateKbps: 160,
  });

  assert.equal(args[args.indexOf('-b:v') + 1], '3500k');
  assert.equal(args[args.indexOf('-maxrate') + 1], '5000k');
  assert.equal(args[args.indexOf('-bufsize') + 1], '10000k');
  assert.equal(args[args.indexOf('-c:a') + 1], 'libopus');
  assert.equal(args[args.indexOf('-b:a') + 1], '160k');
  assert.ok(!args.includes('-crf'));
});

test('two-pass encoding builds pass 1 null output and pass 2 final output args', () => {
  const settings = {
    ...DEFAULT_SETTINGS,
    rateControl: 'bitrate' as const,
    bitrateKbps: 4500,
    twoPass: true,
  };
  const pass1 = buildFfmpegArgs('/media/movie.mkv', '/dev/null', settings, makeProbe(), {
    pass: 1,
    passLogFile: '/tmp/.opti-pass-1',
  });
  assert.ok(pass1.includes('-an'));
  assert.ok(pass1.includes('-sn'));
  assert.equal(pass1[pass1.indexOf('-pass') + 1], '1');
  assert.equal(pass1[pass1.indexOf('-passlogfile') + 1], '/tmp/.opti-pass-1');
  assert.equal(pass1[pass1.indexOf('-f') + 1], 'null');

  const pass2 = buildFfmpegArgs('/media/movie.mkv', '/media/.opti-tmp.mkv', settings, makeProbe(), {
    pass: 2,
    passLogFile: '/tmp/.opti-pass-1',
  });
  assert.ok(!pass2.includes('-an'));
  assert.equal(pass2[pass2.indexOf('-pass') + 1], '2');
  assert.equal(pass2[pass2.indexOf('-passlogfile') + 1], '/tmp/.opti-pass-1');
  assert.equal(pass2[pass2.indexOf('-c:a') + 1], 'copy');
});

test('detectDolbyVisionFromStream detects DV profiles and codec tags', () => {
  const dv81 = detectDolbyVisionFromStream({
    side_data_list: [
      {
        side_data_type: 'DOVI configuration record',
        dv_profile: 8,
        dv_bl_signal_compatibility_id: 1,
      },
    ],
  });
  assert.deepEqual(dv81, { isDolbyVision: true, dolbyVisionProfile: '8.1' });

  const dv5 = detectDolbyVisionFromStream({
    side_data_list: [{ side_data_type: 'DOVI configuration record', dv_profile: 5 }],
  });
  assert.deepEqual(dv5, { isDolbyVision: true, dolbyVisionProfile: '5' });

  const dvTag = detectDolbyVisionFromStream({ codec_tag_string: 'dvh1' });
  assert.deepEqual(dvTag, { isDolbyVision: true, dolbyVisionProfile: null });

  const nonDv = detectDolbyVisionFromStream({ codec_tag_string: 'hvc1', side_data_list: [] });
  assert.deepEqual(nonDv, { isDolbyVision: false, dolbyVisionProfile: null });
});

test('cleanupStaleTempFiles removes orphaned .opti-tmp-* and .opti-pass-* files', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vo-clean-'));
  try {
    await fs.writeFile(path.join(tmpDir, '.opti-tmp-123.mkv'), 'temp');
    await fs.writeFile(path.join(tmpDir, '.opti-pass-123-0.log'), 'log');
    await fs.writeFile(path.join(tmpDir, 'real-movie.mkv'), 'keep');

    const db = new AppDatabase(':memory:');
    db.saveSettings({ customTempDir: tmpDir });
    const engine = new OptimizerEngine(db);
    const removed = await engine.cleanupStaleTempFiles();
    assert.equal(removed, 2);

    const remaining = await fs.readdir(tmpDir);
    assert.deepEqual(remaining, ['real-movie.mkv']);
    db.close();
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('isWithinScheduleWindow handles overnight and daytime windows', () => {
  const overnight = { ...DEFAULT_SETTINGS, scheduleStartHour: 22, scheduleEndHour: 6 };
  assert.equal(isWithinScheduleWindow(overnight, new Date('2026-01-01T23:30:00')), true);
  assert.equal(isWithinScheduleWindow(overnight, new Date('2026-01-01T04:00:00')), true);
  assert.equal(isWithinScheduleWindow(overnight, new Date('2026-01-01T14:00:00')), false);

  const daytime = { ...DEFAULT_SETTINGS, scheduleStartHour: 9, scheduleEndHour: 17 };
  assert.equal(isWithinScheduleWindow(daytime, new Date('2026-01-01T10:00:00')), true);
  assert.equal(isWithinScheduleWindow(daytime, new Date('2026-01-01T20:00:00')), false);
});

test('isHevcCodec and resolveOutputPath behave accurately', () => {
  assert.equal(isHevcCodec('hevc'), true);
  assert.equal(isHevcCodec('H265'), true);
  assert.equal(isHevcCodec('h264'), false);

  assert.equal(
    resolveOutputPath('/media/movies/Film.avi', {
      ...DEFAULT_SETTINGS,
      outputContainer: 'mkv',
      originalAction: 'replace',
    }),
    path.join('/media/movies', 'Film.mkv')
  );

  assert.equal(
    resolveOutputPath('/media/movies/Film.mkv', {
      ...DEFAULT_SETTINGS,
      outputContainer: 'mkv',
      originalAction: 'keep_alongside',
    }),
    path.join('/media/movies', 'Film.hevc.mkv')
  );
});

test('database settings, libraries, and jobs persistence work end-to-end', () => {
  const db = new AppDatabase(':memory:');
  try {
    const initial = db.getSettings();
    assert.equal(initial.crf, 22);
    assert.equal(initial.bitDepthMode, 'auto');

    const updated = db.saveSettings({
      crf: 25,
      bitrateKbps: 3000,
      concurrency: 3,
      threadsPerWorker: 4,
      bitDepthMode: 'auto',
    });
    assert.equal(updated.crf, 25);
    assert.equal(updated.concurrency, 3);
    assert.equal(updated.threadsPerWorker, 4);

    const lib = db.createLibrary({
      name: 'Movies',
      path: '/tmp/movies',
      includeSubfolders: true,
      extensions: ['.mkv', 'mp4'],
    });
    assert.deepEqual(lib.extensions, ['.mkv', '.mp4']);

    const { job } = db.upsertJob({
      libraryId: lib.id,
      filePath: '/tmp/movies/Test.mkv',
      originalSizeBytes: 500_000_000,
    });
    assert.equal(job.status, 'pending');
    assert.equal(job.fileName, 'Test.mkv');

    db.updateJob(job.id, { status: 'processing', progressPercent: 42.5 });
    const resetCount = db.resetInterruptedJobs();
    assert.equal(resetCount, 1);
    assert.equal(db.getJob(job.id)?.status, 'pending');
  } finally {
    db.close();
  }
});

test('scanner discovers subfolders, filters extensions, and skips small/temp files', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vo-scan-'));
  try {
    const subDir = path.join(tmpDir, 'Season 1');
    await fs.mkdir(subDir, { recursive: true });
    await fs.writeFile(path.join(tmpDir, 'movie.mkv'), Buffer.alloc(1024));
    await fs.writeFile(path.join(subDir, 'episode.mkv'), Buffer.alloc(1024));
    await fs.writeFile(path.join(subDir, '.opti-tmp-1.mkv'), Buffer.alloc(1024));
    await fs.writeFile(path.join(subDir, 'notes.txt'), 'ignore');

    const db = new AppDatabase(':memory:');
    db.saveSettings({ minFileSizeMb: 0 });
    const lib = db.createLibrary({
      name: 'Temp Media',
      path: tmpDir,
      includeSubfolders: true,
      extensions: ['.mkv'],
    });

    const res = await scanLibrary(db, lib, { queueCandidates: true });
    assert.equal(res.scannedFiles, 2);
    assert.equal(res.queuedFiles, 2);

    const listing = await browseDirectory(tmpDir);
    assert.equal(listing.entries.length, 1);
    assert.equal(listing.entries[0].name, 'Season 1');
    db.close();
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('HTTP API serves health, settings, command preview, libraries, and dashboard', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vo-api-'));
  const { app, db, engine } = createApp(':memory:');
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const base = `http://127.0.0.1:${addr.port}`;

  try {
    const healthRes = await fetch(`${base}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('x-frame-options'), 'SAMEORIGIN');
    assert.ok(healthRes.headers.get('content-security-policy')?.includes("default-src 'self'"));
    const health = (await healthRes.json()) as { ok: boolean };
    assert.equal(health.ok, true);

    const putSett = await fetch(`${base}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ crf: 20, minFileSizeMb: 0, concurrency: 2, threadsPerWorker: 4 }),
    });
    assert.equal(putSett.status, 200);
    const settJson = (await putSett.json()) as { crf: number; concurrency: number };
    assert.equal(settJson.crf, 20);
    assert.equal(settJson.concurrency, 2);

    const previewRes = await fetch(`${base}/api/settings/preview-command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sampleBitDepth: 8, settings: { bitDepthMode: 'auto' } }),
    });
    assert.equal(previewRes.status, 200);
    const previewJson = (await previewRes.json()) as { command: string };
    assert.ok(previewJson.command.includes('yuv420p'));

    await fs.writeFile(path.join(tmpDir, 'sample.mkv'), Buffer.alloc(512));
    const createLib = await fetch(`${base}/api/libraries`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Test', path: tmpDir, includeSubfolders: true }),
    });
    assert.equal(createLib.status, 201);
    const lib = (await createLib.json()) as { id: number };

    const scanRes = await fetch(`${base}/api/libraries/${lib.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ queueCandidates: true }),
    });
    assert.equal(scanRes.status, 200);

    const dashRes = await fetch(`${base}/api/dashboard`);
    const dash = (await dashRes.json()) as { pendingCount: number; maxRunners: number };
    assert.equal(dash.pendingCount, 1);
    assert.equal(dash.maxRunners, 2);

    const statsRes = await fetch(`${base}/api/stats`);
    assert.equal(statsRes.status, 200);
    const stats = (await statsRes.json()) as { totalCompleted: number; byLibrary: unknown[] };
    assert.equal(stats.totalCompleted, 0);
    assert.ok(Array.isArray(stats.byLibrary));

    const notifRes = await fetch(`${base}/api/notifications/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ settings: { notificationsEnabled: false } }),
    });
    assert.equal(notifRes.status, 200);
    const notifJson = (await notifRes.json()) as { ok: boolean };
    assert.equal(notifJson.ok, true);
  } finally {
    engine.stopAll();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('per-library settings overrides, watcher detection, and stats aggregation work', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vo-tier1-'));
  const db = new AppDatabase(':memory:');
  try {
    db.saveSettings({ minFileSizeMb: 0 });
    const lib = db.createLibrary({
      name: 'Anime',
      path: tmpDir,
      watchEnabled: true,
      settingsOverrides: { crf: 18, tune: 'animation', preset: 'slow' },
    });
    assert.equal(lib.watchEnabled, true);
    assert.equal(lib.settingsOverrides?.crf, 18);
    assert.equal(lib.settingsOverrides?.tune, 'animation');

    const effective = resolveEffectiveSettings(db.getSettings(), lib);
    assert.equal(effective.crf, 18);
    assert.equal(effective.tune, 'animation');
    assert.equal(effective.preset, 'slow');

    const engine = new OptimizerEngine(db);
    const watcher = new LibraryWatcher(db, engine, 50);
    const videoFile = path.join(tmpDir, 'episode01.mkv');
    await fs.writeFile(videoFile, Buffer.alloc(1024));

    const queued = await watcher.handleDetectedFile(lib.id, videoFile);
    assert.equal(queued, true);
    const ignored = await watcher.handleDetectedFile(lib.id, path.join(tmpDir, 'notes.txt'));
    assert.equal(ignored, false);

    const jobs = db.listJobs('all');
    assert.equal(jobs.length, 1);
    db.updateJob(jobs[0].id, {
      status: 'completed',
      originalCodec: 'h264',
      originalSizeBytes: 1000,
      newSizeBytes: 400,
      spaceSavedBytes: 600,
      completedAt: '2026-12-02T09:00:00.000Z',
    });

    const stats = db.getStats();
    assert.equal(stats.totalCompleted, 1);
    assert.equal(stats.totalSavedBytes, 600);
    assert.equal(stats.averageSavingsPercent, 60);
    assert.equal(stats.byLibrary[0].libraryName, 'Anime');
    assert.equal(stats.byCodec[0].codec, 'h264');
    assert.equal(stats.dailySavings.length, 1);
    watcher.closeAll();
  } finally {
    db.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
