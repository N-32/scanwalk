import { useMemo, useState } from 'react';
import {
  Box,
  FolderOpen,
  FolderSync,
  Package,
  Search,
  Sparkles,
  Upload,
  Waypoints,
  X,
} from 'lucide-react';
import type { CaptureItem, CaptureKind } from '../types/capture.ts';
import { formatBadgeLabel, formatFileSize } from '../loaders/formatDetector.ts';

interface LibraryDrawerProps {
  open: boolean;
  items: CaptureItem[];
  activeId: string | null;
  recentFolderName: string | null;
  folderName: string | null;
  onClose: () => void;
  onSelectCapture: (item: CaptureItem) => void;
  onOpenFolder: () => void;
  onReconnectFolder: () => void;
  onOpenFiles: () => void;
}

type KindFilter = 'all' | CaptureKind;
type SortMode = 'recent' | 'name' | 'size';

function KindIcon({ kind }: { kind: CaptureKind }) {
  switch (kind) {
    case 'splat':
      return <Sparkles size={18} />;
    case 'mesh':
      return <Box size={18} />;
    case 'pointcloud':
      return <Waypoints size={18} />;
    case 'bundle':
      return <Package size={18} />;
  }
}

export function LibraryDrawer({
  open,
  items,
  activeId,
  recentFolderName,
  folderName,
  onClose,
  onSelectCapture,
  onOpenFolder,
  onReconnectFolder,
  onOpenFiles,
}: LibraryDrawerProps) {
  const [query, setQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [sortMode, setSortMode] = useState<SortMode>('recent');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = items.filter((item) => {
      if (kindFilter !== 'all' && item.kind !== kindFilter) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.relativePath.toLowerCase().includes(q) ||
        item.format.toLowerCase().includes(q) ||
        (item.appHint?.toLowerCase().includes(q) ?? false)
      );
    });

    const sorted = [...list];
    if (sortMode === 'name') {
      sorted.sort((a, b) => a.name.localeCompare(b.name));
    } else if (sortMode === 'size') {
      sorted.sort((a, b) => b.sizeBytes - a.sizeBytes);
    } else {
      sorted.sort((a, b) => {
        // Keep local user captures above built-in demos
        const aDemo = a.demoId ? 1 : 0;
        const bDemo = b.demoId ? 1 : 0;
        if (aDemo !== bDemo) return aDemo - bDemo;
        return b.lastModified - a.lastModified;
      });
    }
    return sorted;
  }, [items, query, kindFilter, sortMode]);

  if (!open) return null;

  return (
    <aside className="sw-drawer sw-drawer-left" aria-label="Capture Library">
      <div className="sw-drawer-header">
        <div>
          <h2>Capture Library</h2>
          <p className="sw-subtle">
            {folderName ? `Folder: ${folderName}` : `${items.length} captures ready`}
          </p>
        </div>
        <button
          type="button"
          className="sw-btn sw-btn-icon"
          onClick={onClose}
          aria-label="Close library"
        >
          <X size={16} />
        </button>
      </div>

      <div className="sw-drawer-actions">
        <button type="button" className="sw-btn sw-btn-primary" onClick={onOpenFolder}>
          <FolderOpen size={15} />
          <span>Open Scan Folder</span>
        </button>
        <button type="button" className="sw-btn" onClick={onOpenFiles}>
          <Upload size={15} />
          <span>Files / ZIP</span>
        </button>
      </div>

      {recentFolderName && !folderName && (
        <button type="button" className="sw-reconnect-banner" onClick={onReconnectFolder}>
          <FolderSync size={15} />
          <span>Reconnect “{recentFolderName}”</span>
        </button>
      )}

      <div className="sw-library-controls">
        <div className="sw-search-wrap">
          <Search size={14} />
          <input
            type="search"
            placeholder="Search scans, apps, formats..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <select
          className="sw-select"
          aria-label="Sort captures"
          value={sortMode}
          onChange={(e) => setSortMode(e.target.value as SortMode)}
        >
          <option value="recent">Recent</option>
          <option value="name">Name</option>
          <option value="size">Size</option>
        </select>
      </div>

      <div className="sw-chip-row sw-filter-chips">
        {(
          [
            ['all', 'All'],
            ['splat', 'Splats'],
            ['mesh', 'Meshes'],
            ['pointcloud', 'Point Clouds'],
            ['bundle', 'ZIPs'],
          ] as Array<[KindFilter, string]>
        ).map(([val, label]) => (
          <button
            key={val}
            type="button"
            className={`sw-chip ${kindFilter === val ? 'is-active' : ''}`}
            onClick={() => setKindFilter(val)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="sw-library-list">
        {filtered.length === 0 ? (
          <div className="sw-empty-list">No captures match your filter.</div>
        ) : (
          filtered.map((item) => {
            const isSelected = item.id === activeId;
            return (
              <button
                key={item.id}
                type="button"
                className={`sw-capture-card ${isSelected ? 'is-selected' : ''}`}
                onClick={() => {
                  onSelectCapture(item);
                  onClose();
                }}
              >
                <div className={`sw-card-thumb sw-thumb-${item.kind}`}>
                  {item.thumbnailDataUrl ? (
                    <img src={item.thumbnailDataUrl} alt={item.name} />
                  ) : (
                    <div className="sw-thumb-placeholder">
                      <KindIcon kind={item.kind} />
                    </div>
                  )}
                  <span className={`sw-badge sw-badge-${item.kind} sw-card-badge`}>
                    {formatBadgeLabel(item.format)}
                  </span>
                </div>
                <div className="sw-card-body">
                  <div className="sw-card-title">{item.name}</div>
                  <div className="sw-card-meta">
                    <span>{formatFileSize(item.sizeBytes)}</span>
                    {item.companionCount > 0 && <span>+{item.companionCount} linked</span>}
                    {item.appHint && <span>{item.appHint}</span>}
                  </div>
                </div>
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
}
