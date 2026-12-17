import { useRef, useState } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import type { NavMode } from '../types/capture.ts';

interface TouchControlsProps {
  visible: boolean;
  navMode: NavMode;
  onStickMove: (x: number, y: number) => void;
  onVerticalChange: (v: number) => void;
  onLookDelta: (dx: number, dy: number) => void;
}

export function TouchControls({
  visible,
  navMode,
  onStickMove,
  onVerticalChange,
  onLookDelta,
}: TouchControlsProps) {
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const stickRef = useRef<HTMLDivElement | null>(null);
  const stickPointer = useRef<number | null>(null);
  const lookPointer = useRef<{ id: number; x: number; y: number } | null>(null);

  if (!visible) return null;

  const maxRadius = 38;

  const updateStick = (clientX: number, clientY: number) => {
    const el = stickRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.5;
    let dx = clientX - cx;
    let dy = clientY - cy;
    const len = Math.hypot(dx, dy);
    if (len > maxRadius) {
      dx = (dx / len) * maxRadius;
      dy = (dy / len) * maxRadius;
    }
    setKnob({ x: dx, y: dy });
    onStickMove(dx / maxRadius, dy / maxRadius);
  };

  const resetStick = () => {
    stickPointer.current = null;
    setKnob({ x: 0, y: 0 });
    onStickMove(0, 0);
  };

  return (
    <div className="sw-touch-layer" aria-label="Touch Navigation Controls">
      {/* Left movement thumbstick */}
      <div
        ref={stickRef}
        className="sw-joystick"
        onPointerDown={(e) => {
          e.stopPropagation();
          stickPointer.current = e.pointerId;
          e.currentTarget.setPointerCapture(e.pointerId);
          updateStick(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (stickPointer.current !== e.pointerId) return;
          e.stopPropagation();
          updateStick(e.clientX, e.clientY);
        }}
        onPointerUp={(e) => {
          if (stickPointer.current !== e.pointerId) return;
          e.stopPropagation();
          resetStick();
        }}
        onPointerCancel={resetStick}
      >
        <div
          className="sw-joystick-knob"
          style={{ transform: `translate(${knob.x}px, ${knob.y}px)` }}
        />
        <span className="sw-joystick-label">MOVE</span>
      </div>

      {/* Right drag-look pad + altitude buttons */}
      <div className="sw-touch-right">
        {navMode !== 'orbit' && (
          <div className="sw-touch-alt">
            <button
              type="button"
              className="sw-touch-alt-btn"
              onPointerDown={() => onVerticalChange(1)}
              onPointerUp={() => onVerticalChange(0)}
              onPointerLeave={() => onVerticalChange(0)}
              aria-label="Ascend"
            >
              <ArrowUp size={16} />
            </button>
            <button
              type="button"
              className="sw-touch-alt-btn"
              onPointerDown={() => onVerticalChange(-1)}
              onPointerUp={() => onVerticalChange(0)}
              onPointerLeave={() => onVerticalChange(0)}
              aria-label="Descend"
            >
              <ArrowDown size={16} />
            </button>
          </div>
        )}

        <div
          className="sw-lookpad"
          onPointerDown={(e) => {
            e.stopPropagation();
            lookPointer.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (!lookPointer.current || lookPointer.current.id !== e.pointerId) return;
            e.stopPropagation();
            const dx = e.clientX - lookPointer.current.x;
            const dy = e.clientY - lookPointer.current.y;
            lookPointer.current.x = e.clientX;
            lookPointer.current.y = e.clientY;
            onLookDelta(dx, dy);
          }}
          onPointerUp={(e) => {
            if (lookPointer.current?.id === e.pointerId) {
              lookPointer.current = null;
            }
          }}
          onPointerCancel={() => {
            lookPointer.current = null;
          }}
        >
          <span className="sw-joystick-label">LOOK</span>
        </div>
      </div>
    </div>
  );
}
