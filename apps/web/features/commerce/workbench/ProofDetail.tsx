'use client';

import { useState } from 'react';
import type { CommerceGateway, ProductRegion } from '@zimage/domain';
import { refPhoto } from './draft';
import { detailPixels, type DetailSize } from './garment-detail';
import { GarmentDetailPreview } from './GarmentDetailPreview';
import { SubjectRegion } from './SubjectRegion';
import s from './workbench.module.css';

function SelectedPixels({
  box,
  size,
  gateway,
  id,
}: {
  box: ProductRegion;
  size?: DetailSize;
  gateway: CommerceGateway;
  id: string;
}) {
  if (!size) return <small>等待读取实拍原片…</small>;
  let pixels;
  try {
    pixels = detailPixels(box, size.width, size.height);
  } catch {
    return <small role="alert">选区太小，请重新框选。</small>;
  }
  return (
    <figure>
      <figcaption>
        原片选区 {pixels.w} × {pixels.h} px
        {Math.min(pixels.w, pixels.h) < 128 && '。像素较少，无法核实时请补拍。'}
      </figcaption>
      <GarmentDetailPreview key={JSON.stringify(box)} id={id} gateway={gateway} box={box}>
        <small>下载仅包含实拍原片中的可见内容。</small>
      </GarmentDetailPreview>
    </figure>
  );
}

// A local comparison is never sent to the supplier or added to the order.
export function ProofDetail({ id, gateway }: { id: string; gateway: CommerceGateway }) {
  const [open, setOpen] = useState(false);
  const [photo] = useState(() => refPhoto(id, 'product'));
  return (
    <>
      <button className={s.link} type="button" onClick={() => setOpen(true)}>
        框选实拍局部
      </button>
      {open && (
        <SubjectRegion
          photo={photo}
          gateway={gateway}
          canSplit={false}
          inspectOnly
          close={() => setOpen(false)}
          save={() => setOpen(false)}
          actions={(box, size) => <SelectedPixels id={id} gateway={gateway} size={size} box={box} />}
        />
      )}
    </>
  );
}
