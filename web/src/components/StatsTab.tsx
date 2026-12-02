import { useEffect, useState } from 'react';
import {
  BarChart3,
  CheckCircle2,
  Film,
  FolderOpen,
  HardDrive,
  RefreshCw,
  TrendingDown,
} from 'lucide-react';
import { api } from '../api';
import type { StatsSummary } from '../types';
import { formatBytes } from '../utils';

export function StatsTab() {
  const [stats, setStats] = useState<StatsSummary | null>(null);
  const [loading, setLoading] = useState(true);

  const loadStats = async () => {
    setLoading(true);
    try {
      const data = await api.getStats();
      setStats(data);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadStats();
  }, []);

  if (loading && !stats) {
    return (
      <div className="rounded-2xl border border-slate-800/90 bg-slate-900/70 p-12 text-center text-xs text-slate-400">
        Loading statistics...
      </div>
    );
  }

  if (!stats) return null;

  const maxDailySaved = Math.max(1, ...stats.dailySavings.map((d) => Math.max(0, d.savedBytes)));

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold text-white">
            <BarChart3 className="h-4 w-4 text-indigo-400" />
            Optimization Analytics & Savings History
          </h2>
          <p className="text-xs text-slate-400">
            Cumulative disk savings, per-library breakdown, and source codec compression ratios.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadStats()}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-800/90 bg-slate-900/70 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-slate-400">
              Total Space Reclaimed
            </span>
            <HardDrive className="h-4 w-4 text-emerald-400" />
          </div>
          <p className="mt-3 text-2xl font-bold text-white">{formatBytes(stats.totalSavedBytes)}</p>
          <p className="mt-1 text-xs text-slate-400">
            {formatBytes(stats.totalOriginalBytes)} → {formatBytes(stats.totalNewBytes)}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-800/90 bg-slate-900/70 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-slate-400">
              Avg Compression
            </span>
            <TrendingDown className="h-4 w-4 text-indigo-400" />
          </div>
          <p className="mt-3 text-2xl font-bold text-emerald-400">
            -{stats.averageSavingsPercent}%
          </p>
          <p className="mt-1 text-xs text-slate-400">Average size reduction per file</p>
        </div>

        <div className="rounded-2xl border border-slate-800/90 bg-slate-900/70 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-slate-400">
              Completed Files
            </span>
            <CheckCircle2 className="h-4 w-4 text-sky-400" />
          </div>
          <p className="mt-3 text-2xl font-bold text-white">{stats.totalCompleted}</p>
          <p className="mt-1 text-xs text-slate-400">
            {stats.totalSkipped} skipped • {stats.totalFailed} failed
          </p>
        </div>

        <div className="rounded-2xl border border-slate-800/90 bg-slate-900/70 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-slate-400">
              Top Source Codec
            </span>
            <Film className="h-4 w-4 text-amber-400" />
          </div>
          <p className="mt-3 font-mono text-2xl font-bold uppercase text-white">
            {stats.byCodec[0]?.codec ?? '—'}
          </p>
          <p className="mt-1 text-xs text-slate-400">
            {stats.byCodec[0]
              ? `${stats.byCodec[0].count} files (${formatBytes(stats.byCodec[0].savedBytes)} saved)`
              : 'No completed encodes yet'}
          </p>
        </div>
      </div>

      {/* Daily Savings Bar Chart */}
      <div className="rounded-2xl border border-slate-800/90 bg-slate-900/70 p-5">
        <h3 className="mb-4 text-sm font-semibold text-white">
          Space Saved Over Time (Last 30 Active Days)
        </h3>
        {stats.dailySavings.length === 0 ? (
          <p className="py-8 text-center text-xs text-slate-500">
            No completed conversions recorded yet. Start the queue to populate timeline stats.
          </p>
        ) : (
          <div className="flex h-44 items-end gap-2 overflow-x-auto pb-2">
            {stats.dailySavings.map((day) => {
              const heightPct = Math.max(6, Math.round((Math.max(0, day.savedBytes) / maxDailySaved) * 100));
              return (
                <div
                  key={day.date}
                  className="group flex min-w-[28px] flex-1 flex-col items-center gap-1.5"
                  title={`${day.date}: ${formatBytes(day.savedBytes)} saved (${day.count} files)`}
                >
                  <span className="font-mono text-[10px] text-emerald-400 opacity-0 transition group-hover:opacity-100">
                    {formatBytes(day.savedBytes)}
                  </span>
                  <div className="flex h-28 w-full items-end rounded-t-md bg-slate-950/60 p-0.5">
                    <div
                      className="w-full rounded-t bg-gradient-to-t from-indigo-600 to-emerald-400 transition-all"
                      style={{ height: `${heightPct}%` }}
                    />
                  </div>
                  <span className="font-mono text-[10px] text-slate-500">
                    {day.date.slice(5)}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Per-Library & Per-Codec Breakdown */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-800/90 bg-slate-900/70 p-5">
          <h3 className="mb-4 flex items-center gap-2 text-sm font-semibold text-white">
            <FolderOpen className="h-4 w-4 text-indigo-400" />
            Savings by Library
          </h3>
          {stats.byLibrary.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500">No library data yet.</p>
          ) : (
            <div className="space-y-3.5">
              {stats.byLibrary.map((lib) => {
                const pct =
                  lib.originalBytes > 0
                    ? ((lib.savedBytes / lib.originalBytes) * 100).toFixed(1)
                    : '0.0';
                return (
                  <div key={lib.libraryName} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-200">
                        {lib.libraryName}{' '}
                        <span className="text-slate-500">({lib.completedCount} files)</span>
                      </span>
                      <span className="font-mono text-emerald-400">
                        {formatBytes(lib.savedBytes)} (-{pct}%)
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
                      <div
                        className="h-full rounded-full bg-indigo-500"
                        style={{
                          width: `${Math.min(100, Math.max(4, Number(pct)))}%`,
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-slate-800/90 bg-slate-900/70 p-5">
          <h3 className="mb-4 flex items-center gap-2 text-sm font-semibold text-white">
            <Film className="h-4 w-4 text-sky-400" />
            Savings by Source Codec
          </h3>
          {stats.byCodec.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500">No codec data yet.</p>
          ) : (
            <div className="space-y-3.5">
              {stats.byCodec.map((c) => {
                const pct =
                  c.originalBytes > 0
                    ? ((c.savedBytes / c.originalBytes) * 100).toFixed(1)
                    : '0.0';
                return (
                  <div key={c.codec} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-mono font-semibold uppercase text-slate-200">
                        {c.codec}{' '}
                        <span className="font-sans font-normal text-slate-500">
                          ({c.count} files)
                        </span>
                      </span>
                      <span className="font-mono text-sky-300">
                        {formatBytes(c.savedBytes)} (-{pct}%)
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
                      <div
                        className="h-full rounded-full bg-sky-500"
                        style={{
                          width: `${Math.min(100, Math.max(4, Number(pct)))}%`,
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
