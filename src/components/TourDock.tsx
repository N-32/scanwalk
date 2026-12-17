import { useState } from 'react';
import {
  Camera,
  ChevronDown,
  ChevronUp,
  Download,
  Pause,
  Play,
  Plus,
  Repeat,
  SkipBack,
  SkipForward,
  Trash2,
  Upload,
} from 'lucide-react';
import type { CameraViewpoint } from '../types/capture.ts';

interface TourDockProps {
  viewpoints: CameraViewpoint[];
  importedCameraCount: number;
  isPlaying: boolean;
  activeIndex: number;
  loop: boolean;
  onAddViewpoint: () => void;
  onSelectViewpoint: (vp: CameraViewpoint, index: number) => void;
  onDeleteViewpoint: (id: string) => void;
  onRenameViewpoint: (id: string, name: string) => void;
  onTogglePlay: () => void;
  onStep: (delta: number) => void;
  onToggleLoop: () => void;
  onImportBundleCameras: () => void;
  onExportTour: () => void;
  onImportTour: () => void;
}

export function TourDock({
  viewpoints,
  importedCameraCount,
  isPlaying,
  activeIndex,
  loop,
  onAddViewpoint,
  onSelectViewpoint,
  onDeleteViewpoint,
  onRenameViewpoint,
  onTogglePlay,
  onStep,
  onToggleLoop,
  onImportBundleCameras,
  onExportTour,
  onImportTour,
}: TourDockProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');

  const commitRename = () => {
    if (editingId && draftName.trim()) {
      onRenameViewpoint(editingId, draftName.trim());
    }
    setEditingId(null);
  };

  return (
    <section
      className={`sw-tour-dock ${collapsed ? 'is-collapsed' : ''}`}
      aria-label="Viewpoints and Guided Tour"
    >
      <div className="sw-tour-header">
        <div className="sw-tour-controls">
          <button
            type="button"
            className="sw-btn sw-btn-primary sw-btn-sm"
            onClick={onAddViewpoint}
            title="Save Current Camera Viewpoint (B)"
          >
            <Plus size={14} />
            <span>Save View</span>
          </button>

          <div className="sw-transport">
            <button
              type="button"
              className="sw-btn sw-btn-icon sw-btn-sm"
              onClick={() => onStep(-1)}
              disabled={viewpoints.length === 0}
              title="Previous Viewpoint"
              aria-label="Previous Viewpoint"
            >
              <SkipBack size={14} />
            </button>
            <button
              type="button"
              className={`sw-btn sw-btn-sm ${isPlaying ? 'is-accent' : ''}`}
              onClick={onTogglePlay}
              disabled={viewpoints.length < 2}
              title="Play / Pause Guided Tour (Space)"
            >
              {isPlaying ? <Pause size={14} /> : <Play size={14} />}
              <span>{isPlaying ? 'Pause' : 'Play Tour'}</span>
            </button>
            <button
              type="button"
              className="sw-btn sw-btn-icon sw-btn-sm"
              onClick={() => onStep(1)}
              disabled={viewpoints.length === 0}
              title="Next Viewpoint"
              aria-label="Next Viewpoint"
            >
              <SkipForward size={14} />
            </button>
            <button
              type="button"
              className={`sw-btn sw-btn-icon sw-btn-sm ${loop ? 'is-active' : ''}`}
              onClick={onToggleLoop}
              title="Loop Guided Tour"
              aria-label="Loop Guided Tour"
            >
              <Repeat size={13} />
            </button>
          </div>

          {importedCameraCount > 0 && (
            <button
              type="button"
              className="sw-btn sw-btn-sm"
              onClick={onImportBundleCameras}
              title="Import camera poses detected in this capture bundle"
            >
              <Camera size={13} />
              <span>Import {importedCameraCount} Cams</span>
            </button>
          )}
        </div>

        <div className="sw-tour-meta">
          <button
            type="button"
            className="sw-btn sw-btn-icon sw-btn-sm"
            onClick={onImportTour}
            title="Import Tour JSON (.scanwalk.json)"
            aria-label="Import Tour JSON"
          >
            <Upload size={13} />
          </button>
          <button
            type="button"
            className="sw-btn sw-btn-icon sw-btn-sm"
            onClick={onExportTour}
            disabled={viewpoints.length === 0}
            title="Export Tour & Orientation JSON"
            aria-label="Export Tour JSON"
          >
            <Download size={13} />
          </button>
          <button
            type="button"
            className="sw-btn sw-btn-icon sw-btn-sm"
            onClick={() => setCollapsed((c) => !c)}
            title={collapsed ? 'Expand Viewpoints' : 'Collapse Viewpoints'}
            aria-label={collapsed ? 'Expand Viewpoints' : 'Collapse Viewpoints'}
          >
            {collapsed ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="sw-filmstrip">
          {viewpoints.length === 0 ? (
            <div className="sw-filmstrip-empty">
              Press <kbd>B</kbd> or click <strong>Save View</strong> to bookmark viewpoints for a guided tour.
            </div>
          ) : (
            viewpoints.map((vp, idx) => (
              <div
                key={vp.id}
                className={`sw-vp-card ${idx === activeIndex ? 'is-active' : ''}`}
              >
                <button
                  type="button"
                  className="sw-vp-thumb"
                  onClick={() => onSelectViewpoint(vp, idx)}
                >
                  {vp.thumbnailDataUrl ? (
                    <img src={vp.thumbnailDataUrl} alt={vp.name} />
                  ) : (
                    <div className="sw-vp-placeholder">
                      <Camera size={16} />
                    </div>
                  )}
                  <span className="sw-vp-num">{idx + 1}</span>
                </button>
                <div className="sw-vp-footer">
                  {editingId === vp.id ? (
                    <input
                      className="sw-vp-input"
                      value={draftName}
                      autoFocus
                      onChange={(e) => setDraftName(e.target.value)}
                      onBlur={commitRename}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitRename();
                        if (e.key === 'Escape') setEditingId(null);
                      }}
                    />
                  ) : (
                    <button
                      type="button"
                      className="sw-vp-label"
                      onDoubleClick={() => {
                        setEditingId(vp.id);
                        setDraftName(vp.name);
                      }}
                      onClick={() => onSelectViewpoint(vp, idx)}
                      title="Click to jump · Double-click to rename"
                    >
                      {vp.name}
                    </button>
                  )}
                  <button
                    type="button"
                    className="sw-vp-del"
                    onClick={() => onDeleteViewpoint(vp.id)}
                    aria-label={`Delete ${vp.name}`}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </section>
  );
}
