'use client';

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { CommerceGateway, ProductRegion } from '@zimage/domain';
import { garmentDetail } from './garment-detail';
import { GarmentZoom } from './GarmentZoom';
import { messageOf } from './uploads';
import s from './workbench.module.css';

// The viewer keys this by reference and region. Never use a provider result
// or a screenshot of the preview as a substitute for the uploaded fabric.
export function GarmentDetailPreview({
  gateway,
  id,
  box,
  children,
}: {
  gateway: CommerceGateway;
  id: string;
  box?: ProductRegion;
  children: ReactNode;
}) {
  const active = useRef(false);
  const url = useRef('');
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState('');
  const [preview, setPreview] = useState('');

  function release() {
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = '';
  }
  useLayoutEffect(
    () => () => {
      active.current = false;
      release();
    },
    [],
  );
  async function inspect() {
    if (active.current || !box) return;
    fail('');
    if (preview) {
      release();
      setPreview('');
      return;
    }
    setBusy(true);
    active.current = true;
    try {
      const local = await garmentDetail(gateway, id, box);
      if (!active.current) return;
      url.current = URL.createObjectURL(local);
      setPreview(url.current);
    } catch (e) {
      if (active.current) fail(messageOf(e, '实拍选区加载失败，请重试。'));
    } finally {
      if (active.current) {
        active.current = false;
        setBusy(false);
      }
    }
  }
  if (!box) return children;
  return (
    <>
      {preview ? (
        <>
          <figcaption>实拍选区</figcaption>
          <GarmentZoom label="实拍">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className={s.preview} src={preview} alt="实拍选区" />
          </GarmentZoom>
        </>
      ) : (
        children
      )}
      <div className={s.detailControls}>
        {error && <small role="alert">{error}</small>}
        <button type="button" className={s.link} onClick={() => void inspect()} disabled={busy}>
          {busy ? '读取中…' : preview ? '返回实拍全图' : '放大实拍选区'}
        </button>
        {preview && (
          <a className={s.link} download="实拍局部.png" href={preview}>
            下载实拍局部
          </a>
        )}
      </div>
    </>
  );
}
