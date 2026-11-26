import { useEffect, useState } from 'react';
import { ArrowUp, Check, Folder, Loader2, X } from 'lucide-react';
import { api } from '../api';
import type { DirectoryListing } from '../types';

interface FolderBrowserModalProps {
  initialPath?: string;
  onSelect: (selectedPath: string) => void;
  onClose: () => void;
}

export function FolderBrowserModal({
  initialPath,
  onSelect,
  onClose,
}: FolderBrowserModalProps) {
  const [listing, setListing] = useState<DirectoryListing | null>(null);
  const [manualPath, setManualPath] = useState(initialPath ?? '');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadPath = async (target?: string) => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.browseDirectory(target);
      setListing(data);
      setManualPath(data.currentPath);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to open directory');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadPath(initialPath || undefined);
  }, [initialPath]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-800 bg-slate-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div>
            <h3 className="text-base font-semibold text-white">Select Folder</h3>
            <p className="text-xs text-slate-400">
              Browse mapped container directories (e.g. /media on Unraid)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex items-center gap-2 border-b border-slate-800 bg-slate-950/60 px-5 py-3">
          <button
            type="button"
            disabled={!listing?.parentPath || loading}
            onClick={() => listing?.parentPath && void loadPath(listing.parentPath)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40"
            title="Go to parent directory"
          >
            <ArrowUp className="h-3.5 w-3.5" />
            Up
          </button>
          <input
            type="text"
            value={manualPath}
            onChange={(e) => setManualPath(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void loadPath(manualPath);
              }
            }}
            className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
            placeholder="/media/movies"
          />
          <button
            type="button"
            onClick={() => void loadPath(manualPath)}
            className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
          >
            Go
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3">
          {loading ? (
            <div className="flex items-center justify-center py-12 text-slate-400">
              <Loader2 className="mr-2 h-5 w-5 animate-spin" />
              Loading folders...
            </div>
          ) : error ? (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-300">
              {error}
            </div>
          ) : listing && listing.entries.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-400">
              No subfolders inside this directory. You can still select this folder.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
              {listing?.entries.map((entry) => (
                <button
                  key={entry.path}
                  type="button"
                  onClick={() => void loadPath(entry.path)}
                  className="flex items-center gap-2.5 rounded-xl border border-transparent px-3 py-2 text-left text-sm text-slate-200 transition hover:border-slate-700 hover:bg-slate-800/80"
                >
                  <Folder className="h-4 w-4 shrink-0 text-amber-400" />
                  <span className="truncate">{entry.name}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-slate-800 bg-slate-950/60 px-5 py-3.5">
          <span className="truncate font-mono text-xs text-slate-400">
            Selected: {listing?.currentPath ?? manualPath}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => onSelect(listing?.currentPath ?? manualPath)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
            >
              <Check className="h-3.5 w-3.5" />
              Use This Folder
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
