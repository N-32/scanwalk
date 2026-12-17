import {
  Box,
  Compass,
  FolderOpen,
  Sparkles,
  Upload,
  Waypoints,
} from 'lucide-react';
import type { CaptureItem } from '../types/capture.ts';
import { BUILT_IN_DEMOS } from '../loaders/demoScenes.ts';
import { formatBadgeLabel } from '../loaders/formatDetector.ts';

interface EmptyStateOverlayProps {
  onOpenFiles: () => void;
  onOpenFolder: () => void;
  onSelectDemo: (demo: CaptureItem) => void;
}

export function EmptyStateOverlay({
  onOpenFiles,
  onOpenFolder,
  onSelectDemo,
}: EmptyStateOverlayProps) {
  return (
    <div className="sw-empty-overlay">
      <div className="sw-hero-card">
        <div className="sw-hero-eyebrow">
          <Compass size={14} />
          <span>100% Local · Offline PWA · Desktop & Mobile</span>
        </div>

        <h1>Walk inside your 3D captures.</h1>
        <p className="sw-hero-sub">
          Drop exports from Polycam, Luma AI, Scaniverse, KIRI Engine, Nerfstudio, or LiDAR scanners
          to browse, auto-level tilted horizons, and explore with first-person walk, guided tours,
          and a live top-down minimap.
        </p>

        <div className="sw-hero-actions">
          <button type="button" className="sw-btn sw-btn-primary sw-btn-lg" onClick={onOpenFiles}>
            <Upload size={17} />
            <span>Open Files / ZIP</span>
          </button>
          <button type="button" className="sw-btn sw-btn-lg" onClick={onOpenFolder}>
            <FolderOpen size={17} />
            <span>Browse Scan Folder</span>
          </button>
        </div>

        <div className="sw-format-strip">
          <span className="sw-format-pill">
            <strong>3DGS:</strong> .spz · .splat · .ksplat · .sog · .ply
          </span>
          <span className="sw-format-pill">
            <strong>Meshes:</strong> .glb · .gltf · .obj+mtl · .usdz · .fbx
          </span>
          <span className="sw-format-pill">
            <strong>Point Clouds:</strong> .las · .laz · .xyz · .ply
          </span>
          <span className="sw-format-pill">
            <strong>Bundles:</strong> .zip (+ transforms/cameras.json)
          </span>
        </div>

        <div className="sw-demo-section">
          <div className="sw-demo-heading">Or launch an interactive demo capture</div>
          <div className="sw-demo-grid">
            {BUILT_IN_DEMOS.map((demo) => (
              <button
                key={demo.id}
                type="button"
                className="sw-demo-card"
                onClick={() => onSelectDemo(demo)}
              >
                <div className={`sw-demo-icon sw-thumb-${demo.kind}`}>
                  {demo.kind === 'mesh' && <Box size={20} />}
                  {demo.kind === 'pointcloud' && <Waypoints size={20} />}
                  {demo.kind === 'splat' && <Sparkles size={20} />}
                </div>
                <div className="sw-demo-info">
                  <div className="sw-demo-title">{demo.name}</div>
                  <div className="sw-demo-desc">
                    <span className={`sw-badge sw-badge-${demo.kind}`}>
                      {formatBadgeLabel(demo.format)}
                    </span>
                    <span>{demo.appHint}</span>
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
