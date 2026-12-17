import { useState, type ReactNode } from 'react';
import { FileImage, ImagePlus, Plus, RefreshCw, Upload, X } from 'lucide-react';
import { MAX_PRODUCT_REFERENCES, MAX_STYLE_REFERENCES, REFERENCE_MIME_TYPES } from '@zimage/domain';
import type { CommerceEditorProps } from './CommerceEditor';
import { PreviewImage } from '@/features/controls/PreviewImage';
import { ReferenceThumbnail } from './ReferenceThumbnail';
import css from './commerce-studio.module.css';

type PhotoProps = {
  p: CommerceEditorProps;
  role: 'product' | 'style';
  title: string;
  hint?: string;
  tag?: ReactNode;
};

/** Indices for editing must refer to the complete array, even when the two roles are interleaved. */
export function StudioPhotos({ p, role, title, hint, tag }: PhotoProps) {
  const photos = p.references.map((ref, index) => ({ ref, index })).filter(({ ref }) => p.roleOf(ref) === role);
  const [selection, select] = useState(0);
  const selected = Math.min(selection, Math.max(0, photos.length - 1));
  const current = photos[selected];
  const max = role === 'style' && p.scene === 'clone' ? MAX_STYLE_REFERENCES : MAX_PRODUCT_REFERENCES;
  const label = role === 'product' ? '上传电商参考图' : p.scene === 'product-main' ? '上传背景参考图' : '上传风格参考图';
  const full = photos.length >= max;

  const picker = (action: ReactNode, className: string | undefined, replace?: number) => (
    <label className={className}>
      {action}
      <input type="file" multiple={replace === undefined} accept={REFERENCE_MIME_TYPES.join(',')}
        aria-label={replace === undefined ? label : role === 'style' ? '更换参考' : '更换商品原图'}
        onChange={event => {
          if (event.target.files?.length) p.addFiles(event.target.files, role, replace);
          event.target.value = '';
        }} />
    </label>
  );

  return <section className={css.photos} data-compact={Boolean(hint)}
    onDragOver={event => event.preventDefault()}
    onDrop={event => {
      event.preventDefault();
      if (!p.busy && !p.recovering) p.addFiles(event.dataTransfer.files, role);
    }}>
    {(!hint || current) && <div className={css.heading}>
      <h2 title={title}>{title}</h2>
      {tag ?? <small>{photos.length} / {max} 张</small>}
      {current && !tag && (!hint || photos.length === 1) && picker(<>{role === 'style' ? '更换参考' : '更换'} <RefreshCw size={15} /></>, css.change, current.index)}
    </div>}
    {current && !hint ? <>
      <div className={css.cover}>
        <ReferenceThumbnail key={current.ref.previewUrl ?? current.ref.id} reference={current.ref} gateway={p.gateway} className={css.photo} />
      </div>
      <div className={css.filename}>
        <FileImage size={16} />
        <span title={current.ref.name}>{current.ref.name}</span>
        {tag && picker(<>更换 <RefreshCw size={14} /></>, css.change, current.index)}
        {!full && picker(<><Plus size={14} />添加</>, css.change)}
        <button type="button" aria-label={`移除参考图 ${current.index + 1}`} onClick={() => p.remove(current.index)}><X size={17} /></button>
      </div>
    </> : null}
    {!current && picker(<>
      <ImagePlus size={hint ? 24 : 32} />
      <span><strong>{hint ? title : role === 'style' ? '上传参考图' : '上传图片'}</strong>
        <small>{hint ?? `点击或拖入图片，最多 ${max} 张`}</small>
        {!hint && <small>PNG、JPG、WebP · 每张不超过 10 MB</small>}
      </span>
    </>, hint ? css.compactUpload : css.upload)}
    {(hint ? photos.length > 0 : photos.length > 1) && <div className={css.strip}>
      {photos.map(({ ref, index }, i) => hint
        ? <div key={index} className={css.tile}>
            <ReferenceThumbnail reference={ref} gateway={p.gateway} className={css.photo} />
            <button type="button" aria-label={`移除参考图 ${index + 1}`} onClick={() => p.remove(index)}><X size={14} /></button>
          </div>
        : <button type="button" key={index} aria-pressed={i === selected} aria-label={`查看第 ${i + 1} 张原图`} title={ref.name} onClick={() => select(i)}>
            {ref.previewUrl ? <PreviewImage previewEnabled={false} src={ref.previewUrl} alt="" /> : i + 1}
          </button>)}
      {hint && !full && picker(<Upload size={18} />, css.add)}
    </div>}
  </section>;
}
