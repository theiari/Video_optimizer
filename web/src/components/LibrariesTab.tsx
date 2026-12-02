import { useState } from 'react';
import {
  Eye,
  FolderOpen,
  FolderPlus,
  FolderTree,
  Loader2,
  RefreshCw,
  Sliders,
  Trash2,
} from 'lucide-react';
import { api } from '../api';
import type {
  AudioMode,
  BitDepthMode,
  DolbyVisionMode,
  Library,
  LibrarySettingsOverride,
  MaxResolution,
  SystemCapabilities,
  TuneMode,
} from '../types';
import { formatBytes, formatRelativeTime } from '../utils';
import { FolderBrowserModal } from './FolderBrowserModal';

interface LibrariesTabProps {
  libraries: Library[];
  capabilities: SystemCapabilities | null;
  onRefresh: () => void;
}

const COMMON_EXTENSIONS = ['.mkv', '.mp4', '.avi', '.mov', '.ts', '.m4v', '.wmv'];

export function LibrariesTab({
  libraries,
  capabilities,
  onRefresh,
}: LibrariesTabProps) {
  const [name, setName] = useState('');
  const [folderPath, setFolderPath] = useState(capabilities?.defaultMediaRoot ?? '/media');
  const [includeSubfolders, setIncludeSubfolders] = useState(true);
  const [watchEnabled, setWatchEnabled] = useState(false);
  const [extensions, setExtensions] = useState<string[]>(['.mkv', '.mp4', '.avi', '.mov', '.ts', '.m4v']);
  const [showBrowser, setShowBrowser] = useState(false);
  const [saving, setSaving] = useState(false);
  const [scanningId, setScanningId] = useState<number | 'all' | null>(null);
  const [editingOverridesId, setEditingOverridesId] = useState<number | null>(null);
  const [overrideDraft, setOverrideDraft] = useState<LibrarySettingsOverride>({});
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const toggleExtension = (ext: string) => {
    setExtensions((prev) =>
      prev.includes(ext) ? (prev.length > 1 ? prev.filter((e) => e !== ext) : prev) : [...prev, ext]
    );
  };

  const handleAddLibrary = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const created = await api.createLibrary({
        name: name.trim() || folderPath.split(/[\\/]/).filter(Boolean).pop() || 'Media Library',
        path: folderPath.trim(),
        includeSubfolders,
        extensions,
        watchEnabled,
      });
      setName('');
      setNotice(`Added library "${created.name}". Click "Scan & Queue" to discover files.`);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add library');
    } finally {
      setSaving(false);
    }
  };

  const handleScanLibrary = async (lib: Library) => {
    setScanningId(lib.id);
    setError(null);
    setNotice(null);
    try {
      await api.scanLibrary(lib.id, true);
      setNotice(`Finished scanning "${lib.name}".`);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Scan failed');
    } finally {
      setScanningId(null);
    }
  };

  const handleScanAll = async () => {
    setScanningId('all');
    setError(null);
    setNotice(null);
    try {
      await api.scanAllLibraries();
      setNotice('Scanned all enabled libraries.');
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Scan all failed');
    } finally {
      setScanningId(null);
    }
  };

  const handleToggleSubfolders = async (lib: Library) => {
    await api.updateLibrary(lib.id, { includeSubfolders: !lib.includeSubfolders });
    onRefresh();
  };

  const handleToggleEnabled = async (lib: Library) => {
    await api.updateLibrary(lib.id, { enabled: !lib.enabled });
    onRefresh();
  };

  const handleToggleWatch = async (lib: Library) => {
    await api.updateLibrary(lib.id, { watchEnabled: !lib.watchEnabled });
    onRefresh();
  };

  const openOverrides = (lib: Library) => {
    if (editingOverridesId === lib.id) {
      setEditingOverridesId(null);
      return;
    }
    setOverrideDraft(lib.settingsOverrides ?? {});
    setEditingOverridesId(lib.id);
  };

  const saveOverrides = async (libId: number) => {
    await api.updateLibrary(libId, { settingsOverrides: overrideDraft });
    setEditingOverridesId(null);
    setNotice('Saved per-library settings overrides.');
    onRefresh();
  };

  const handleDelete = async (lib: Library) => {
    await api.deleteLibrary(lib.id);
    onRefresh();
  };

  return (
    <div className="space-y-6">
      {/* Add Library Card */}
      <form
        onSubmit={handleAddLibrary}
        className="rounded-2xl border border-slate-800/90 bg-slate-900/70 p-5"
      >
        <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="flex items-center gap-2 text-base font-semibold text-white">
              <FolderPlus className="h-4 w-4 text-indigo-400" />
              Add Media Library
            </h2>
            <p className="text-xs text-slate-400">
              Choose a folder (and optionally all its subfolders) to scan for non-HEVC videos.
            </p>
          </div>
          {libraries.length > 0 && (
            <button
              type="button"
              disabled={scanningId !== null}
              onClick={() => void handleScanAll()}
              className="mt-2 inline-flex items-center gap-1.5 rounded-xl border border-indigo-500/40 bg-indigo-500/15 px-3.5 py-2 text-xs font-semibold text-indigo-200 hover:bg-indigo-500/25 disabled:opacity-50 sm:mt-0"
            >
              {scanningId === 'all' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              Scan All Libraries
            </button>
          )}
        </div>

        {error && (
          <div className="mt-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
            {error}
          </div>
        )}
        {notice && (
          <div className="mt-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300">
            {notice}
          </div>
        )}

        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-12">
          <div className="md:col-span-4">
            <label className="mb-1.5 block text-xs font-medium text-slate-300">
              Library Name
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Movies, TV Shows, Anime"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div className="md:col-span-8">
            <label className="mb-1.5 block text-xs font-medium text-slate-300">
              Folder Path (inside container)
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                required
                value={folderPath}
                onChange={(e) => setFolderPath(e.target.value)}
                placeholder="/media/movies"
                className="flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowBrowser(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700"
              >
                <FolderOpen className="h-4 w-4 text-amber-400" />
                Browse
              </button>
            </div>
          </div>
        </div>

        <div className="mt-4 flex flex-col gap-4 border-t border-slate-800/80 pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-200">
              <input
                type="checkbox"
                checked={includeSubfolders}
                onChange={(e) => setIncludeSubfolders(e.target.checked)}
                className="h-4 w-4 rounded border-slate-600 bg-slate-900 text-indigo-600 focus:ring-indigo-500"
              />
              <FolderTree className="h-3.5 w-3.5 text-slate-400" />
              Include all subfolders
            </label>

            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-200">
              <input
                type="checkbox"
                checked={watchEnabled}
                onChange={(e) => setWatchEnabled(e.target.checked)}
                className="h-4 w-4 rounded border-slate-600 bg-slate-900 text-indigo-600 focus:ring-indigo-500"
              />
              <Eye className="h-3.5 w-3.5 text-slate-400" />
              Auto-watch new files
            </label>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-xs text-slate-400">Formats:</span>
              {COMMON_EXTENSIONS.map((ext) => {
                const active = extensions.includes(ext);
                return (
                  <button
                    key={ext}
                    type="button"
                    onClick={() => toggleExtension(ext)}
                    className={`rounded-md px-2 py-0.5 font-mono text-[11px] transition ${
                      active
                        ? 'bg-indigo-600/25 text-indigo-300 ring-1 ring-indigo-500/50'
                        : 'bg-slate-800 text-slate-400 hover:bg-slate-700'
                    }`}
                  >
                    {ext}
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="submit"
            disabled={saving || !folderPath.trim()}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FolderPlus className="h-3.5 w-3.5" />}
            Add Library
          </button>
        </div>
      </form>

      {/* Libraries List */}
      {libraries.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 px-6 py-14 text-center">
          <FolderOpen className="mx-auto h-10 w-10 text-slate-600" />
          <h3 className="mt-3 text-sm font-semibold text-slate-200">No libraries configured yet</h3>
          <p className="mt-1 text-xs text-slate-400">
            Add your Unraid media folder above (usually mapped to <code className="text-slate-300">/media</code>) to start scanning.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {libraries.map((lib) => {
            const isScanning = scanningId === lib.id || scanningId === 'all';
            return (
              <div
                key={lib.id}
                className={`rounded-2xl border p-5 transition ${
                  lib.enabled
                    ? 'border-slate-800/90 bg-slate-900/70'
                    : 'border-slate-800/50 bg-slate-900/30 opacity-75'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="truncate text-base font-semibold text-white">{lib.name}</h3>
                      <button
                        type="button"
                        onClick={() => void handleToggleEnabled(lib)}
                        className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                          lib.enabled
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        {lib.enabled ? 'Enabled' : 'Disabled'}
                      </button>
                    </div>
                    <p className="mt-1 truncate font-mono text-xs text-slate-400" title={lib.path}>
                      {lib.path}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      disabled={isScanning}
                      onClick={() => void handleScanLibrary(lib)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                    >
                      {isScanning ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5" />
                      )}
                      Scan & Queue
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(lib)}
                      className="rounded-xl border border-slate-800 bg-slate-950/60 p-1.5 text-slate-400 hover:border-rose-500/40 hover:text-rose-400"
                      title="Remove library"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-4 gap-2 rounded-xl bg-slate-950/60 p-3 text-xs">
                  <div>
                    <span className="text-slate-400">Videos</span>
                    <p className="mt-0.5 font-semibold text-white">{lib.fileCount}</p>
                  </div>
                  <div>
                    <span className="text-slate-400">Already HEVC</span>
                    <p className="mt-0.5 font-semibold text-emerald-400">{lib.hevcCount}</p>
                  </div>
                  <div>
                    <span className="text-slate-400">Queued</span>
                    <p className="mt-0.5 font-semibold text-indigo-300">{lib.pendingCount}</p>
                  </div>
                  <div>
                    <span className="text-slate-400">Total Size</span>
                    <p className="mt-0.5 font-semibold text-white">
                      {formatBytes(lib.totalSizeBytes)}
                    </p>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleToggleSubfolders(lib)}
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] ${
                        lib.includeSubfolders
                          ? 'bg-slate-800 text-slate-200'
                          : 'bg-slate-900 text-slate-500'
                      }`}
                    >
                      <FolderTree className="h-3 w-3" />
                      {lib.includeSubfolders ? 'Subfolders: On' : 'Subfolders: Off'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleToggleWatch(lib)}
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] ${
                        lib.watchEnabled
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : 'bg-slate-900 text-slate-500 hover:text-slate-300'
                      }`}
                    >
                      <Eye className="h-3 w-3" />
                      {lib.watchEnabled ? 'Watch: On' : 'Watch: Off'}
                    </button>
                    <button
                      type="button"
                      onClick={() => openOverrides(lib)}
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] ${
                        lib.settingsOverrides
                          ? 'bg-indigo-500/20 text-indigo-300'
                          : 'bg-slate-900 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <Sliders className="h-3 w-3" />
                      {lib.settingsOverrides ? 'Overrides Active' : 'Overrides'}
                    </button>
                    <span className="font-mono text-[11px] text-slate-500">
                      {lib.extensions.join(', ')}
                    </span>
                  </div>
                  <span>Last scan: {formatRelativeTime(lib.lastScannedAt)}</span>
                </div>

                {editingOverridesId === lib.id && (
                  <div className="mt-4 space-y-3 rounded-xl border border-indigo-500/30 bg-slate-950/80 p-4">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-white">
                        Per-Library Encoding Overrides (blank = use Global)
                      </span>
                      <button
                        type="button"
                        onClick={() => setOverrideDraft({})}
                        className="text-[11px] text-slate-400 hover:text-slate-200"
                      >
                        Reset to Global
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                      <div>
                        <label className="mb-1 block text-[11px] text-slate-400">CRF / CQ</label>
                        <input
                          type="number"
                          min={0}
                          max={51}
                          placeholder="Global"
                          value={overrideDraft.crf ?? ''}
                          onChange={(e) =>
                            setOverrideDraft((p) => ({
                              ...p,
                              crf: e.target.value === '' ? undefined : Number(e.target.value),
                            }))
                          }
                          className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-white"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-slate-400">Preset</label>
                        <select
                          value={overrideDraft.preset ?? ''}
                          onChange={(e) =>
                            setOverrideDraft((p) => ({
                              ...p,
                              preset: e.target.value || undefined,
                            }))
                          }
                          className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                        >
                          <option value="">Global</option>
                          <option value="faster">faster</option>
                          <option value="fast">fast</option>
                          <option value="medium">medium</option>
                          <option value="slow">slow</option>
                          <option value="slower">slower</option>
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-slate-400">x265 Tune</label>
                        <select
                          value={overrideDraft.tune ?? ''}
                          onChange={(e) =>
                            setOverrideDraft((p) => ({
                              ...p,
                              tune: (e.target.value as TuneMode) || undefined,
                            }))
                          }
                          className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                        >
                          <option value="">Global</option>
                          <option value="none">None</option>
                          <option value="grain">Film Grain</option>
                          <option value="animation">Animation / Anime</option>
                          <option value="fastdecode">Fast Decode</option>
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-slate-400">Bit-Depth</label>
                        <select
                          value={overrideDraft.bitDepthMode ?? ''}
                          onChange={(e) =>
                            setOverrideDraft((p) => ({
                              ...p,
                              bitDepthMode: (e.target.value as BitDepthMode) || undefined,
                            }))
                          }
                          className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                        >
                          <option value="">Global</option>
                          <option value="auto">Auto</option>
                          <option value="8bit">8-bit</option>
                          <option value="10bit">10-bit</option>
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-slate-400">Audio</label>
                        <select
                          value={overrideDraft.audioMode ?? ''}
                          onChange={(e) =>
                            setOverrideDraft((p) => ({
                              ...p,
                              audioMode: (e.target.value as AudioMode) || undefined,
                            }))
                          }
                          className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                        >
                          <option value="">Global</option>
                          <option value="copy">Copy</option>
                          <option value="smart_aac">Smart AAC</option>
                          <option value="aac">AAC</option>
                          <option value="opus">Opus</option>
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-slate-400">Max Res</label>
                        <select
                          value={overrideDraft.maxResolution ?? ''}
                          onChange={(e) =>
                            setOverrideDraft((p) => ({
                              ...p,
                              maxResolution: (e.target.value as MaxResolution) || undefined,
                            }))
                          }
                          className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                        >
                          <option value="">Global</option>
                          <option value="original">Original</option>
                          <option value="2160p">2160p</option>
                          <option value="1080p">1080p</option>
                          <option value="720p">720p</option>
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-slate-400">
                          Dolby Vision
                        </label>
                        <select
                          value={overrideDraft.dolbyVisionMode ?? ''}
                          onChange={(e) =>
                            setOverrideDraft((p) => ({
                              ...p,
                              dolbyVisionMode: (e.target.value as DolbyVisionMode) || undefined,
                            }))
                          }
                          className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                        >
                          <option value="">Global</option>
                          <option value="preserve">Preserve</option>
                          <option value="strip_to_hdr10">Strip to HDR10</option>
                          <option value="skip">Skip DV</option>
                        </select>
                      </div>
                    </div>
                    <div className="flex justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setEditingOverridesId(null)}
                        className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => void saveOverrides(lib.id)}
                        className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
                      >
                        Save Overrides
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {showBrowser && (
        <FolderBrowserModal
          initialPath={folderPath}
          onSelect={(selected) => {
            setFolderPath(selected);
            setShowBrowser(false);
          }}
          onClose={() => setShowBrowser(false)}
        />
      )}
    </div>
  );
}
