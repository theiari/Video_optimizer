import { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  FastForward,
  FileVideo,
  HardDrive,
  Pause,
  Play,
  RotateCcw,
  Search,
  SkipForward,
  Square,
  Terminal,
  Trash2,
  XCircle,
} from 'lucide-react';
import { api } from '../api';
import type { DashboardSummary, VideoJob } from '../types';
import {
  formatBytes,
  formatDuration,
  formatResolution,
  formatSavedPct,
} from '../utils';

interface DashboardTabProps {
  dashboard: DashboardSummary;
  jobs: VideoJob[];
  onRefresh: () => void;
  onGoToLibraries: () => void;
}

type FilterTab = 'all' | 'pending' | 'completed' | 'skipped' | 'failed';

export function DashboardTab({
  dashboard,
  jobs,
  onRefresh,
  onGoToLibraries,
}: DashboardTabProps) {
  const [filter, setFilter] = useState<FilterTab>('all');
  const [search, setSearch] = useState('');
  const [showLogs, setShowLogs] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const filteredJobs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return jobs.filter((job) => {
      if (filter !== 'all') {
        if (filter === 'pending' && !['pending', 'processing', 'probing'].includes(job.status)) {
          return false;
        }
        if (filter === 'failed' && !['failed', 'cancelled'].includes(job.status)) {
          return false;
        }
        if (filter !== 'pending' && filter !== 'failed' && job.status !== filter) {
          return false;
        }
      }
      if (q && !job.fileName.toLowerCase().includes(q) && !job.filePath.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [jobs, filter, search]);

  const savedPercentage =
    dashboard.totalOriginalBytes > 0
      ? ((dashboard.totalSavedBytes / dashboard.totalOriginalBytes) * 100).toFixed(1)
      : '0.0';

  const runAction = async (key: string, fn: () => Promise<unknown>) => {
    setBusyAction(key);
    try {
      await fn();
      onRefresh();
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl border border-slate-800/90 bg-slate-900/70 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-slate-400">
              Total Space Saved
            </span>
            <div className="rounded-lg bg-emerald-500/15 p-2 text-emerald-400">
              <HardDrive className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-white">
              {formatBytes(dashboard.totalSavedBytes)}
            </span>
            {dashboard.totalOriginalBytes > 0 && (
              <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs font-semibold text-emerald-400">
                -{savedPercentage}%
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-slate-400">
            {formatBytes(dashboard.totalOriginalBytes)} → {formatBytes(dashboard.totalNewBytes)}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-800/90 bg-slate-900/70 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-slate-400">
              Pending Queue
            </span>
            <div className="rounded-lg bg-indigo-500/15 p-2 text-indigo-400">
              <Clock className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-white">{dashboard.pendingCount}</span>
            <span className="text-xs text-slate-400">
              {dashboard.activeJobCount > 0
                ? `(${dashboard.activeJobCount}/${dashboard.maxRunners} runners active)`
                : `${dashboard.maxRunners} runner${dashboard.maxRunners > 1 ? 's' : ''} ready`}
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            {dashboard.waitingForSchedule
              ? 'Waiting for scheduled hours'
              : dashboard.queueRunning
                ? dashboard.queuePaused
                  ? 'Paused after active runner(s)'
                  : 'Runners active'
                : 'Queue idle'}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-800/90 bg-slate-900/70 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-slate-400">
              Completed
            </span>
            <div className="rounded-lg bg-sky-500/15 p-2 text-sky-400">
              <CheckCircle2 className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-white">{dashboard.completedCount}</span>
            <span className="text-xs text-slate-400">files converted</span>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            {dashboard.skippedCount} skipped (already optimal)
          </p>
        </div>

        <div className="rounded-2xl border border-slate-800/90 bg-slate-900/70 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-slate-400">
              Queue Controls
            </span>
            <div className="rounded-lg bg-slate-800 p-2 text-slate-300">
              <Activity className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {!dashboard.queueRunning || dashboard.queuePaused ? (
              <button
                type="button"
                disabled={busyAction !== null || (dashboard.pendingCount === 0 && !dashboard.queuePaused)}
                onClick={() => void runAction('start', api.startQueue)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                {dashboard.queuePaused ? 'Resume' : 'Start Queue'}
              </button>
            ) : (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void runAction('pause', api.pauseQueue)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600/90 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-amber-500"
              >
                <Pause className="h-3.5 w-3.5" />
                Pause
              </button>
            )}
            {dashboard.queueRunning && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void runAction('stop', api.stopQueue)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-300 transition hover:bg-rose-500/20"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                Stop
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Active Conversions */}
      {dashboard.activeJobs.length > 0 && (
        <div className="space-y-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-slate-300">
            <span className="h-2 w-2 animate-pulse rounded-full bg-indigo-400" />
            Active Optimization
          </h2>
          <div className="grid grid-cols-1 gap-4">
            {dashboard.activeJobs.map((job) => (
              <div
                key={job.id}
                className="rounded-2xl border border-indigo-500/30 bg-gradient-to-br from-slate-900 via-slate-900 to-indigo-950/30 p-5 shadow-lg"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <FileVideo className="h-4 w-4 shrink-0 text-indigo-400" />
                      <h3 className="truncate text-base font-semibold text-white">
                        {job.fileName}
                      </h3>
                      <span className="rounded-md bg-slate-800 px-2 py-0.5 font-mono text-[11px] uppercase text-slate-300">
                        {job.originalCodec ?? '...'}
                        {job.originalBitDepth ? ` ${job.originalBitDepth}b` : ''} → HEVC
                        {job.targetBitDepth ? ` ${job.targetBitDepth}b` : ''}
                      </span>
                      {job.isDolbyVision && (
                        <span className="rounded-md bg-purple-500/20 px-2 py-0.5 text-[11px] font-semibold text-purple-300">
                          DV{job.dolbyVisionProfile ? ` ${job.dolbyVisionProfile}` : ''}
                        </span>
                      )}
                      {job.isHdr && (
                        <span className="rounded-md bg-amber-500/20 px-2 py-0.5 text-[11px] font-semibold text-amber-300">
                          HDR
                        </span>
                      )}
                      {job.originalWidth && job.originalHeight && (
                        <span className="rounded-md bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300">
                          {formatResolution(job.originalWidth, job.originalHeight)}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 truncate font-mono text-xs text-slate-400">
                      {job.filePath}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void runAction(`skip-${job.id}`, () => api.skipJob(job.id))}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
                    >
                      <SkipForward className="h-3.5 w-3.5" />
                      Skip
                    </button>
                    <button
                      type="button"
                      onClick={() => void runAction(`cancel-${job.id}`, () => api.cancelJob(job.id))}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/20"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      Cancel
                    </button>
                  </div>
                </div>

                {/* Progress Bar */}
                <div className="mt-4">
                  <div className="mb-1.5 flex items-center justify-between text-xs">
                    <span className="font-medium text-indigo-300">
                      {job.status === 'probing'
                        ? 'Analyzing video streams...'
                        : `Encoding (${job.progressPercent.toFixed(1)}%)`}
                    </span>
                    <span className="font-mono text-slate-300">
                      ETA: {formatDuration(job.etaSeconds)}
                    </span>
                  </div>
                  <div className="h-3 w-full overflow-hidden rounded-full bg-slate-800">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-indigo-500 via-sky-400 to-emerald-400 transition-all duration-300"
                      style={{ width: `${Math.max(2, job.progressPercent)}%` }}
                    />
                  </div>
                </div>

                {/* Live Telemetry */}
                <div className="mt-4 grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                  <div className="rounded-xl bg-slate-950/60 px-3 py-2">
                    <span className="text-slate-400">Speed</span>
                    <p className="mt-0.5 font-mono font-semibold text-white">
                      {job.speed ?? '—'}
                    </p>
                  </div>
                  <div className="rounded-xl bg-slate-950/60 px-3 py-2">
                    <span className="text-slate-400">Framerate</span>
                    <p className="mt-0.5 font-mono font-semibold text-white">
                      {job.fps !== null ? `${job.fps.toFixed(1)} fps` : '—'}
                    </p>
                  </div>
                  <div className="rounded-xl bg-slate-950/60 px-3 py-2">
                    <span className="text-slate-400">Original Size</span>
                    <p className="mt-0.5 font-mono font-semibold text-white">
                      {formatBytes(job.originalSizeBytes)}
                    </p>
                  </div>
                  <div className="rounded-xl bg-slate-950/60 px-3 py-2">
                    <span className="text-slate-400">Current Output</span>
                    <p className="mt-0.5 font-mono font-semibold text-emerald-400">
                      {formatBytes(job.currentOutputBytes)}
                    </p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Queue & History Table */}
      <div className="rounded-2xl border border-slate-800/90 bg-slate-900/70">
        <div className="flex flex-col gap-3 border-b border-slate-800 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['all', `All (${jobs.length})`],
                ['pending', `Pending (${dashboard.pendingCount + dashboard.activeJobCount})`],
                ['completed', `Completed (${dashboard.completedCount})`],
                ['skipped', `Skipped (${dashboard.skippedCount})`],
                ['failed', `Failed (${dashboard.failedCount})`],
              ] as Array<[FilterTab, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  filter === key
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-800/70 text-slate-300 hover:bg-slate-800'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter files..."
                className="w-44 rounded-lg border border-slate-700 bg-slate-950 py-1.5 pl-8 pr-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            {dashboard.failedCount > 0 && (
              <button
                type="button"
                onClick={() => void runAction('retry-failed', api.retryFailed)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Retry Failed
              </button>
            )}

            <button
              type="button"
              onClick={() => void runAction('clear-finished', api.clearFinished)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear Finished
            </button>

            <button
              type="button"
              onClick={() => setShowLogs((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                showLogs
                  ? 'border-indigo-500/50 bg-indigo-500/15 text-indigo-300'
                  : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              <Terminal className="h-3.5 w-3.5" />
              Logs
            </button>
          </div>
        </div>

        {showLogs && (
          <div className="border-b border-slate-800 bg-slate-950/90 p-4">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Recent Activity
              </span>
            </div>
            <div className="max-h-44 space-y-1 overflow-y-auto font-mono text-xs">
              {dashboard.recentLogs.length === 0 ? (
                <p className="text-slate-500">No activity logged yet.</p>
              ) : (
                dashboard.recentLogs.map((log) => (
                  <div key={log.id} className="flex gap-2">
                    <span className="shrink-0 text-slate-500">
                      {new Date(log.timestamp).toLocaleTimeString()}
                    </span>
                    <span
                      className={
                        log.level === 'error'
                          ? 'text-rose-400'
                          : log.level === 'warn'
                            ? 'text-amber-400'
                            : log.level === 'success'
                              ? 'text-emerald-400'
                              : 'text-slate-300'
                      }
                    >
                      {log.message}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {filteredJobs.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
            <FastForward className="h-10 w-10 text-slate-600" />
            <h3 className="mt-3 text-sm font-semibold text-slate-200">
              {jobs.length === 0 ? 'Your optimization queue is empty' : 'No matching jobs'}
            </h3>
            <p className="mt-1 max-w-md text-xs text-slate-400">
              {jobs.length === 0
                ? 'Add a video library folder and scan it to automatically discover non-HEVC MKV and video files ready for space-saving conversion.'
                : 'Try changing the status filter or search query.'}
            </p>
            {jobs.length === 0 && (
              <button
                type="button"
                onClick={onGoToLibraries}
                className="mt-4 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
              >
                Go to Libraries
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800/80 bg-slate-950/40 text-[11px] uppercase tracking-wider text-slate-400">
                <tr>
                  <th className="px-4 py-3 font-medium">File</th>
                  <th className="px-4 py-3 font-medium">Source</th>
                  <th className="px-4 py-3 font-medium">Size</th>
                  <th className="px-4 py-3 font-medium">Result / Saved</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {filteredJobs.map((job) => (
                  <tr key={job.id} className="hover:bg-slate-800/30">
                    <td className="max-w-xs px-4 py-3 sm:max-w-md">
                      <div className="truncate font-medium text-slate-100" title={job.filePath}>
                        {job.fileName}
                      </div>
                      <div className="truncate font-mono text-[11px] text-slate-500">
                        {job.filePath}
                      </div>
                      {job.errorMessage && (
                        <div className="mt-1 flex items-center gap-1 text-[11px] text-rose-400">
                          <AlertTriangle className="h-3 w-3 shrink-0" />
                          <span className="truncate">{job.errorMessage}</span>
                        </div>
                      )}
                      {job.skipReason && (
                        <div className="mt-1 text-[11px] text-slate-400">{job.skipReason}</div>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-slate-300">
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] uppercase">
                        {job.originalCodec ?? 'auto'}
                        {job.originalBitDepth ? ` ${job.originalBitDepth}b` : ''}
                      </span>
                      {job.isDolbyVision && (
                        <span className="ml-1 rounded bg-purple-500/20 px-1 py-0.5 text-[10px] font-semibold text-purple-300">
                          DV{job.dolbyVisionProfile ? ` ${job.dolbyVisionProfile}` : ''}
                        </span>
                      )}
                      {job.isHdr && (
                        <span className="ml-1 rounded bg-amber-500/20 px-1 py-0.5 text-[10px] font-semibold text-amber-300">
                          HDR
                        </span>
                      )}
                      {job.originalWidth && job.originalHeight ? (
                        <span className="ml-1.5 text-slate-400">
                          {formatResolution(job.originalWidth, job.originalHeight)}
                        </span>
                      ) : null}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 font-mono text-slate-300">
                      {formatBytes(job.originalSizeBytes)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 font-mono">
                      {job.status === 'completed' && job.newSizeBytes !== null ? (
                        <div>
                          <span className="text-slate-200">{formatBytes(job.newSizeBytes)}</span>
                          <span className="ml-1.5 text-emerald-400">
                            (-{formatSavedPct(job.originalSizeBytes, job.spaceSavedBytes)})
                          </span>
                        </div>
                      ) : job.status === 'processing' ? (
                        <span className="text-indigo-300">{job.progressPercent.toFixed(1)}%</span>
                      ) : (
                        <span className="text-slate-500">—</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <StatusBadge status={job.status} />
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        {job.status === 'pending' && (
                          <button
                            type="button"
                            onClick={() => void runAction(`skip-${job.id}`, () => api.skipJob(job.id))}
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                            title="Skip job"
                          >
                            <SkipForward className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {['failed', 'cancelled', 'skipped'].includes(job.status) && (
                          <button
                            type="button"
                            onClick={() => void runAction(`retry-${job.id}`, () => api.retryJob(job.id))}
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-indigo-300"
                            title="Retry job"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {!['processing', 'probing'].includes(job.status) && (
                          <button
                            type="button"
                            onClick={() => void runAction(`del-${job.id}`, () => api.deleteJob(job.id))}
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-rose-400"
                            title="Remove from list"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function StatusBadge({ status }: { status: VideoJob['status'] }) {
  const styles: Record<VideoJob['status'], string> = {
    pending: 'bg-slate-800 text-slate-300 border-slate-700',
    probing: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
    processing: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
    completed: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    skipped: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    failed: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
    cancelled: 'bg-slate-800 text-slate-400 border-slate-700',
  };

  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium capitalize ${styles[status]}`}
    >
      {status}
    </span>
  );
}
