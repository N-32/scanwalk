import { useEffect, useRef, useState } from 'react';
import { Map as MapIcon, Maximize2, Minimize2, X } from 'lucide-react';
import type { CameraTelemetry, CameraViewpoint } from '../types/capture.ts';
import {
  minimapUVToWorldXZ,
  worldXZToMinimapUV,
  type MinimapSnapshot,
} from '../viewer/minimap/MinimapRenderer.ts';

interface MinimapWidgetProps {
  visible: boolean;
  snapshot: MinimapSnapshot | null;
  telemetry: CameraTelemetry | null;
  viewpoints: CameraViewpoint[];
  onToggleVisible: () => void;
  onTeleportXZ: (x: number, z: number) => void;
}

export function MinimapWidget({
  visible,
  snapshot,
  telemetry,
  viewpoints,
  onToggleVisible,
  onTeleportXZ,
}: MinimapWidgetProps) {
  const [expanded, setExpanded] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const displayPx = expanded ? 280 : 176;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !snapshot || !visible) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = displayPx * dpr;
    canvas.height = displayPx * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, displayPx, displayPx);

    // Draw tour polyline + numbered viewpoint pins
    if (viewpoints.length > 0) {
      ctx.save();
      if (viewpoints.length >= 2) {
        ctx.beginPath();
        viewpoints.forEach((vp, idx) => {
          const [u, v] = worldXZToMinimapUV(snapshot, vp.position[0], vp.position[2]);
          const px = u * displayPx;
          const py = v * displayPx;
          if (idx === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.72)';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([4, 3]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      viewpoints.forEach((vp, idx) => {
        const [u, v] = worldXZToMinimapUV(snapshot, vp.position[0], vp.position[2]);
        const px = u * displayPx;
        const py = v * displayPx;
        if (px < -10 || px > displayPx + 10 || py < -10 || py > displayPx + 10) return;
        ctx.beginPath();
        ctx.arc(px, py, 6.5, 0, Math.PI * 2);
        ctx.fillStyle = '#0f172a';
        ctx.fill();
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = '#f59e0b';
        ctx.stroke();

        ctx.fillStyle = '#f8fafc';
        ctx.font = '600 8px ui-monospace, SFMono-Regular, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(idx + 1), px, py + 0.5);
      });
      ctx.restore();
    }

    // Draw live camera dot + FOV view cone
    if (telemetry) {
      const [u, v] = worldXZToMinimapUV(snapshot, telemetry.position[0], telemetry.position[2]);
      const cx = Math.max(4, Math.min(displayPx - 4, u * displayPx));
      const cy = Math.max(4, Math.min(displayPx - 4, v * displayPx));

      // Three.js forward vector is (-sin(yaw), -cos(yaw)) in (X, Z) -> canvas (+X right, +Z down)
      const dirX = -Math.sin(telemetry.yawRad);
      const dirY = -Math.cos(telemetry.yawRad);
      const baseAngle = Math.atan2(dirY, dirX);
      const halfFov = ((telemetry.fovDeg || 60) * Math.PI) / 360;
      const coneLen = expanded ? 38 : 28;

      ctx.save();
      const grad = ctx.createRadialGradient(cx, cy, 2, cx, cy, coneLen);
      grad.addColorStop(0, 'rgba(56, 189, 248, 0.55)');
      grad.addColorStop(1, 'rgba(56, 189, 248, 0.02)');
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, coneLen, baseAngle - halfFov, baseAngle + halfFov);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();

      // Camera dot
      ctx.beginPath();
      ctx.arc(cx, cy, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = '#38bdf8';
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = '#f8fafc';
      ctx.stroke();
      ctx.restore();
    }
  }, [snapshot, telemetry, viewpoints, displayPx, expanded, visible]);

  if (!visible) {
    return (
      <button
        type="button"
        className="sw-btn sw-minimap-reopen"
        onClick={onToggleVisible}
        title="Show Top-Down Minimap (M)"
      >
        <MapIcon size={15} />
        <span>Map</span>
      </button>
    );
  }

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!snapshot) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const u = (e.clientX - rect.left) / rect.width;
    const v = (e.clientY - rect.top) / rect.height;
    const [wx, wz] = minimapUVToWorldXZ(snapshot, u, v);
    onTeleportXZ(wx, wz);
  };

  const headingDeg = telemetry
    ? ((Math.round((-telemetry.yawRad * 180) / Math.PI) % 360) + 360) % 360
    : 0;

  return (
    <div
      className={`sw-minimap ${expanded ? 'is-expanded' : ''}`}
      aria-label="Top-Down Minimap"
    >
      <div className="sw-minimap-header">
        <span className="sw-minimap-title">Top-Down Map</span>
        <div className="sw-minimap-btns">
          <button
            type="button"
            className="sw-mini-icon-btn"
            onClick={() => setExpanded((e) => !e)}
            title={expanded ? 'Compact Map' : 'Expand Map'}
            aria-label={expanded ? 'Compact Map' : 'Expand Map'}
          >
            {expanded ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
          </button>
          <button
            type="button"
            className="sw-mini-icon-btn"
            onClick={onToggleVisible}
            title="Hide Minimap (M)"
            aria-label="Hide Minimap"
          >
            <X size={12} />
          </button>
        </div>
      </div>

      <div
        className="sw-minimap-stage"
        style={{ width: displayPx, height: displayPx }}
        title="Click anywhere on the minimap to teleport"
      >
        {snapshot?.imageDataUrl && (
          <img
            src={snapshot.imageDataUrl}
            alt="Capture top-down footprint"
            className="sw-minimap-bg"
            draggable={false}
          />
        )}
        <canvas
          ref={canvasRef}
          className="sw-minimap-overlay"
          style={{ width: displayPx, height: displayPx }}
          onClick={handleClick}
        />
        <span className="sw-compass-n">N</span>
      </div>

      <div className="sw-minimap-footer">
        <span className="sw-mono sw-minimap-coords">
          {telemetry
            ? `${telemetry.position[0].toFixed(1)}, ${telemetry.position[1].toFixed(1)}, ${telemetry.position[2].toFixed(1)} m`
            : 'Click map to teleport'}
        </span>
        <span className="sw-mono sw-minimap-heading">{headingDeg}°</span>
      </div>
    </div>
  );
}
