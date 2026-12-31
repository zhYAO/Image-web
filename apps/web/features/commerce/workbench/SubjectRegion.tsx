'use client';
import { useRef, useState } from 'react';
import type { CommerceGateway, ProductRegion } from '@zimage/domain';
import { Reference } from './Fields';
import { DetailLoupe } from './DetailLoupe';
import { fitDetailRegion, moveDetailRegion, type DetailSize } from './garment-detail';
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
  inspectOnly = false,
  ratio,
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
  inspectOnly?: boolean;
  ratio?: string;
  actions?: (box: ProductRegion, size?: { width: number; height: number }) => React.ReactNode;
  hasDetail?: (box: ProductRegion) => boolean;
}) {
  const [size, measure] = useState<DetailSize & { image: HTMLImageElement }>();
  const [move, toggleMove] = useState(false);
  const [prior, remember] = useState<ProductRegion>();
  const [box, set] = useState<ProductRegion>(photo.region ?? { x: 0.15, y: 0.15, w: 0.7, h: 0.7 });
  const expanded = size && ratio ? fitDetailRegion(box, size, ratio) : undefined;
  const start = useRef<(Point & { pointer: number; box: ProductRegion }) | undefined>(undefined);
  function adjust(next: ProductRegion) {
    remember(undefined);
    set(next);
  }
  function nudge(e: React.KeyboardEvent<HTMLButtonElement>) {
    if (!size || !move || e.altKey || e.metaKey || e.ctrlKey) return;
    const step = e.shiftKey ? 10 : 1;
    const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
    const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
    if (!dx && !dy) return;
    e.preventDefault();
    e.stopPropagation();
    adjust(moveDetailRegion(box, size, dx, dy));
  }
  const point = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const clip = (v: number) => Math.max(0, Math.min(1, v));
    return { x: clip((e.clientX - rect.left) / rect.width), y: clip((e.clientY - rect.top) / rect.height) };
  };
  return (
    <Modal
      title={
        inspectOnly ? '核对实拍局部' : detailOnly ? '补充实拍细节' : fabric ? '框选微距位置' : '选择商品位置'
      }
      onClose={close}
    >
      <p>
        {inspectOnly
          ? '框住要核对的图案、扣位或缝线。可在本机免费查看和下载原片选区，不改变订单或生成结果。'
          : detailOnly
            ? '框住一处关键工艺，如扣位、袖口或裤脚。选区与原图一起供拍摄参考。'
            : fabric
              ? '标记只影响面料与工艺微距，原图完整保留。' +
                (actions
                  ? '仅标位置可能拍到框外。添加局部后，其他镜头也会参考该图。'
                  : '拖动框选或用滑块调整。')
              : '拖动框选，或使用滑块调整。选区用于定位主体，原图会完整保留。请同时核对件数和朝向。'}
      </p>
      <div className={actions ? s.regionPair : undefined}>
        <div className={s.regionOuter}>
          <div
            className={s.regionImage}
            data-move={move || undefined}
            onPointerDown={(e) => {
              if (e.button !== 0 || start.current || (actions && !size)) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              start.current = { ...point(e), pointer: e.pointerId, box };
            }}
            onPointerMove={(e) => {
              const a = start.current;
              if (!a || a.pointer !== e.pointerId) return;
              const b = point(e);
              if (move && size) {
                adjust(moveDetailRegion(a.box, size, (b.x - a.x) * size.width, (b.y - a.y) * size.height));
                return;
              }
              const w = Math.abs(b.x - a.x),
                h = Math.abs(b.y - a.y);
              if (w >= 0.03 && h >= 0.03) adjust({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w, h });
            }}
            onPointerCancel={(e) => {
              if (start.current?.pointer === e.pointerId) {
                set(start.current.box);
                start.current = undefined;
              }
            }}
            onPointerUp={(e) => {
              if (start.current?.pointer === e.pointerId) start.current = undefined;
            }}
            onLostPointerCapture={(e) => {
              if (start.current?.pointer === e.pointerId) start.current = undefined;
            }}
          >
            <Reference
              gateway={gateway}
              name="选区原图"
              id={photo.id!}
              className={s.regionSource}
              onDimensions={actions ? (width, height, image) => measure({ width, height, image }) : undefined}
            />
            {(!actions || size) && (
              <span
                aria-hidden="true"
                style={{
                  left: box.x * 100 + '%',
                  top: box.y * 100 + '%',
                  width: box.w * 100 + '%',
                  height: box.h * 100 + '%',
                }}
              />
            )}
          </div>
        </div>
        {size && <DetailLoupe image={size.image} box={box} />}
      </div>
      {actions && (
        <div className={s.regionModes}>
          <div className={s.choices} role="group" aria-label="选区操作">
            <button type="button" aria-pressed={!move} onClick={() => toggleMove(false)}>
              框选
            </button>
            <button
              type="button"
              aria-pressed={move}
              onClick={() => toggleMove(true)}
              title="选中后拖动原图上的选框，方向键移动 1 像素，按住 Shift 移动 10 像素"
              onKeyDown={nudge}
            >
              移框
            </button>
          </div>
          {ratio && (
            <button
              type="button"
              className={s.link}
              disabled={!expanded && !prior}
              title={
                prior
                  ? '还原上次手动范围'
                  : expanded
                    ? '向外扩展到成图比例，保留已选像素'
                    : '当前比例相符或原图没有足够空间'
              }
              onClick={() => {
                if (prior) adjust(prior);
                else if (expanded) {
                  remember(box);
                  set(expanded);
                }
              }}
            >
              {prior ? '撤销扩框' : '扩至 ' + ratio}
            </button>
          )}
        </div>
      )}
      <div className={actions ? s.regionControls : s.inline}>
        {(['x', 'y', 'w', 'h'] as const).map((key, i) => (
          <label key={key}>
            {['左', '上', '宽度', '高度'][i]} {pct(box[key])}
            <input
              type="range"
              min={i < 2 ? 0 : 3}
              max={i < 2 ? (move ? Math.round((1 - (i === 0 ? box.w : box.h)) * 100) : 97) : 100}
              value={Math.round(box[key] * 100)}
              onChange={(e) => {
                const value = Number(e.target.value) / 100;
                if (move && size && (key === 'x' || key === 'y')) {
                  adjust(
                    moveDetailRegion(
                      box,
                      size,
                      key === 'x' ? (value - box.x) * size.width : 0,
                      key === 'y' ? (value - box.y) * size.height : 0,
                    ),
                  );
                  return;
                }
                const b = { ...box, [key]: value };
                if (i < 2) {
                  b.w = Math.max(0.03, Math.min(b.w, 1 - b.x));
                  b.h = Math.max(0.03, Math.min(b.h, 1 - b.y));
                } else {
                  b.x = Math.max(0, Math.min(b.x, 1 - b.w));
                  b.y = Math.max(0, Math.min(b.y, 1 - b.h));
                }
                adjust(b);
              }}
            />
          </label>
        ))}
      </div>
      {!detailOnly && !inspectOnly && (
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
