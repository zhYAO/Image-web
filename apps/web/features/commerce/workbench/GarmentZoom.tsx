'use client';

import { ZoomIn, ZoomOut } from 'lucide-react';
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import s from './workbench.module.css';

const factor = 3;
type Point = { x: number; y: number };

// Only the area painted by object-fit: contain can be panned. Keep a narrow
// sleeve or a wide source centered along any axis that still fits after zoom.
export function inspectionOffset(width: number, height: number, aspect: number, point: Point) {
  const fit = Math.min(width / aspect, height);
  const axis = (value: number, room: number) => {
    const limit = Math.max(0, room / 2);
    return Math.max(-limit, Math.min(limit, value));
  };
  return { x: axis(point.x, factor * fit * aspect - width), y: axis(point.y, factor * fit - height) };
}

// Both panes use the image already on screen. Neither the proof selection nor
// its export framing should change when inspecting a seam.
export function GarmentZoom({
  label,
  onInspect,
  children,
}: {
  label?: '实拍' | '成图' | '美化图' | '成品';
  onInspect?: () => void;
  children: ReactNode;
}) {
  const surface = useRef<HTMLDivElement>(null);
  const help = useId();
  const drag = useRef<{ id: number; start: Point; origin: Point; moved: boolean } | undefined>(undefined);
  const [aspect, setAspect] = useState(0);
  const [offset, setOffset] = useState<Point>();
  const clamp = (point: Point) => {
    // Keep fractional CSS pixels on narrow screens. Rounding before zoom can
    // leave an empty line at the edge of a dragged photo.
    const { width, height } = surface.current!.getBoundingClientRect();
    return inspectionOffset(width, height, aspect, point);
  };
  useLayoutEffect(() => {
    const box = surface.current;
    if (!box || !aspect || typeof ResizeObserver === 'undefined') return;
    const resize = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      setOffset((p) => p && inspectionOffset(width, height, aspect, p));
    });
    resize.observe(box);
    return () => resize.disconnect();
  }, [aspect]);

  if (!label) return children;
  return (
    <div
      className={s.inspectPhoto}
      ref={surface}
      onLoadCapture={(e) => {
        const img = e.target;
        if (!(img instanceof HTMLImageElement) || !img.naturalHeight) return;
        setAspect(img.naturalWidth / img.naturalHeight);
        setOffset(undefined);
      }}
      onErrorCapture={() => {
        setAspect(0);
        setOffset(undefined);
      }}
    >
      <div className={s.inspectClip}>
        <div
          style={
            offset ? { transform: `translate(${offset.x}px, ${offset.y}px) scale(${factor})` } : undefined
          }
        >
          {children}
        </div>
      </div>
      <span id={help} hidden>
        只改变显示。放大后可拖动或按方向键移动，按 Esc 还原。
      </span>
      {aspect > 0 && (
        <button
          type="button"
          className={s.inspectToggle}
          aria-label={'放大' + label}
          aria-pressed={!!offset}
          aria-describedby={help}
          title={offset ? '拖动或按方向键查看，点按还原' : '点按细节放大 3 倍，不影响下载'}
          onClick={(e) => {
            if (e.detail && drag.current?.moved) return;
            const r = e.currentTarget.getBoundingClientRect();
            const point =
              e.detail && e.target === e.currentTarget
                ? {
                    x: factor * (r.left + r.width / 2 - e.clientX),
                    y: factor * (r.top + r.height / 2 - e.clientY),
                  }
                : { x: 0, y: 0 };
            if (!offset) onInspect?.();
            setOffset(offset ? undefined : clamp(point));
          }}
          onPointerDown={(e) => {
            if (!e.isPrimary || e.button !== 0) return;
            drag.current = undefined;
            if (!offset) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = {
              id: e.pointerId,
              start: { x: e.clientX, y: e.clientY },
              origin: offset,
              moved: false,
            };
          }}
          onPointerMove={(e) => {
            const d = drag.current;
            if (!d || d.id !== e.pointerId || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
            const x = e.clientX - d.start.x,
              y = e.clientY - d.start.y;
            if (!d.moved && Math.hypot(x, y) < 5) return;
            d.moved = true;
            setOffset(clamp({ x: d.origin.x + x, y: d.origin.y + y }));
          }}
          onKeyDown={(e) => {
            if (!offset || e.altKey || e.ctrlKey || e.metaKey) return;
            const x = e.key === 'ArrowRight' ? -64 : e.key === 'ArrowLeft' ? 64 : 0;
            const y = e.key === 'ArrowDown' ? -64 : e.key === 'ArrowUp' ? 64 : 0;
            if (!x && !y && e.key !== 'Escape') return;
            e.stopPropagation();
            e.preventDefault();
            setOffset(e.key === 'Escape' ? undefined : clamp({ x: offset.x + x, y: offset.y + y }));
          }}
        >
          <span>{offset ? <ZoomOut size={16} /> : <ZoomIn size={16} />}3×</span>
        </button>
      )}
    </div>
  );
}
