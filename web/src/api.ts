import type {
  ConversionSettings,
  DashboardSummary,
  DirectoryListing,
  Library,
  LibrarySettingsOverride,
  StatsSummary,
  SystemCapabilities,
  VideoJob,
} from './types';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) msg = body.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export const api = {
  getCapabilities: () => request<SystemCapabilities>('/api/capabilities'),
  getDashboard: () => request<DashboardSummary>('/api/dashboard'),
  startQueue: () => request<DashboardSummary>('/api/queue/start', { method: 'POST' }),
  pauseQueue: () => request<DashboardSummary>('/api/queue/pause', { method: 'POST' }),
  stopQueue: () => request<DashboardSummary>('/api/queue/stop', { method: 'POST' }),

  listJobs: (status = 'all') =>
    request<VideoJob[]>(`/api/jobs?status=${encodeURIComponent(status)}`),
  cancelJob: (id: number) => request<{ ok: boolean }>(`/api/jobs/${id}/cancel`, { method: 'POST' }),
  skipJob: (id: number) => request<{ ok: boolean }>(`/api/jobs/${id}/skip`, { method: 'POST' }),
  retryJob: (id: number) => request<{ ok: boolean }>(`/api/jobs/${id}/retry`, { method: 'POST' }),
  deleteJob: (id: number) => request<{ ok: boolean }>(`/api/jobs/${id}`, { method: 'DELETE' }),
  retryFailed: () => request<{ count: number }>('/api/jobs/retry-failed', { method: 'POST' }),
  clearFinished: () => request<{ count: number }>('/api/jobs/clear-finished', { method: 'POST' }),
  clearPending: () => request<{ count: number }>('/api/jobs/clear-pending', { method: 'POST' }),

  listLibraries: () => request<Library[]>('/api/libraries'),
  createLibrary: (data: {
    name: string;
    path: string;
    includeSubfolders: boolean;
    extensions: string[];
    watchEnabled?: boolean;
    settingsOverrides?: LibrarySettingsOverride | null;
  }) =>
    request<Library>('/api/libraries', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateLibrary: (
    id: number,
    data: Partial<{
      name: string;
      path: string;
      includeSubfolders: boolean;
      extensions: string[];
      enabled: boolean;
      watchEnabled: boolean;
      settingsOverrides: LibrarySettingsOverride | null;
    }>
  ) =>
    request<Library>(`/api/libraries/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  deleteLibrary: (id: number) =>
    request<{ ok: boolean }>(`/api/libraries/${id}`, { method: 'DELETE' }),
  scanLibrary: (id: number, queueCandidates = true) =>
    request<{ library: Library; result: unknown }>(`/api/libraries/${id}/scan`, {
      method: 'POST',
      body: JSON.stringify({ queueCandidates }),
    }),
  scanAllLibraries: () =>
    request<{ libraries: Library[] }>('/api/libraries/scan-all', { method: 'POST' }),

  browseDirectory: (dirPath?: string) =>
    request<DirectoryListing>(
      `/api/fs/browse${dirPath ? `?path=${encodeURIComponent(dirPath)}` : ''}`
    ),

  getStats: () => request<StatsSummary>('/api/stats'),
  testNotification: (settings: Partial<ConversionSettings>) =>
    request<{ ok: boolean; sentWebhook: boolean; error?: string }>('/api/notifications/test', {
      method: 'POST',
      body: JSON.stringify({ settings }),
    }),

  getSettings: () => request<ConversionSettings>('/api/settings'),
  saveSettings: (settings: Partial<ConversionSettings>) =>
    request<ConversionSettings>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    }),
  previewFfmpegCommand: (settings: Partial<ConversionSettings>, sampleBitDepth: 8 | 10) =>
    request<{ command: string }>('/api/settings/preview-command', {
      method: 'POST',
      body: JSON.stringify({ settings, sampleBitDepth }),
    }),
};
