'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { garmentExtractKey, MAX_UPLOAD_BYTES, type ProductRegion } from '@zimage/domain';
import { detailPixels, garmentDetail } from './garment-detail';
import { saveFile } from './sizing';
import { messageOf, type Uploads } from './uploads';
import type { Form } from './draft';
import s from './workbench.module.css';

type DetailProps = {
  id: string;
  form: Form;
  uploads: Uploads;
  room: number;
  focus: boolean;
  box: ProductRegion;
  size?: { width: number; height: number };
  close: () => void;
};
export function GarmentDetailActions({ id, form, uploads, room, focus, box, size, close }: DetailProps) {
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState('');
  const active = useRef(false);
  const photo = form.photos.find((p) => p.id === id);
  const key = garmentExtractKey({ id, box });
  const duplicate = form.photos.some((p) => p.extract && garmentExtractKey(p.extract) === key);
  const whole = box.w === 1 && box.h === 1;
  const canAdd = photo?.garmentView !== 'detail' && !photo?.extract;
  const current = form.apparel.fabricFocus;
  // Adding the exact marked box automatically binds that macro. Only offer
  // a separate reference when the upload really leaves the mark alone.
  const separate =
    focus &&
    form.apparel.selected.some((id) => id !== 'fabric' && id !== 'size') &&
    (!current || garmentExtractKey(current) !== key);
  let pixels: ReturnType<typeof detailPixels> | undefined;
  let reason = '';
  if (size) {
    try {
      pixels = detailPixels(box, size.width, size.height);
    } catch (e) {
      reason = messageOf(e, '请重新框选。');
    }
  }
  const blocked =
    room <= 0
      ? '参考图已满，可下载实拍局部。'
      : duplicate
        ? '已添加这个局部，可更换选区。'
        : whole
          ? '请选择全图中的一处细节。'
          : pixels && Math.min(pixels.w, pixels.h) < 64
            ? '选区短边不足 64 像素，请扩大范围或上传近照。'
            : '';

  // Abandon an in-flight read if the crop changes, the editor closes or a
  // different account replaces this draft. Never upload a stale selection.
  useLayoutEffect(
    () => () => {
      active.current = false;
    },
    [],
  );
  async function handleDetail(action: 'download' | 'reference' | 'focus') {
    if (active.current || !pixels || (action !== 'download' && (!canAdd || blocked))) return;
    active.current = true;
    fail('');
    setBusy(true);
    try {
      const copy = await garmentDetail(uploads.gateway, id, box);
      if (!active.current) return;
      if (action === 'download') {
        saveFile(copy, '实拍局部.png');
        return;
      }
      if (copy.size > MAX_UPLOAD_BYTES) throw Error('局部图超过 10 MB，请缩小选区，或直接下载实拍局部。');
      if (!uploads.addDetail(copy, { id, box }, action === 'focus'))
        throw Error('参考图已变化，请返回核对原图与剩余名额。');
      close();
    } catch (e) {
      if (active.current) fail(messageOf(e, '无法提取实拍局部，请重试。'));
    } finally {
      if (active.current) {
        active.current = false;
        setBusy(false);
      }
    }
  }
  return (
    <div className={s.regionTools}>
      <small>
        {pixels ? '选区 ' + pixels.w + ' × ' + pixels.h + ' px。' : reason || '等待读取原图尺寸。'}
        下载实拍免费，保留上传图像素。
        {canAdd && !blocked && '添加局部占 1 张名额，受影响的图将重新报价。'}
        {canAdd && !blocked && separate && '仅补充参考会保留当前微距位置。'}
      </small>
      {canAdd && blocked && <small>{blocked}</small>}
      <div className={s.inline}>
        <button
          type="button"
          className={s.secondary}
          disabled={!pixels || busy}
          onClick={() => void handleDetail('download')}
        >
          下载实拍局部
        </button>
        {canAdd && separate && !blocked && (
          <button
            type="button"
            className={s.secondary}
            disabled={!pixels || busy}
            onClick={() => void handleDetail('reference')}
          >
            仅补充参考
          </button>
        )}
        {canAdd && (
          <button
            type="button"
            className={s.primary}
            disabled={!pixels || busy || !!blocked}
            onClick={() => void handleDetail(focus ? 'focus' : 'reference')}
          >
            {focus ? '添加局部并定位微距' : '添加为局部参考'}
          </button>
        )}
      </div>
      {busy && <small role="status">正在读取实拍细节…</small>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
