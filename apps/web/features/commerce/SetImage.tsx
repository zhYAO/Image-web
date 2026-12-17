'use client';

import { useEffect, useState } from 'react';
import { ImageOff } from 'lucide-react';
import type { CommerceGateway } from '@zimage/domain';
import { PreviewImage } from '@/features/controls/PreviewImage';
import styles from './product-set.module.css';

export function SetImage({ gateway, generationId, src, alt, order, delivery, onPreview, onSource, previewEnabled = true }: {
  gateway: CommerceGateway; generationId: string; src?: string; alt: string; order?: number; previewEnabled?: boolean;
  onPreview?: () => void;
  onSource?: (id: string, url?: string) => void;
  delivery?: { taskId: string; revision: number; slotId: string };
}) {
  const { taskId, revision, slotId } = delivery ?? {};
  const useDelivery = !!(taskId && revision && slotId && gateway.previewForDelivery);
  const [resolved, setSigned] = useState<string>();
  const [retry, setRetry] = useState(0);
  const [expired, setExpired] = useState(false);
  const signed = !useDelivery && src && !retry ? src : resolved;
  useEffect(() => {
    if (!onSource || !signed || expired) return;
    onSource(generationId, signed);
    return () => onSource(generationId);
  }, [onSource, generationId, signed, expired]);
  useEffect(() => {
    if (!useDelivery && src && !retry) return;
    let active = true;
    let temporary: string | undefined;
    async function load() {
      if (!active) return;
      if (!retry && taskId && revision && slotId && gateway.previewForDelivery) {
        try {
          const blob = await gateway.previewForDelivery(taskId, revision, slotId, generationId);
          if (!active) return;
          temporary = URL.createObjectURL(blob);
          setSigned(temporary);
          return;
        } catch {
          // A previous server version may not support preview downloads.
          if (!active) return;
        }
      }
      if (src && !retry) { setSigned(src); return; }
      const result = await gateway.assetUrl?.(generationId, retry > 0);
      if (!active) return;
      setSigned(result?.url);
      setExpired(!result?.url);
    }
    void Promise.resolve().then(load).catch(() => { if (active) setExpired(true); });
    return () => {
      active = false;
      if (temporary) URL.revokeObjectURL(temporary);
    };
  }, [gateway, generationId, retry, src, useDelivery, taskId, revision, slotId]);
  if (expired) return <span className={styles.placeholder}><ImageOff size={26} />预览暂不可用</span>;
  if (!signed) return <span className={styles.placeholder}>正在载入图片…</span>;
  return <PreviewImage onPreview={onPreview} previewEnabled={previewEnabled} loading="lazy" previewOrder={order} className={styles.photo} rootClassName={styles.resultImage} alt={alt} src={signed}
    onError={() => { if (retry || !gateway.assetUrl) setExpired(true); else setRetry(1); }} />;
}
