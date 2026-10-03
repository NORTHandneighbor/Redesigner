import { useRef, useState } from 'react';
import type { DraftEditRegion as Region } from '@workspace/api-client-react';
import { danger, ink } from './draftUi';

const clamp = (n: number) => Math.min(1, Math.max(0, n));

type Props = { src?: string; value: Region | null; onChange: (r: Region | null) => void; testId: string };

/** Drag a rectangle over the picture; stores normalized 0..1 coordinates. */
export function DraftEditRegion({ src, value, onChange, testId }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const [live, setLive] = useState<Region | null>(null);
  const shown = live ?? value;
  const pt = (e: React.PointerEvent) => {
    const b = box.current!.getBoundingClientRect();
    return { x: clamp((e.clientX - b.left) / b.width), y: clamp((e.clientY - b.top) / b.height) };
  };
  const rect = (a: { x: number; y: number }, b: { x: number; y: number }): Region => ({
    x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y),
  });
  if (!src) return <p style={{ fontSize: 13, margin: 0 }}>Picture is still loading.</p>;
  return (
    <div>
      <div ref={box} data-testid={testId} role="img" aria-label="Draft picture. Drag to mark the area to change."
        style={{ position: 'relative', touchAction: 'none', cursor: 'crosshair', userSelect: 'none', lineHeight: 0 }}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); start.current = pt(e); setLive(null); }}
        onPointerMove={(e) => { if (start.current) setLive(rect(start.current, pt(e))); }}
        onPointerUp={(e) => {
          if (!start.current) return;
          const r = rect(start.current, pt(e)); start.current = null; setLive(null);
          if (r.width >= 0.005 && r.height >= 0.005) onChange(r);
        }}
        onPointerCancel={() => { start.current = null; setLive(null); }}>
        <img src={src} alt="" draggable={false} style={{ width: '100%', height: 'auto', borderRadius: 8, pointerEvents: 'none' }} />
        {shown && (
          <div style={{ position: 'absolute', left: `${shown.x * 100}%`, top: `${shown.y * 100}%`, width: `${shown.width * 100}%`, height: `${shown.height * 100}%`,
            border: `2px solid ${danger}`, background: 'rgba(155,44,31,0.15)', boxSizing: 'border-box', outline: `1px solid ${ink}` }} />
        )}
      </div>
      <div style={{ fontSize: 12, marginTop: 4 }}>
        {value ? `Marked ${(value.width * 100).toFixed(0)}% by ${(value.height * 100).toFixed(0)}% of the picture.` : 'Drag on the picture to mark the area (required).'}
        {value && <> <button type="button" onClick={() => onChange(null)} style={{ font: 'inherit', background: 'none', border: 0, textDecoration: 'underline', cursor: 'pointer', color: ink }} data-testid={`${testId}-clear`}>Clear</button></>}
      </div>
    </div>
  );
}
