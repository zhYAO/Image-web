'use client';
import { useRef, useState } from 'react';
import type { CommerceGateway, ProductRegion } from '@zimage/domain';
import { Reference } from './Fields';
import { Modal } from './Shell';
import type { Photo } from './draft';
import s from './workbench.module.css';

type Point = { x: number; y: number };
const pct = (v: number) => Math.round(v * 100) + '%';
export function SubjectRegion({
  photo,
  gateway,
  close,
  save,
  canSplit,
  fabric = false,
  detailOnly = false,
  actions,
  hasDetail,
}: {
  photo: Photo;
  gateway: CommerceGateway;
  close: () => void;
  save: (region?: ProductRegion, split?: boolean) => void;
  canSplit: boolean;
  fabric?: boolean;
  detailOnly?: boolean;
  actions?: (box: ProductRegion, size?: { width: number; height: number }) => React.ReactNode;
  hasDetail?: (box: ProductRegion) => boolean;
}) {
  const [size, measure] = useState<{ width: number; height: number }>();
  const [box, set] = useState<ProductRegion>(photo.region ?? { x: 0.15, y: 0.15, w: 0.7, h: 0.7 });
  const start = useRef<Point | undefined>(undefined);
  const point = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const clip = (v: number) => Math.max(0, Math.min(1, v));
    return { x: clip((e.clientX - rect.left) / rect.width), y: clip((e.clientY - rect.top) / rect.height) };
  };
  return (
    <Modal title={detailOnly ? '补充实拍细节' : fabric ? '框选微距位置' : '选择商品位置'} onClose={close}>
      <p>
        {detailOnly
          ? '框住一处关键工艺，如扣位、袖口或裤脚。选区与原图一起供拍摄参考。'
          : fabric
            ? '拖动框选或用滑块调整。位置只影响面料与工艺微距，原图完整保留。' +
              (actions ? '仅标位置可能拍到框外。针脚以实拍为准。' : '')
            : '拖动框选，或使用滑块调整。选区用于定位主体，原图会完整保留。请同时核对件数和朝向。'}
      </p>
      <div className={s.regionOuter}>
        <div
          className={s.regionImage}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            start.current = point(e);
          }}
          onPointerMove={(e) => {
            const a = start.current;
            if (!a) return;
            const b = point(e),
              w = Math.abs(b.x - a.x),
              h = Math.abs(b.y - a.y);
            if (w >= 0.03 && h >= 0.03) set({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w, h });
          }}
          onLostPointerCapture={() => {
            start.current = undefined;
          }}
        >
          <Reference
            gateway={gateway}
            name="选区原图"
            id={photo.id!}
            className={s.regionSource}
            onDimensions={actions ? (width, height) => measure({ width, height }) : undefined}
          />
          <span
            style={{
              left: box.x * 100 + '%',
              top: box.y * 100 + '%',
              width: box.w * 100 + '%',
              height: box.h * 100 + '%',
            }}
          />
        </div>
      </div>
      <div className={actions ? s.regionControls : s.inline}>
        {(['x', 'y', 'w', 'h'] as const).map((key, i) => (
          <label key={key}>
            {['左', '上', '宽度', '高度'][i]} {pct(box[key])}
            <input
              type="range"
              min={i < 2 ? 0 : 3}
              max={i < 2 ? 97 : 100}
              value={Math.round(box[key] * 100)}
              onChange={(e) => {
                const b = { ...box, [key]: Number(e.target.value) / 100 };
                if (i < 2) {
                  b.w = Math.max(0.03, Math.min(b.w, 1 - b.x));
                  b.h = Math.max(0.03, Math.min(b.h, 1 - b.y));
                } else {
                  b.x = Math.max(0, Math.min(b.x, 1 - b.w));
                  b.y = Math.max(0, Math.min(b.y, 1 - b.h));
                }
                set(b);
              }}
            />
          </label>
        ))}
      </div>
      {!detailOnly && (
        <div className={s.inline}>
          <button type="button" className={s.secondary} onClick={() => save()}>
            使用整张
          </button>
          {canSplit && photo.region && (
            <button type="button" className={s.secondary} onClick={() => save(box, true)}>
              另存为独立商品
            </button>
          )}
          <button type="button" className={actions ? s.secondary : s.primary} onClick={() => save(box)}>
            {fabric && actions ? (hasDetail?.(box) ? '使用已附局部' : '仅标位置') : '确认选区'}
          </button>
        </div>
      )}
      {actions?.(box, size)}
    </Modal>
  );
}
