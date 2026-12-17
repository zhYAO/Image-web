import type { CommerceGateway, UploadReference } from '@zimage/domain';
import { useEffect, useState } from 'react';
import { ImageOff, ImagePlus } from 'lucide-react';
import { PreviewImage } from '@/features/controls/PreviewImage';

interface Props {
  reference: UploadReference;
  gateway?: CommerceGateway;
  className?: string;
  previewEnabled?: boolean;
}

export function ReferenceThumbnail({ reference, gateway, className, previewEnabled }: Props) {
  const { id, name, previewUrl } = reference;
  const [signed, setSigned] = useState<{ id: string; url?: string }>();
  const [failed, setFailed] = useState<string>();
  const local = previewUrl && previewUrl !== failed ? previewUrl : undefined;
  const url = local ?? (signed?.id === id ? signed?.url : undefined);

  useEffect(() => {
    if (local || !id || !gateway?.referenceUrl) return;
    let current = true;
    void gateway.referenceUrl(id, Boolean(failed)).then(
      result => { if (current) setSigned({ id, url: result.url }); },
      () => { if (current) setSigned({ id }); },
    );
    return () => { current = false; };
  }, [gateway, local, id, failed]);

  if (url && url !== failed) return (
    <PreviewImage previewEnabled={previewEnabled} src={url} rootClassName={className} width={80} height={80}
      style={{ objectFit: 'contain' }} alt={name} onError={() => setFailed(url)} />
  );
  return failed || (signed && signed.id === id)
    ? <ImageOff aria-label="图片预览不可用，请重新上传" />
    : <ImagePlus aria-label="等待图片预览" />;
}
