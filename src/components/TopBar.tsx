import { useEffect, useRef, useState } from 'react';
import {
  Compass,
  Crosshair,
  FolderOpen,
  Footprints,
  HelpCircle,
  Keyboard,
  Layers,
  Orbit,
  Plane,
  SlidersHorizontal,
  Upload,
} from 'lucide-react';
import type {
  BackdropTheme,
  CaptureItem,
  NavMode,
  ViewerSettings,
} from '../types/capture.ts';
import { formatBadgeLabel } from '../loaders/formatDetector.ts';

interface TopBarProps {
  activeCapture: CaptureItem | null;
  libraryCount: number;
  navMode: NavMode;
  levelingOpen: boolean;
  libraryOpen: boolean;
  settings: ViewerSettings;
  onToggleLibrary: () => void;
  onOpenFiles: () => void;
  onOpenFolder: () => void;
  onChangeNavMode: (mode: NavMode) => void;
  onToggleLeveling: () => void;
  onRecenter: () => void;
  onUpdateSettings: (patch: Partial<ViewerSettings>) => void;
  onTogglePointerLock: () => void;
  onOpenShortcuts: () => void;
}

function formatCompactCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

export function TopBar({
  activeCapture,
  libraryCount,
  navMode,
  levelingOpen,
  libraryOpen,
  settings,
  onToggleLibrary,
  onOpenFiles,
  onOpenFolder,
  onChangeNavMode,
  onToggleLeveling,
  onRecenter,
  onUpdateSettings,
  onTogglePointerLock,
  onOpenShortcuts,
}: TopBarProps) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!settingsOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setSettingsOpen(false);
      }
    };
    window.addEventListener('pointerdown', handleClickOutside);
    return () => window.removeEventListener('pointerdown', handleClickOutside);
  }, [settingsOpen]);

  return (
    <header className="sw-topbar">
      <div className="sw-topbar-group">
        <button
          type="button"
          className={`sw-btn sw-btn-brand ${libraryOpen ? 'is-active' : ''}`}
          onClick={onToggleLibrary}
          title="Open Capture Library (Tab)"
        >
          <Layers size={16} />
          <span className="sw-brand-name">ScanWalk</span>
          <span className="sw-pill-count">{libraryCount}</span>
        </button>

        {activeCapture && (
          <div className="sw-capture-pill" title={activeCapture.relativePath}>
            <span className="sw-capture-title">{activeCapture.name}</span>
            <span className={`sw-badge sw-badge-${activeCapture.kind}`}>
              {formatBadgeLabel(activeCapture.format)}
            </span>
            {activeCapture.stats && (
              <span className="sw-capture-stat">
                {formatCompactCount(activeCapture.stats.elementCount)}{' '}
                {activeCapture.stats.elementLabel}
              </span>
            )}
          </div>
        )}
      </div>

      {activeCapture && (
        <div className="sw-segmented" role="tablist" aria-label="Navigation Mode">
          <button
            type="button"
            role="tab"
            aria-selected={navMode === 'walk'}
            className={`sw-seg-btn ${navMode === 'walk' ? 'is-active' : ''}`}
            onClick={() => onChangeNavMode('walk')}
            title="Walk Mode (1) — WASD, click floor to teleport, floor-height lock"
          >
            <Footprints size={15} />
            <span>Walk</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={navMode === 'fly'}
            className={`sw-seg-btn ${navMode === 'fly' ? 'is-active' : ''}`}
            onClick={() => onChangeNavMode('fly')}
            title="Fly Mode (2) — 6-DOF free camera"
          >
            <Plane size={15} />
            <span>Fly</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={navMode === 'orbit'}
            className={`sw-seg-btn ${navMode === 'orbit' ? 'is-active' : ''}`}
            onClick={() => onChangeNavMode('orbit')}
            title="Orbit Mode (3) — Rotate, pan, zoom around object"
          >
            <Orbit size={15} />
            <span>Orbit</span>
          </button>
        </div>
      )}

      <div className="sw-topbar-group">
        <button
          type="button"
          className="sw-btn"
          onClick={onOpenFiles}
          title="Open 3D Capture Files or ZIP Bundle"
        >
          <Upload size={15} />
          <span className="sw-hide-sm">Open</span>
        </button>

        <button
          type="button"
          className="sw-btn"
          onClick={onOpenFolder}
          title="Browse Local Folder of 3D Captures"
        >
          <FolderOpen size={15} />
          <span className="sw-hide-md">Folder</span>
        </button>

        {activeCapture && (
          <>
            <button
              type="button"
              className={`sw-btn ${levelingOpen ? 'is-accent' : ''}`}
              onClick={onToggleLeveling}
              title="Orientation & Horizon Leveling (O)"
            >
              <Compass size={15} />
              <span className="sw-hide-sm">Level</span>
            </button>

            <button
              type="button"
              className="sw-btn sw-btn-icon"
              onClick={onRecenter}
              title="Recenter Camera (R)"
              aria-label="Recenter Camera"
            >
              <Crosshair size={16} />
            </button>
          </>
        )}

        <div className="sw-popover-anchor" ref={popoverRef}>
          <button
            type="button"
            className={`sw-btn sw-btn-icon ${settingsOpen ? 'is-active' : ''}`}
            onClick={() => setSettingsOpen((prev) => !prev)}
            title="Navigation & Display Settings"
            aria-label="Navigation & Display Settings"
          >
            <SlidersHorizontal size={16} />
          </button>

          {settingsOpen && (
            <div className="sw-popover">
              <div className="sw-popover-title">Navigation & Display</div>

              <label className="sw-field">
                <div className="sw-field-head">
                  <span>Move Speed</span>
                  <span className="sw-mono">{settings.moveSpeed.toFixed(1)} m/s</span>
                </div>
                <input
                  type="range"
                  min={0.5}
                  max={18}
                  step={0.5}
                  value={settings.moveSpeed}
                  onChange={(e) => onUpdateSettings({ moveSpeed: Number(e.target.value) })}
                />
              </label>

              <label className="sw-field">
                <div className="sw-field-head">
                  <span>Eye Height (Walk)</span>
                  <span className="sw-mono">{settings.eyeHeight.toFixed(2)} m</span>
                </div>
                <input
                  type="range"
                  min={0.5}
                  max={3.0}
                  step={0.05}
                  value={settings.eyeHeight}
                  onChange={(e) => onUpdateSettings({ eyeHeight: Number(e.target.value) })}
                />
              </label>

              <label className="sw-field">
                <div className="sw-field-head">
                  <span>Point Cloud Size</span>
                  <span className="sw-mono">{settings.pointSize.toFixed(1)}</span>
                </div>
                <input
                  type="range"
                  min={0.8}
                  max={8.0}
                  step={0.2}
                  value={settings.pointSize}
                  onChange={(e) => onUpdateSettings({ pointSize: Number(e.target.value) })}
                />
              </label>

              <div className="sw-field">
                <div className="sw-field-head">
                  <span>Studio Backdrop</span>
                </div>
                <div className="sw-chip-row">
                  {(['obsidian', 'slate', 'daylight'] as BackdropTheme[]).map((theme) => (
                    <button
                      key={theme}
                      type="button"
                      className={`sw-chip ${settings.backdrop === theme ? 'is-active' : ''}`}
                      onClick={() => onUpdateSettings({ backdrop: theme })}
                    >
                      {theme[0].toUpperCase() + theme.slice(1)}
                    </button>
                  ))}
                </div>
              </div>

              <label className="sw-toggle-row">
                <span>Floor-Height Lock (Walk)</span>
                <input
                  type="checkbox"
                  checked={settings.floorLock}
                  onChange={(e) => onUpdateSettings({ floorLock: e.target.checked })}
                />
              </label>

              <label className="sw-toggle-row">
                <span>Show Reference Grid (G)</span>
                <input
                  type="checkbox"
                  checked={settings.showFloorGrid}
                  onChange={(e) => onUpdateSettings({ showFloorGrid: e.target.checked })}
                />
              </label>

              <label className="sw-toggle-row">
                <span>On-Screen Touch Joysticks</span>
                <input
                  type="checkbox"
                  checked={settings.showTouchControls}
                  onChange={(e) => onUpdateSettings({ showTouchControls: e.target.checked })}
                />
              </label>

              {activeCapture && navMode !== 'orbit' && (
                <button
                  type="button"
                  className="sw-btn sw-btn-full"
                  onClick={() => {
                    setSettingsOpen(false);
                    onTogglePointerLock();
                  }}
                >
                  <Keyboard size={14} />
                  <span>Enter FPS Pointer Lock (L)</span>
                </button>
              )}
            </div>
          )}
        </div>

        <button
          type="button"
          className="sw-btn sw-btn-icon"
          onClick={onOpenShortcuts}
          title="Keyboard & Touch Shortcuts (?)"
          aria-label="Keyboard & Touch Shortcuts"
        >
          <HelpCircle size={16} />
        </button>
      </div>
    </header>
  );
}
