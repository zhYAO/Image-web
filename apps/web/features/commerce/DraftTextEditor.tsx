import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Pencil, RotateCcw } from 'lucide-react';
import { ContentDialog } from '@/features/controls/NativeControls';
import s from './draft-text-editor.module.css';

type Props = {
  title: string;
  label: string;
  value: string;
  disabled?: boolean;
  placeholder?: string;
  onApply: (value: string) => void;
};

/** Keep edits local until confirmed, even if a field is saved automatically. */
export function DraftTextEditor({ title, label, value, placeholder, disabled, onApply }: Props) {
  const [edit, setEdit] = useState<{ original: string; text: string }>();
  const close = () => setEdit(undefined);
  const changed = edit && value !== edit.original;

  return <>
    <button type="button" className={s.edit} aria-label={'修改' + title} aria-haspopup="dialog"
      disabled={disabled} onClick={() => setEdit({ original: value, text: value })}>
      修改 <Pencil size={14} />
    </button>
    {edit && createPortal(
      <ContentDialog open title={title} onClose={close} width={468} className={s.dialog} footer={null}>
        <label>
          {label}
          <textarea value={edit.text} rows={4} placeholder={placeholder} maxLength={2000}
            onChange={event => setEdit({ ...edit, text: event.target.value })} />
        </label>
        {changed ? <p role="alert">原内容已更新，请取消后重新打开。</p> : <p>仅更新当前草稿，生成前可继续调整。</p>}
        <div className={s.actions}>
          <button type="button" onClick={() => setEdit({ ...edit, text: '' })}><RotateCcw size={16} />恢复默认</button>
          <button type="button" onClick={close}>取消</button>
          <button type="button" disabled={disabled || changed} onClick={() => { onApply(edit.text); close(); }}>应用修改</button>
        </div>
      </ContentDialog>,
      document.body,
    )}
  </>;
}
