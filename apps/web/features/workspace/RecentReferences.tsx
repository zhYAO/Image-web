import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { CloudUpload } from 'lucide-react';
import { MAX_DIRECT_REFERENCES, REFERENCE_MIME_TYPES, type CommerceGateway, type CommerceTask } from '@zimage/domain';
import { ContentDialog } from '@/features/controls/NativeControls';
import { listingProgress, readReferenceFile } from '@/features/commerce/product-set-delivery';
import { SetImage } from '@/features/commerce/SetImage';
import s from './studio.module.css';

export type ReferencePicker = {
  limit?: number;
  remaining: number;
  onFiles: (files: FileList | File[]) => void;
  onClose: () => void;
};

export function RecentReferences({ picker, gateway, owner, tasks, feedback }: {
  picker: ReferencePicker;
  gateway?: CommerceGateway;
  owner: string;
  tasks: CommerceTask[];
  feedback: ReactNode;
}) {
  const [loading, setLoading] = useState(false);
  const limit = picker.limit ?? MAX_DIRECT_REFERENCES;
  const [error, setError] = useState('');
  const scope = useRef<object | undefined>(undefined);
  useLayoutEffect(() => {
    scope.current = {};
    return () => { scope.current = undefined; };
  }, [gateway, owner]);

  const choices = gateway?.previewForDelivery ? tasks.flatMap(task => {
    const row = listingProgress(task).rows.find(candidate => candidate.image);
    return row?.image ? [{ task, slot: row.slot, image: row.image }] : [];
  }).slice(0, 3) : [];

  const add = (files: FileList | File[]) => {
    if (!files.length) return;
    if (files.length > picker.remaining) {
      setError(`最多 ${limit} 张参考图，还可添加 ${picker.remaining} 张。`);
      return;
    }
    picker.onFiles(files);
  };

  return <ContentDialog title="添加参考图" open onClose={picker.onClose} width={570} footer={null} className={s.picker}>
    <label className={s.referenceDrop} onDragOver={event => event.preventDefault()}
      onDrop={event => {
        event.preventDefault();
        if (!loading) add(event.dataTransfer.files);
      }}>
      <CloudUpload size={25} />
      <strong>拖入或上传本地图片</strong>
      <span>最多 {limit} 张参考图，还可添加 {picker.remaining} 张</span>
      <input aria-label="选择本地图片" type="file" multiple disabled={loading} accept={REFERENCE_MIME_TYPES.join(',')}
        onChange={event => {
          if (event.currentTarget.files) add(event.currentTarget.files);
          event.currentTarget.value = '';
        }} />
    </label>
    {feedback}
    {gateway && choices.length > 0 && <>
      <h3>最近使用</h3>
      <div className={s.recentPictures}>
        {choices.map(({ task, slot, image }) => (
          <button key={image.generationId} type="button" disabled={loading}
            aria-label={`添加${task.brief.name}作为参考图`} onClick={async () => {
              const request = scope.current;
              if (!request || loading) return;
              setError('');
              setLoading(true);
              try {
                const file = await readReferenceFile(gateway, task, slot, image.generationId);
                if (scope.current === request) add([file]);
              } catch (cause) {
                if (scope.current === request) setError(cause instanceof Error ? cause.message : '暂时无法读取图片。');
              } finally {
                if (scope.current === request) setLoading(false);
              }
            }}>
            <SetImage gateway={gateway} generationId={image.generationId} src={image.url} alt={task.brief.name} previewEnabled={false} />
            <span title={task.brief.name}>{task.brief.name}</span>
          </button>
        ))}
      </div>
    </>}
    {loading && <p role="status">正在读取原图…</p>}
    {error && <p role="alert">{error}</p>}
  </ContentDialog>;
}
