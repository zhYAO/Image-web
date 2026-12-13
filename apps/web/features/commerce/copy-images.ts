import { createContext, useRef } from 'react';
import type { CreativeTextOptimizeRequest, UploadReference } from '@zimage/domain';
import type { CommerceWizardProps } from './CommerceWizard';
import { createCopyImageFile } from './copy-image-file';

type Images = NonNullable<CreativeTextOptimizeRequest['imageContext']>;
type Source = {
  signature: string;
  prepare: (focus?: UploadReference, signal?: AbortSignal, progress?: (status: string) => void) => Promise<Images>;
};
export const CopyImages = createContext<Source | undefined>(undefined);

export function savedCopyImages(sessionId: string, products: string[], styles: string[]): Source | undefined {
  const references = [
    ...products.map(id => ({ id, role: 'product' as const })),
    ...styles.map(id => ({ id, role: 'style' as const })),
  ].slice(0, 3);
  if (references.length) return {
    signature: JSON.stringify([sessionId, references]),
    prepare: async () => ({ sessionId, references }),
  };
}

type Options = Pick<CommerceWizardProps, 'sessionId' | 'references' | 'gateway'> & {
  roleOf: (ref: UploadReference) => 'product' | 'style';
  keyOf: (ref: UploadReference) => string;
  target: () => Promise<string>;
};

export function useCopyImages(options: Options): Source | undefined {
  const { sessionId, references, roleOf, keyOf, gateway } = options;
  // Never put a copy ID in the composer, generation upload map or draft.
  // File identity prevents two equally named photos from sharing an analysis.
  const copies = useRef(new WeakMap<File, {
    session: string;
    prepared: Promise<File>;
    upload?: Promise<string>;
  }>());
  if (!references.length) return;
  return {
    signature: JSON.stringify([sessionId, references.map(ref => [keyOf(ref), roleOf(ref)])]),
    async prepare(focus, signal, progress) {
      signal?.throwIfAborted();
      const target = await options.target();
      const products = references.filter(ref => roleOf(ref) === 'product');
      const styles = references.filter(ref => roleOf(ref) === 'style');
      const chosen = focus ? [focus, ...products.filter(ref => ref !== focus)] : [products[0], styles[0], ...products.slice(1), ...styles.slice(1)];
      const images: Images['references'] = [];
      const selected = chosen.filter((r): r is UploadReference => Boolean(r)).slice(0, 3);
      for (const ref of selected) {
        signal?.throwIfAborted();
        if (ref.status !== 'ready') throw Error('请等待图片上传完成。');
        let id = ref.id;
        if (ref.file) {
          if (!gateway) throw Error('暂时无法上传分析图。');
          const original = ref.file;
          let entry = copies.current.get(original);
          if (!entry || entry.session !== target) {
            entry = { session: target, prepared: createCopyImageFile(original) };
            copies.current.set(original, entry);
          }
          try {
            const file = await entry.prepared;
            signal?.throwIfAborted();
            if (!entry.upload) {
              progress?.(`正在上传分析图（${images.length + 1}/${selected.length}）…`);
              entry.upload = gateway.upload(target, {
                file, name: file.name, size: file.size, mimeType: file.type, status: 'ready',
              });
            }
            id = await entry.upload;
          } catch (error) {
            // An individual caller may cancel while another still uses the copy.
            if (error !== signal?.reason && copies.current.get(original) === entry) copies.current.delete(original);
            throw error;
          }
        }
        signal?.throwIfAborted();
        if (!id) throw Error('请重新上传参考图。');
        images.push({ id, role: roleOf(ref) });
      }
      return { sessionId: target, references: images };
    },
  };
}
