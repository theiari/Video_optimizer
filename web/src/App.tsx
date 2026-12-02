import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  Film,
  FolderOpen,
  LayoutDashboard,
  Settings,
} from 'lucide-react';
import { api } from './api';
import { DashboardTab } from './components/DashboardTab';
import { LibrariesTab } from './components/LibrariesTab';
import { SettingsTab } from './components/SettingsTab';
import { StatsTab } from './components/StatsTab';
import type {
  ConversionSettings,
  DashboardSummary,
  Library,
  SystemCapabilities,
  VideoJob,
} from './types';

type TabKey = 'dashboard' | 'libraries' | 'stats' | 'settings';

const EMPTY_DASHBOARD: DashboardSummary = {
  queueRunning: false,
  queuePaused: false,
  waitingForSchedule: false,
  activeJobCount: 0,
  maxRunners: 1,
  pendingCount: 0,
  completedCount: 0,
  skippedCount: 0,
  failedCount: 0,
  totalOriginalBytes: 0,
  totalNewBytes: 0,
  totalSavedBytes: 0,
  activeJobs: [],
  recentLogs: [],
};

export function App() {
  const [activeTab, setActiveTab] = useState<TabKey>('dashboard');
  const [dashboard, setDashboard] = useState<DashboardSummary>(EMPTY_DASHBOARD);
  const [jobs, setJobs] = useState<VideoJob[]>([]);
  const [libraries, setLibraries] = useState<Library[]>([]);
  const [settings, setSettings] = useState<ConversionSettings | null>(null);
  const [capabilities, setCapabilities] = useState<SystemCapabilities | null>(null);
  const [connected, setConnected] = useState(true);

  const loadAll = useCallback(async () => {
    try {
      const [dash, jobList, libs, sett, caps] = await Promise.all([
        api.getDashboard(),
        api.listJobs('all'),
        api.listLibraries(),
        api.getSettings(),
        api.getCapabilities(),
      ]);
      setDashboard(dash);
      setJobs(jobList);
      setLibraries(libs);
      setSettings(sett);
      setCapabilities(caps);
      setConnected(true);
    } catch {
      setConnected(false);
    }
  }, []);

  const refreshJobsAndLibs = useCallback(async () => {
    try {
      const [dash, jobList, libs] = await Promise.all([
        api.getDashboard(),
        api.listJobs('all'),
        api.listLibraries(),
      ]);
      setDashboard(dash);
      setJobs(jobList);
      setLibraries(libs);
    } catch {
      // ignore transient
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    const es = new EventSource('/api/events');

    es.addEventListener('dashboard', (ev) => {
      try {
        const next = JSON.parse((ev as MessageEvent).data) as DashboardSummary;
        setDashboard(next);
        setConnected(true);
      } catch {
        // ignore
      }
    });

    es.addEventListener('jobs_changed', () => {
      void refreshJobsAndLibs();
    });

    es.addEventListener('notification', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data) as {
          title?: string;
          message?: string;
        };
        if (
          typeof Notification !== 'undefined' &&
          Notification.permission === 'granted' &&
          data.title
        ) {
          new Notification(data.title, { body: data.message });
        }
      } catch {
        // ignore
      }
    });

    es.onerror = () => {
      setConnected(false);
    };

    es.onopen = () => {
      setConnected(true);
    };

    return () => {
      es.close();
    };
  }, [refreshJobsAndLibs]);

  const navItems: Array<{ key: TabKey; label: string; icon: typeof LayoutDashboard; badge?: number }> = [
    {
      key: 'dashboard',
      label: 'Dashboard',
      icon: LayoutDashboard,
      badge: dashboard.pendingCount + dashboard.activeJobCount,
    },
    {
      key: 'libraries',
      label: 'Libraries',
      icon: FolderOpen,
      badge: libraries.length,
    },
    {
      key: 'stats',
      label: 'Stats',
      icon: BarChart3,
    },
    {
      key: 'settings',
      label: 'Settings',
      icon: Settings,
    },
  ];

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {/* Top Navigation */}
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-slate-950/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-sky-500 shadow-lg shadow-indigo-500/20">
                <Film className="h-5 w-5 text-white" />
              </div>
              <div>
                <h1 className="text-sm font-bold tracking-tight text-white sm:text-base">
                  HEVC Video Optimizer
                </h1>
                <p className="text-[11px] text-slate-400">
                  Space-saving MKV / H.265 transcoder
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 sm:hidden">
              <ConnectionPill connected={connected} running={dashboard.queueRunning} />
            </div>
          </div>

          <nav className="flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900/90 p-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setActiveTab(item.key)}
                  className={`inline-flex flex-1 items-center justify-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition sm:flex-initial ${
                    isActive
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : 'text-slate-400 hover:bg-slate-800 hover:text-slate-100'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  <span>{item.label}</span>
                  {item.badge !== undefined && item.badge > 0 && (
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                        isActive
                          ? 'bg-white/20 text-white'
                          : 'bg-slate-800 text-slate-300'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="hidden items-center gap-2 sm:flex">
            <ConnectionPill connected={connected} running={dashboard.queueRunning} />
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {capabilities && (!capabilities.ffmpegAvailable || !capabilities.ffprobeAvailable) && (
          <div className="mb-6 flex items-start gap-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <div>
              <p className="font-semibold">FFmpeg / FFprobe not detected on this host</p>
              <p className="mt-0.5 text-amber-200/80">
                In local development without FFmpeg installed, you can browse the UI and configure libraries/settings. When running inside the Docker container on Unraid, FFmpeg with HEVC support is built in automatically.
              </p>
            </div>
          </div>
        )}

        {activeTab === 'dashboard' && (
          <DashboardTab
            dashboard={dashboard}
            jobs={jobs}
            onRefresh={() => void refreshJobsAndLibs()}
            onGoToLibraries={() => setActiveTab('libraries')}
          />
        )}

        {activeTab === 'libraries' && (
          <LibrariesTab
            libraries={libraries}
            capabilities={capabilities}
            onRefresh={() => void refreshJobsAndLibs()}
          />
        )}

        {activeTab === 'stats' && <StatsTab />}

        {activeTab === 'settings' && settings && (
          <SettingsTab
            settings={settings}
            capabilities={capabilities}
            onSaved={(next) => setSettings(next)}
          />
        )}
      </main>
    </div>
  );
}

function ConnectionPill({
  connected,
  running,
}: {
  connected: boolean;
  running: boolean;
}) {
  if (!connected) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-[11px] font-medium text-rose-300">
        <span className="h-1.5 w-1.5 rounded-full bg-rose-400" />
        Reconnecting
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-800 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-300">
      <span
        className={`h-1.5 w-1.5 rounded-full ${
          running ? 'animate-pulse bg-emerald-400' : 'bg-sky-400'
        }`}
      />
      {running ? 'Optimizing' : 'Live'}
    </span>
  );
}

export default App;
