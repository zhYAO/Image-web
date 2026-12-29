'use client';
import { useLayoutEffect, useRef, useState } from 'react';
import type { CommerceGateway } from '@zimage/domain';
import type { Photo } from './draft';
import {
  correctedCopy,
  correctionSource,
  previewCorrection,
  resetCorrection,
  type Correction,
} from './photo-correction';
import { originalBlob, saveFile } from './sizing';
import { messageOf } from './uploads';
import s from './workbench.module.css';
import v from './retouch.module.css';

const controls = [
  { key: 'angle', name: '顺时针角度', min: -8, max: 8, step: 0.25, unit: '°' },
  { key: 'exposure', name: '明暗', min: -0.5, max: 0.5, step: 0.05, unit: '' },
  { key: 'padding', name: '透明留白', min: 0, max: 12, step: 1, unit: '%' },
] as const;

export function PhotoCorrection({ photos, gateway }: { photos: Photo[]; gateway: CommerceGateway }) {
  const [picked, select] = useState('');
  const list = photos.filter(
    (p) => p.id && p.role === 'product' && !p.extract && p.purpose !== 'excluded' && !p.error,
  );
  const id = list.find((p) => p.id === picked)?.id ?? list[0]?.id;
  if (!id) return null;
  return (
    <div className={v.correction}>
      {list.length > 1 && (
        <label>
          要校正的实拍原片
          <select value={id} onChange={(e) => select(e.target.value)}>
            {list.map((p, i) => (
              <option value={p.id} key={p.key}>
                图 {i + 1} · {p.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <Adjust gateway={gateway} id={id} key={id} />
    </div>
  );
}
function Adjust({ id, gateway }: { id: string; gateway: CommerceGateway }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const working = useRef(false);
  const [busy, wait] = useState(false);
  const [source, show] = useState<Awaited<ReturnType<typeof correctionSource>>>();
  const [change, set] = useState(resetCorrection);
  const [undo, remember] = useState<Correction>();
  const [size, measure] = useState('');
  const [error, fail] = useState('');
  const [compare, toggle] = useState(false);
  useLayoutEffect(
    () => () => {
      working.current = false;
    },
    [],
  );
  async function perform(action: () => Promise<void>) {
    if (working.current) return;
    working.current = true;
    wait(true);
    fail('');
    try {
      await action();
    } catch (e) {
      if (working.current) fail(messageOf(e, '无法完成校正，请重试或使用原片。'));
    } finally {
      if (working.current) wait(false);
      working.current = false;
    }
  }
  function draw(image: NonNullable<typeof source>, settings: Correction) {
    if (!canvas.current) return false;
    try {
      const box = previewCorrection(canvas.current, image, settings);
      measure(`${box.width} × ${box.height} px`);
      fail('');
      return true;
    } catch (e) {
      fail(messageOf(e, '无法预览图片，请重试。'));
      return false;
    }
  }
  function adjust(settings: Correction, reset = false) {
    if (!source || busy || !draw(source, settings)) return;
    toggle(false);
    remember(reset ? undefined : change);
    set(settings);
  }
  function open() {
    if (source) {
      show(undefined);
      remember(undefined);
      set(resetCorrection);
      toggle(false);
      fail('');
      if (canvas.current) canvas.current.width = canvas.current.height = 0;
      return;
    }
    void perform(async () => {
      const original = await originalBlob(gateway, id);
      if (!working.current) return;
      const input = await correctionSource(original);
      if (working.current && draw(input, resetCorrection)) show(input);
    });
  }
  function download() {
    if (!source || compare) return;
    void perform(async () => {
      const file = await correctedCopy(source.file, change);
      if (working.current) saveFile(file, '实拍校正副本.png');
    });
  }
  return (
    <>
      <div className={s.inline}>
        <button type="button" className={s.secondary} disabled={busy} aria-expanded={!!source} onClick={open}>
          {busy ? '处理中…' : source ? '收起并还原' : '免费校正原片'}
        </button>
        <small>本地预览并另存 PNG，生图和实拍裁片继续使用原始文件。</small>
      </div>
      <div hidden={!source}>
        <canvas ref={canvas} role="img" aria-label={compare ? '实拍原片' : '校正预览'} />
        {source && (
          <fieldset disabled={busy}>
            <legend>
              {compare ? '原片对照' : '副本尺寸'} · {size}
            </legend>
            {controls.map((c) => (
              <label key={c.key}>
                {c.name}
                <input
                  aria-label={c.name}
                  disabled={compare}
                  type="range"
                  min={c.min}
                  max={c.max}
                  step={c.step}
                  value={change[c.key]}
                  onChange={(e) => adjust({ ...change, [c.key]: Number(e.target.value) })}
                />
                <output>
                  {change[c.key]}
                  {c.unit}
                </output>
              </label>
            ))}
            <div className={s.inline}>
              <button
                type="button"
                className={s.secondary}
                aria-pressed={compare}
                onClick={() => {
                  if (draw(source, compare ? change : resetCorrection)) toggle(!compare);
                }}
              >
                {compare ? '返回校正' : '对照原片'}
              </button>
              <button
                type="button"
                className={s.secondary}
                disabled={!undo || compare}
                onClick={() => undo && adjust(undo, true)}
              >
                撤销
              </button>
              <button
                type="button"
                className={s.secondary}
                disabled={compare}
                onClick={() => adjust(resetCorrection)}
              >
                重置
              </button>
              <button type="button" className={s.primary} disabled={compare || !!error} onClick={download}>
                另存校正副本
              </button>
            </div>
            <small>向左滑动可逆时针旋转。灰色格子代表透明区，关闭校正或切换照片后清空调整。</small>
          </fieldset>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
    </>
  );
}
