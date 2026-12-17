import { X } from 'lucide-react';

interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUTS: Array<[string, string]> = [
  ['W A S D / Arrows', 'Move / Strafe (Walk & Fly)'],
  ['Shift', 'Hold to sprint (2.4× speed)'],
  ['Q / E or C / Space', 'Adjust eye height (Walk) or Descend / Ascend (Fly)'],
  ['Left Drag', 'Look around (Walk/Fly) or Rotate (Orbit)'],
  ['Click Floor', 'Smooth teleport to spot (Walk mode)'],
  ['Right Drag', 'Strafe / Pan camera'],
  ['Scroll / Alt + Scroll', 'Step forward-back (or Zoom) / Adjust move speed'],
  ['1 / 2 / 3', 'Switch Walk / Fly / Orbit mode'],
  ['O', 'Toggle Orientation & Leveling panel'],
  ['B', 'Save current camera viewpoint'],
  ['Space', 'Play / Pause guided tour'],
  ['M', 'Toggle Top-Down Minimap'],
  ['G', 'Toggle Reference Floor Grid'],
  ['L', 'Toggle FPS Pointer Lock'],
  ['R', 'Recenter camera to capture bounds'],
  ['Tab', 'Toggle Capture Library drawer'],
];

export function ShortcutsModal({ open, onClose }: ShortcutsModalProps) {
  if (!open) return null;

  return (
    <div className="sw-modal-backdrop" onClick={onClose}>
      <div
        className="sw-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Keyboard and Touch Controls"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sw-drawer-header">
          <div>
            <h2>Navigation Controls</h2>
            <p className="sw-subtle">Keyboard, mouse, and touch gestures</p>
          </div>
          <button
            type="button"
            className="sw-btn sw-btn-icon"
            onClick={onClose}
            aria-label="Close shortcuts"
          >
            <X size={16} />
          </button>
        </div>

        <div className="sw-shortcuts-grid">
          {SHORTCUTS.map(([keys, desc]) => (
            <div key={keys} className="sw-shortcut-row">
              <kbd>{keys}</kbd>
              <span>{desc}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
