'use client';

import { HttpCommerceGateway } from '@/gateways/http-commerce-gateway';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowLeft,
  ArrowRight,
  Check,
  ImagePlus,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import {
  garmentViews,
  garmentViewSchema,
  garmentDetailStateSchema,
  hiddenCuff,
  hasFrontMarks,
  type CommerceGateway,
  type CommercePlan,
} from '@zimage/domain';
import { WornFields } from './WornFields';
import { CreativeTextField } from '../CreativeTextField';
import { Modal } from './Shell';
import { countRole, uploadLimit, type Uploads } from './uploads';
import { garmentVersion, type Change, type Form, type Photo } from './draft';
import s from './workbench.module.css';

export type EditorFields = {
  form: Form;
  change: Change;
  uploads: Uploads;
  plan?: CommercePlan;
  unit?: string;
  total?: string;
  onMode?: (mode: Form['set']['mode']) => void;
  packageOption?: ReactNode;
};

export function Choices<T extends string>({
  name,
  value,
  options,
  onSelect,
  small = false,
  adjustPrice = false,
}: {
  name: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onSelect: (val: T) => void;
  small?: boolean;
  adjustPrice?: boolean;
}) {
  return (
    <div role="group" aria-label={name} data-small={small} className={s.choices}>
      {options.map(([id, label]) => (
        <button
          type="button"
          key={id}
          aria-pressed={value === id}
          data-adjust-price={(adjustPrice && value === id) || undefined}
          onClick={() => onSelect(id)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
export function Arrows({
  name,
  at,
  length,
  move,
}: {
  name: string;
  at: number;
  length: number;
  move: (to: number) => void;
}) {
  return (
    <div className={s.arrows}>
      <button
        className={s.icon}
        type="button"
        disabled={at === 0}
        aria-label={'上移' + name}
        onClick={() => move(at - 1)}
      >
        <ArrowUp size={15} />
      </button>
      <button
        className={s.icon}
        type="button"
        disabled={at === length - 1}
        aria-label={'下移' + name}
        onClick={() => move(at + 1)}
      >
        <ArrowDown size={15} />
      </button>
    </div>
  );
}
export function Ratios({ form, change }: { form: Form; change: Change }) {
  const inline = form.tool === 'clone' || (form.tool === 'product-set' && form.set.mode === 'custom');
  return (
    <div className={inline ? s.inlineChoice : s.group}>
      <div className={s.between}>
        <b>画面比例</b>
        {form.tool === 'apparel-catalog' && <small>所有 AI 模块共用，便于等宽拼接</small>}
      </div>
      <Choices
        name="画面比例"
        value={form.settings.aspectRatio}
        options={
          [
            ['1:1', '1:1'],
            ['3:4', '3:4'],
            ['4:3', '4:3'],
            ['9:16', '9:16'],
            ['16:9', '16:9'],
          ] as const
        }
        onSelect={(aspectRatio) => change((d) => ({ ...d, settings: { ...d.settings, aspectRatio } }))}
      />
    </div>
  );
}
export function Description({ form, change }: { form: Form; change: Change }) {
  const isSet = form.tool === 'product-set';
  const full = isSet && form.set.mode !== 'custom';
  const required = form.tool === 'detail';
  const transferredEmpty = required && !form.description.trim() && form.photos.some((p) => p.sourceScene);
  const title = form.tool === 'apparel-catalog' ? '陈列与拍摄要求' : '商品描述';
  return (
    <div className={s.group}>
      <CreativeTextField
        field="description"
        id="product-description"
        label={title + (required ? '（必填）' : '（选填）') + (transferredEmpty ? ' · 请补充描述' : '')}
        aria-label={title}
        multiline
        rows={full ? 4 : form.tool === 'detail' ? 3 : 2}
        placeholder={
          required
            ? '填写商品特点、用途和已确认的卖点。'
            : form.tool === 'apparel-catalog'
              ? '如只展示灰色卫衣，保留不对称下摆和袖条。'
              : '可补充颜色、材质或希望保留的细节。'
        }
        workbench
        maxLength={1000}
        value={form.description}
        onChange={(description) => change((d) => ({ ...d, description }))}
      />
      {isSet &&
        (!form.description.trim() ? (
          <div className={full ? s.emptyDescription : s.between}>
            <small>未填写商品描述，也可以直接生成。</small>
            <button
              type="button"
              className={s.link}
              onClick={() => document.getElementById('product-description')?.focus()}
            >
              补充描述
            </button>
          </div>
        ) : (
          <div className={s.between}>
            <small>可补充颜色、材质或希望保留的细节。</small>
            {full && <small>{form.description.length} / 1000</small>}
          </div>
        ))}
    </div>
  );
}

export function Reference({
  gateway,
  id,
  name,
  onExpired,
  passive = false,
  onDimensions,
  className,
}: {
  gateway: CommerceGateway;
  id: string;
  name: string;
  onExpired?: () => void;
  passive?: boolean;
  onDimensions?: (width: number, height: number, image: HTMLImageElement) => void;
  className?: string;
}) {
  const scope = useMemo(() => ({ gateway, id }), [gateway, id]);
  const [loaded, set] = useState<{ scope: typeof scope; url?: string; error?: string }>();
  const state = loaded?.scope === scope ? loaded : undefined;
  const [retry, refresh] = useState<{ scope: typeof scope; count: number }>();
  const count = retry?.scope === scope ? retry.count : 0;
  const expired = useRef(onExpired);
  useEffect(() => {
    expired.current = onExpired;
  });
  useEffect(() => {
    let alive = true;
    let local: string | undefined;
    void gateway
      .referenceUrl?.(id, count > 0)
      .then((result) => {
        if (!alive) return;
        if (result.expired) {
          set({ scope, error: '已过期' });
          expired.current?.();
        } else {
          const file = result.url && gateway instanceof HttpCommerceGateway && gateway.localReference(id, result.url);
          if (file && typeof URL.createObjectURL === 'function') {
            try { local = URL.createObjectURL(file); } catch { /* Use the verified remote URL. */ }
          }
          set({ scope, url: local ?? result.url });
        }
      })
      .catch(() => {
        if (alive) set({ scope, error: '预览失败' });
      });
    return () => {
      alive = false;
      if (local) URL.revokeObjectURL(local);
    };
  }, [gateway, id, count, scope]);
  if (!state?.url)
    return (
      <span className={className ?? s.thumb}>
        {!passive && state?.error === '预览失败' ? (
          <button type="button" className={s.link} onClick={() => refresh({ scope, count: count + 1 })}>
            重试预览
          </button>
        ) : (
          state?.error || '加载中'
        )}
      </span>
    );
  // Private signed URLs are refreshed at the source. Never cache them in an image optimizer.
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      className={className ?? s.thumb}
      src={state.url}
      alt={name}
      onLoad={
        onDimensions
          ? (e) => onDimensions(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight, e.currentTarget)
          : undefined
      }
      onError={() => {
        if (!count) {
          set(undefined);
          refresh({ scope, count: 1 });
        } else set({ scope, error: '预览失败' });
      }}
    />
  );
}

export function Pictures({
  form,
  uploads,
  role,
  title,
  hint,
  compact = false,
  focusFabric,
  detailOnly,
  sleevePhoto,
  rearPhoto,
  bottom,
}: {
  form: Form;
  uploads: Uploads;
  role: Photo['role'];
  title: string;
  hint?: string;
  compact?: boolean;
  focusFabric?: (id: string) => void;
  detailOnly?: boolean;
  sleevePhoto?: string;
  rearPhoto?: string;
  bottom?: boolean;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const replace = useRef<string | undefined>(undefined);
  const [preview, showPreview] = useState<Photo>();
  const [selected, select] = useState(0);
  const list = form.photos.filter((p) => p.role === role);
  const index = Math.max(0, Math.min(selected, list.length - 1));
  const current = list[index];
  const linked = current?.id && list.some((p) => p.extract?.id === current.id);
  const sideHintId = useId();
  const labelView =
    role === 'product' && form.tool === 'apparel-catalog' && !form.apparel.legacyCamera && !current?.error;
  const canMark = labelView && garmentVersion(form) >= 18 && !current?.extract;
  const wearing = canMark && (current?.onBody || current?.garmentView === 'worn');
  const canFace = labelView && garmentVersion(form) >= 12;
  const plainSide = canFace && current?.garmentView === 'side' && !current.sideFacing && !current.extract;
  const multiple = list.length > 1;
  const queued = list.filter((p) => !p.id && !p.error).length;
  const otherError = list.findIndex((p, i) => i !== index && !!p.error);
  function move(to: number) {
    uploads.move(role, index, to);
    select(to);
    requestAnimationFrame(() =>
      selectedButton.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }),
    );
  }
  const limit = uploadLimit(form, role);
  const main = role === 'product' && form.tool === 'product-set';
  const logo = role === 'logo';
  const source = form.tool === 'clone' && role === 'style';
  const strip = multiple && (source || form.tool === 'apparel-catalog' || form.tool === 'detail');
  const selectedButton = useRef<HTMLButtonElement>(null);
  function open(key?: string) {
    replace.current = key;
    if (!picker.current) return;
    picker.current.multiple = !key && limit > 1;
    picker.current.click();
  }
  const canAdd = countRole(form, role) < limit;
  const stateLabel = (p: Photo) => (p.error ? '需重传' : p.id ? '' : '上传中');
  const previewOf = (p: Photo, i: number) => (
    <span className={s.photo}>
      {p.id && !p.error ? (
        <Reference
          key={p.id}
          id={p.id}
          name={p.name}
          passive={multiple}
          gateway={uploads.gateway}
          onExpired={() => uploads.setPhoto(p.key, { error: '原图已过期，请重新上传。' })}
        />
      ) : (
        <span className={s.thumb} data-error={!!p.error}>
          {stateLabel(p)}
        </span>
      )}
      {main && i === 0 && <span>主图</span>}
    </span>
  );
  return (
    <div
      className={s.group}
      data-upload={role}
      data-strip={strip || undefined}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (!e.currentTarget.closest('fieldset:disabled'))
          uploads.choose(role, Array.from(e.dataTransfer.files));
      }}
    >
      <div className={s.between}>
        <b>{title}</b>
        {logo && !list.length ? (
          <button type="button" className={s.secondary} disabled={!canAdd} onClick={() => open()}>
            <Plus size={14} />
            添加 Logo
          </button>
        ) : (
          <small>
            {hint ?? '已上传 ' + list.filter((p) => p.id && !p.error).length + ' / ' + limit + ' 张'}
          </small>
        )}
      </div>
      <input
        hidden
        type="file"
        ref={picker}
        aria-label={'上传' + title}
        accept={logo ? 'image/png' : 'image/jpeg,image/png,image/webp'}
        multiple={limit > 1}
        onChange={(e) => {
          uploads.choose(role, Array.from(e.target.files ?? []), replace.current);
          replace.current = undefined;
          e.target.value = '';
        }}
      />
      {!list.length && !logo && (
        <button
          type="button"
          className={s.drop}
          data-compact={compact}
          onClick={() => open()}
          disabled={!canAdd}
        >
          <ImagePlus size={23} />
          <span>
            上传{title}
            <small>
              {form.tool === 'apparel-catalog' && role === 'product'
                ? '点击或拖入 JPG、PNG、WebP，单张最多 32 MB'
                : '点击或拖入 JPG、PNG、WebP，每张不超过 10 MB'}
            </small>
          </span>
        </button>
      )}
      {current && (
        <div className={s.uploads} data-failed={!!current.error}>
          {multiple && (
            <div className={s.thumbnails} role="group" aria-label={title + '顺序'}>
              {list.map((photo, i) => (
                <button
                  type="button"
                  key={photo.key}
                  className={s.pickPhoto}
                  ref={index === i ? selectedButton : undefined}
                  aria-pressed={index === i}
                  data-adjust-price={(source && index === i) || undefined}
                  title={photo.name}
                  aria-label={[
                    stateLabel(photo),
                    main && i === 0 && '主图',
                    '选择第 ' + (i + 1) + ' 张' + title,
                    photo.name,
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  onClick={() => select(i)}
                >
                  {previewOf(photo, i)}
                </button>
              ))}
              {canAdd && (
                <button
                  type="button"
                  className={s.addPhoto}
                  onClick={() => open()}
                  aria-label={'添加' + title}
                >
                  <Plus size={16} />
                  添加
                </button>
              )}
            </div>
          )}
          <div className={s.uploadRow}>
            {!multiple && previewOf(current, 0)}
            <div className={s.grow}>
              <strong aria-live="polite" className={s.filename} title={current.name}>
                {multiple && '第 ' + (index + 1) + ' 张 · '}
                {current.name}
              </strong>
              {!multiple && !current.error && role === 'product' && form.tool !== 'apparel-catalog' && (
                <small>
                  {form.tool === 'clone'
                    ? '用这张商品图替换参考图中的主体'
                    : 'JPG / PNG / WebP · 每张不超过 10 MB'}
                </small>
              )}
              {current.error && (
                <p className={s.error} role="alert">
                  {current.error}
                </p>
              )}
              <div className={s.imageActions}>
                {current.error && uploads.canRetry(current.key) && (
                  <button type="button" className={s.link} onClick={() => uploads.retry(current)}>
                    重试这张
                  </button>
                )}
                {main && (index > 0 || current.bindTo) && current.purpose !== 'excluded' && (
                  <button type="button" className={s.link} onClick={() => uploads.promote(current.key)}>
                    设为主图
                  </button>
                )}
                <button
                  type="button"
                  className={s.link}
                  aria-label={'更换' + current.name}
                  data-adjust-price={(source && !multiple) || undefined}
                  onClick={() => open(current.key)}
                >
                  <RefreshCw size={13} />
                  更换
                </button>
                {current.id && !current.error && (
                  <button type="button" className={s.link} onClick={() => showPreview(current)}>
                    预览
                  </button>
                )}
                {!multiple && canAdd && (
                  <button type="button" className={s.link} onClick={() => open()} aria-label={'添加' + title}>
                    <Plus size={14} />
                    添加
                  </button>
                )}
                <button
                  type="button"
                  className={s.icon}
                  aria-label={'删除' + current.name}
                  onClick={() => {
                    uploads.remove(current.key);
                    select(Math.max(0, Math.min(index, list.length - 2)));
                  }}
                >
                  <Trash2 size={15} />
                </button>
                {multiple && (
                  <span className={s.arrows}>
                    <button
                      type="button"
                      className={s.icon}
                      disabled={!index}
                      aria-label={'左移' + current.name}
                      onClick={() => move(index - 1)}
                    >
                      <ArrowLeft size={15} />
                    </button>
                    <button
                      type="button"
                      className={s.icon}
                      disabled={index === list.length - 1}
                      aria-label={'右移' + current.name}
                      onClick={() => move(index + 1)}
                    >
                      <ArrowRight size={15} />
                    </button>
                  </span>
                )}
              </div>
            </div>
          </div>
          {labelView && (
            <label className={s.inlineChoice}>
              <span>第 {index + 1} 张视图</span>
              <select
                aria-label={`第 ${index + 1} 张服装照片的视图`}
                aria-describedby={plainSide ? sideHintId : undefined}
                value={
                  current.garmentView === 'side' && current.sideFacing && canFace
                    ? 'side-' + current.sideFacing
                    : (current.garmentView ?? 'auto')
                }
                disabled={!!current.extract}
                onChange={(e) => {
                  const value = e.target.value;
                  const sideFacing =
                    value === 'side-back' ? 'back' : value === 'side-front' ? 'front' : undefined;
                  const view = sideFacing ? 'side' : garmentViewSchema.parse(value);
                  uploads.setPhoto(current.key, {
                    garmentView: view,
                    sideFacing,
                    wornDetails: undefined,
                    onBody:
                      wearing && (view === 'front' || view === 'back' || view === 'side') ? true : undefined,
                    detailState: view === 'detail' ? undefined : current.detailState,
                  });
                }}
              >
                {garmentViewSchema.options.map((view) => (
                  <option key={view} value={view} disabled={!!linked && view === 'detail'}>
                    {garmentViews[view]}
                  </option>
                ))}
                {canFace && (
                  <optgroup label="侧面朝向">
                    <option value="side-front">侧前方</option>
                    <option value="side-back">侧后方</option>
                  </optgroup>
                )}
              </select>
            </label>
          )}
          {plainSide && (
            <small id={sideHintId} role="status">
              主要露出前襟或前袋，选“侧前方”。主要露出后片或后袋，选“侧后方”。拿不准时保留“侧面”，出图后核对方向。
            </small>
          )}
          {canMark && current.garmentView !== 'detail' && (
            <>
              <label className={s.inline}>
                <input
                  className={s.check}
                  type="checkbox"
                  checked={!!wearing}
                  aria-label={`第 ${index + 1} 张是穿搭照`}
                  onChange={(e) => {
                    const view = current.garmentView ?? 'auto';
                    const known = view === 'side' || view === 'front' || view === 'back';
                    uploads.setPhoto(current.key, {
                      garmentView: known ? view : e.target.checked ? 'worn' : 'auto',
                      onBody: known && e.target.checked ? true : undefined,
                      wornDetails: undefined,
                    });
                  }}
                />
                穿搭照
              </label>
              <label className={s.inlineChoice}>
                <span>印花与结构</span>
                <select
                  aria-label={`第 ${index + 1} 张的印花与结构`}
                  value={current.detailState ?? ''}
                  onChange={(e) =>
                    uploads.setPhoto(current.key, {
                      detailState: e.target.value
                        ? garmentDetailStateSchema.parse(e.target.value)
                        : undefined,
                    })
                  }
                >
                  <option value="">未标注</option>
                  {garmentVersion(form) >= 19 && (
                    <option value="clear" disabled={hiddenCuff(current.wornDetails)}>关键结构完整可见</option>
                  )}
                  <option value="print">印花完整可见</option>
                  {garmentVersion(form) >= 20 && (
                    <option value="complete" disabled={hiddenCuff(current.wornDetails)}>印花和关键结构均完整</option>
                  )}
                  <option value="partial-print">印花被挡或出框</option>
                  <option value="missing">关键结构看不清</option>
                </select>
              </label>
              {garmentVersion(form) >= 24 && (
                <WornFields
                  key={`${current.key}:${current.id ?? ''}:${current.garmentView ?? ''}`}
                  allowBothTucked={!!rearPhoto && current.id === rearPhoto}
                  allowFrontMarks={
                    garmentVersion(form) >= 30 && (!bottom || hasFrontMarks(current.wornDetails))
                  }
                  suggestSleeves={!!sleevePhoto && current.id === sleevePhoto}
                  photo={current}
                  number={index + 1}
                  onChange={(wornDetails) => uploads.setPhoto(current.key, { wornDetails })}
                />
              )}
              {wearing && current.garmentView === 'worn' && (
                <small>能确定穿搭朝向时，可在视图中选正面、背面或侧向。拿不准时保留上身参考。</small>
              )}
              {garmentVersion(form) >= 19 && !current.detailState && wearing && (
                <small>请核对领口、袖口、下摆和字样。被头发、包带或首饰遮住时，请标出缺失并补同面全貌。</small>
              )}
              {garmentVersion(form) >= 20 && current.detailState === 'print' && wearing && (
                <small>
                  {sleevePhoto && current.id === sleevePhoto && current.garmentView === 'back'
                    ? '此项仅确认印花。弯肘遮住袖口可在穿搭细节中标明。袖身或下摆被画面裁掉时，请换同一面的完整实拍。'
                    : '此项仅确认印花。袖口或下摆没拍全时，请先换用同一面的完整实拍。'}
                </small>
              )}
              {(current.detailState === 'print' || current.detailState === 'complete') && (
                <small>可框选完整图案补充实拍细节。生成会重绘，印花须与原片逐处比对。</small>
              )}
            </>
          )}
          {current.extract && (
            <small>
              实拍局部，取自图 {list.findIndex((p) => p.id === current.extract?.id) + 1}，随原图一起移除。
            </small>
          )}
          {linked && <small>删除或替换这张图时，会同时移除从它提取的局部。</small>}
          {focusFabric && current.id && !current.error && (
            <button type="button" className={s.link} onClick={() => focusFabric(current.id!)}>
              {detailOnly
                ? '补充实拍细节'
                : form.apparel.fabricFocus?.id === current.id
                  ? '调整微距选区'
                  : '框选微距位置'}
            </button>
          )}
          {queued > 0 && (
            <small role="status">
              正在上传 {Math.min(2, queued)} 张{queued > 2 ? '，另有 ' + (queued - 2) + ' 张排队' : ''}
              。可删除以取消。
            </small>
          )}
          {otherError >= 0 && (
            <button type="button" className={s.link} onClick={() => select(otherError)}>
              第 {otherError + 1} 张上传失败，查看原因
            </button>
          )}
        </div>
      )}
      {logo && (
        <small>仅作品牌参考，占 1 个上传名额。{!canAdd && !list.length && '请先移除一张服装照片。'}</small>
      )}
      {preview?.id && (
        <Modal title={preview.name} onClose={() => showPreview(undefined)}>
          <Reference gateway={uploads.gateway} name={preview.name} id={preview.id} className={s.preview} />
        </Modal>
      )}
    </div>
  );
}

export function Card({
  title,
  children,
  actions,
  foot,
}: {
  title: string;
  children: ReactNode;
  actions?: ReactNode;
  foot?: ReactNode;
}) {
  return (
    <section className={s.panel}>
      <div className={s.panelTitle}>
        <h2>{title}</h2>
        {actions}
      </div>
      {children}
      {foot && <div className={s.panelFoot}>{foot}</div>}
    </section>
  );
}
export function EditInstruction({
  title,
  value,
  onChange,
  close,
  sample,
}: {
  title: string;
  value: string;
  onChange: (val: string) => void;
  close: () => void;
  sample?: ReactNode;
}) {
  const [edit, set] = useState(value);
  return (
    <Modal title={title + ' · 本张要求'} onClose={close}>
      {sample}
      <div className={s.between}>
        <b>本张画面要求</b>
        <small>{edit.length} / 2000</small>
      </div>
      <textarea
        aria-label="本张要求"
        rows={4}
        maxLength={2000}
        placeholder="补充拍摄角度、光线或构图要求，仅对这张图生效。"
        value={edit}
        onChange={(e) => set(e.target.value)}
      />
      <small>只影响当前这张图，其他要求保持不变。</small>
      <div className={s.row}>
        <button type="button" className={s.link} onClick={() => set('')}>
          恢复默认
        </button>
        <span className={s.grow} />
        <button type="button" className={s.secondary} onClick={close}>
          取消
        </button>
        <button
          type="button"
          className={s.primary}
          onClick={() => {
            onChange(edit);
            close();
          }}
        >
          <Check size={17} />
          保存要求
        </button>
      </div>
    </Modal>
  );
}
