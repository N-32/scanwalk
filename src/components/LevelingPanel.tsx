import {
  Crosshair,
  RotateCcw,
  RotateCw,
  Wand2,
  X,
} from 'lucide-react';
import type { OrientationPreset, OrientationTransform } from '../types/capture.ts';

interface LevelingPanelProps {
  open: boolean;
  orientation: OrientationTransform;
  floorPickCount: number; // -1 when inactive, 0..2 when active
  onClose: () => void;
  onAutoLevel: () => void;
  onStartFloorPick: () => void;
  onCancelFloorPick: () => void;
  onPreset: (preset: OrientationPreset) => void;
  onRotateStep: (axis: 'x' | 'y' | 'z', angleDeg: number) => void;
  onFineChange: (pitchDeg: number, rollDeg: number, yawDeg: number, floorY: number) => void;
  onReset: () => void;
}

export function LevelingPanel({
  open,
  orientation,
  floorPickCount,
  onClose,
  onAutoLevel,
  onStartFloorPick,
  onCancelFloorPick,
  onPreset,
  onRotateStep,
  onFineChange,
  onReset,
}: LevelingPanelProps) {
  if (!open) return null;

  const isPicking = floorPickCount >= 0;

  return (
    <>
      {/* Subtle spirit-level horizon reticle centered on the viewport */}
      <div className="sw-horizon-reticle" aria-hidden="true">
        <div className="sw-horizon-line" />
        <div className="sw-horizon-center" />
      </div>

      <aside className="sw-drawer sw-drawer-right" aria-label="Orientation and Leveling">
        <div className="sw-drawer-header">
          <div>
            <h2>Orientation & Level</h2>
            <p className="sw-subtle">Fix upside-down or tilted phone captures</p>
          </div>
          <button
            type="button"
            className="sw-btn sw-btn-icon"
            onClick={onClose}
            aria-label="Close leveling panel"
          >
            <X size={16} />
          </button>
        </div>

        <div className="sw-panel-section">
          <div className="sw-section-label">Automatic Horizon Alignment</div>
          <div className="sw-stack">
            <button type="button" className="sw-btn sw-btn-primary sw-btn-full" onClick={onAutoLevel}>
              <Wand2 size={15} />
              <span>Auto-Level Horizon & Floor</span>
            </button>

            {isPicking ? (
              <div className="sw-pick-callout">
                <div>
                  <strong>Click 3 points on the floor</strong>
                  <div className="sw-subtle">Picked {floorPickCount} / 3 points</div>
                </div>
                <button type="button" className="sw-btn" onClick={onCancelFloorPick}>
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="sw-btn sw-btn-full"
                onClick={onStartFloorPick}
              >
                <Crosshair size={15} />
                <span>Pick 3 Floor Points</span>
              </button>
            )}
          </div>
        </div>

        <div className="sw-panel-section">
          <div className="sw-section-label">Up-Axis Presets</div>
          <div className="sw-preset-grid">
            {(
              [
                ['y-up', 'Y-Up (glTF)'],
                ['y-down', 'Flip 180° (3DGS)'],
                ['z-up', 'Z-Up (LAS/CAD)'],
                ['z-down', '-Z-Up'],
              ] as Array<[OrientationPreset, string]>
            ).map(([preset, label]) => (
              <button
                key={preset}
                type="button"
                className={`sw-chip ${orientation.preset === preset ? 'is-active' : ''}`}
                onClick={() => onPreset(preset)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="sw-step-row">
            <button type="button" className="sw-chip" onClick={() => onRotateStep('x', 90)}>
              <RotateCw size={12} /> X 90°
            </button>
            <button type="button" className="sw-chip" onClick={() => onRotateStep('y', 90)}>
              <RotateCw size={12} /> Y 90°
            </button>
            <button type="button" className="sw-chip" onClick={() => onRotateStep('z', 90)}>
              <RotateCw size={12} /> Z 90°
            </button>
          </div>
        </div>

        <div className="sw-panel-section">
          <div className="sw-section-label">Fine Manual Leveling</div>

          <label className="sw-field">
            <div className="sw-field-head">
              <span>Pitch (Forward Tilt)</span>
              <span className="sw-mono">{orientation.pitchDeg.toFixed(1)}°</span>
            </div>
            <input
              type="range"
              min={-45}
              max={45}
              step={0.2}
              value={orientation.pitchDeg}
              onChange={(e) =>
                onFineChange(
                  Number(e.target.value),
                  orientation.rollDeg,
                  orientation.yawDeg,
                  orientation.floorY
                )
              }
            />
          </label>

          <label className="sw-field">
            <div className="sw-field-head">
              <span>Roll (Side Horizon)</span>
              <span className="sw-mono">{orientation.rollDeg.toFixed(1)}°</span>
            </div>
            <input
              type="range"
              min={-45}
              max={45}
              step={0.2}
              value={orientation.rollDeg}
              onChange={(e) =>
                onFineChange(
                  orientation.pitchDeg,
                  Number(e.target.value),
                  orientation.yawDeg,
                  orientation.floorY
                )
              }
            />
          </label>

          <label className="sw-field">
            <div className="sw-field-head">
              <span>Yaw (Compass North)</span>
              <span className="sw-mono">{orientation.yawDeg.toFixed(0)}°</span>
            </div>
            <input
              type="range"
              min={-180}
              max={180}
              step={1}
              value={orientation.yawDeg}
              onChange={(e) =>
                onFineChange(
                  orientation.pitchDeg,
                  orientation.rollDeg,
                  Number(e.target.value),
                  orientation.floorY
                )
              }
            />
          </label>

          <label className="sw-field">
            <div className="sw-field-head">
              <span>Floor Height Offset</span>
              <span className="sw-mono">{orientation.floorY.toFixed(2)} m</span>
            </div>
            <input
              type="range"
              min={-12}
              max={12}
              step={0.05}
              value={Math.max(-12, Math.min(12, orientation.floorY))}
              onChange={(e) =>
                onFineChange(
                  orientation.pitchDeg,
                  orientation.rollDeg,
                  orientation.yawDeg,
                  Number(e.target.value)
                )
              }
            />
          </label>
        </div>

        <div className="sw-panel-footer">
          <button type="button" className="sw-btn sw-btn-full" onClick={onReset}>
            <RotateCcw size={14} />
            <span>Reset Orientation</span>
          </button>
        </div>
      </aside>
    </>
  );
}
