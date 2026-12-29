'use client';

import { useLayoutEffect, useRef } from 'react';
import type { ProductRegion } from '@zimage/domain';
import { detailPixels } from './garment-detail';
import s from './workbench.module.css';

// Show the decoded, upright image already on screen. The canvas is only
// for display. Export reads the original bytes separately at full size.
export function DetailLoupe({ image, box }: { image: HTMLImageElement; box: ProductRegion }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const target = canvas.current;
    if (!target) return;
    target.hidden = true;
    try {
      const { x, y, w, h } = detailPixels(box, image.naturalWidth, image.naturalHeight);
      const scale = Math.min(1, 768 / Math.max(w, h));
      target.width = Math.max(1, Math.round(w * scale));
      target.height = Math.max(1, Math.round(h * scale));
      const context = target.getContext('2d');
      if (!context) return;
      context.drawImage(image, x, y, w, h, 0, 0, target.width, target.height);
      target.hidden = false;
    } catch {
      // An invalid/oversized region has a reason beside the download.
      // Never leave the previous region visible as the current selection.
    }
  }, [box, image]);
  return (
    <div className={s.detailLoupe}>
      <canvas ref={canvas} role="img" aria-label="实拍选区预览" />
      <small>暂无法放大选区</small>
    </div>
  );
}
