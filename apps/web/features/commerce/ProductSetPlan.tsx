'use client';

import { useRef, useState } from 'react';
import {
  ArrowRight, ChevronDown, ChevronLeft, Download, FileArchive, ImagePlus, Info, Pencil, Plus,
  RefreshCw, RotateCcw, ShieldCheck, SlidersHorizontal, X,
} from 'lucide-react';
import { MAX_PRODUCT_REFERENCES, PRODUCT_SET_SHOTS, type CommerceGateway, type ProviderCapability, type SetGenerationSettings, type UploadReference } from '@zimage/domain';
import { ContentDialog } from '@/features/controls/NativeControls';
import { ReferenceThumbnail } from './ReferenceThumbnail';
import { imageTypes, ProductSetStart, ShotExample, useSetPrice } from './ProductSetStart';
import { productNameFromFile, type ListingDraft } from './product-set-draft';
import styles from './product-set.module.css';

type Props = {
  value: ListingDraft;
  update: (next: ListingDraft) => void;
  references: UploadReference[];
  onFiles: (files: FileList, replaceIndex?: number) => void;
  remove: (index: number) => void;
  description?: string;
  describe: (description: string | undefined) => void;
  gateway?: CommerceGateway;
  settings: SetGenerationSettings;
  setSettings: (settings: SetGenerationSettings) => void;
  capabilities: ProviderCapability[];
  onSubmit: (auto: boolean) => void;
  onAdvanced: () => void;
  onClose: () => void;
  busy: boolean;
  busyText?: string;
  recovering: boolean;
  error?: string;
};

export default function ProductSetPlan({
  value, update, references, onFiles, remove, description, describe, gateway, settings,
  setSettings, capabilities, onSubmit, onAdvanced, onClose, busy, busyText, recovering, error,
}: Props) {
  const picker = useRef<HTMLInputElement>(null);
  const replacement = useRef<number | undefined>(undefined);
  const [preview, setPreview] = useState(0);
  const [editing, setEditing] = useState<number>();
  const [edit, setEdit] = useState('');
  const index = Math.min(preview, references.length - 1);
  const current = references[index];
  const price = useSetPrice(settings, value.size);
  const models = capabilities.flatMap(provider => provider.models.map(model => ({ ...model, provider: provider.provider })));
  const selected = models.find(model => model.id === settings.model && model.provider === settings.provider);
  const suggested = productNameFromFile(references[0]?.name);
  const text = description ?? suggested;
  const frozen = busy || recovering;
  const blocked = busy || (!recovering && (!selected || !!price.warning || !current ||
    references.some(item => item.status !== 'ready') || references.length > MAX_PRODUCT_REFERENCES));
  const edited = value.edits.slice(0, value.size).filter(Boolean).length;
  const shot = editing === undefined ? undefined : PRODUCT_SET_SHOTS[editing];
  function pick(replace?: number) {
    replacement.current = replace;
    if (picker.current) {
      picker.current.multiple = replace === undefined;
      picker.current.click();
    }
  }
  function applyEdit(instruction: string) {
    if (editing === undefined) return;
    const edits = [...value.edits];
    if (edits[editing] !== instruction) {
      edits[editing] = instruction;
      update({ ...value, edits });
    }
    setEditing(undefined);
  }

  if (!current && !recovering) {
    return <ProductSetStart onFiles={onFiles} settings={settings} onAdvanced={onAdvanced} busy={busy} error={error} />;
  }
  return <div className={`${styles.set} ${styles.editor}`}>
    <aside className={`${styles.panel} ${styles.source}`} aria-label="商品与生成规格">
      <div className={styles.heading}><h2>商品原图</h2><span>{references.length} / 6 张</span></div>
      <input hidden ref={picker} type="file" accept={imageTypes} aria-label="添加或更换原图" onChange={event => {
        const files = event.target.files;
        if (!files?.length) return;
        onFiles(files, replacement.current);
        event.target.value = '';
      }} />
      {current && <>
        <div className={styles.mainRef}><ReferenceThumbnail reference={current} gateway={gateway} className={styles.thumb} /></div>
        <div className={styles.filename}><span title={current.name}>{current.name}</span>
          <button type="button" className={styles.link} disabled={frozen} onClick={() => pick(index)}><RefreshCw size={14} />更换</button>
        </div>
        <div className={styles.sources}>
          {references.map((ref, i) => <button key={ref.previewUrl ?? ref.id ?? i} type="button" disabled={frozen}
            aria-label={`原图 ${i + 1}`} aria-pressed={i === index} onClick={() => setPreview(i)}>
            <ImagePlus size={13} />{i + 1}</button>)}
          {references.length < MAX_PRODUCT_REFERENCES && <button type="button" disabled={frozen} onClick={() => pick()} aria-label="添加同款商品图"><Plus size={16} /></button>}
          <button type="button" disabled={frozen} aria-label="移除当前原图" onClick={() => {
            remove(index); setPreview(0);
            if (references.length === 1) describe(undefined);
          }}><X size={16} /></button>
        </div>
      </>}
      <label className={styles.description}>商品描述
        <textarea maxLength={1000} disabled={frozen} value={text} rows={3}
          placeholder="选填，例如赤陶橙头戴式耳机，米白色耳垫" onChange={e => describe(e.target.value)} />
      </label>
      {!text.trim() ? <small>可留空，直接按原图生成。</small> :
        description === undefined && <small>根据文件名填写，可直接修改。</small>}
      <div className={styles.spec}>
        <div className={styles.heading}><h2>生成规格</h2><span>{settings.resolution}</span></div>
        <label>画面比例<select disabled={frozen} value={settings.aspectRatio} onChange={e =>
          setSettings({ ...settings, aspectRatio: e.target.value as SetGenerationSettings['aspectRatio'] })}>
          {selected?.aspectRatios.map(ratio => <option key={ratio}>{ratio}</option>)}</select></label>
        <label>图片模型<select disabled={frozen} value={selected?.id ?? ''} onChange={e => {
          const model = models.find(item => item.id === e.target.value);
          if (model) setSettings({ provider: model.provider, model: model.id,
            aspectRatio: model.aspectRatios.includes(settings.aspectRatio) ? settings.aspectRatio : model.aspectRatios[0]!,
            resolution: model.resolutions[0]! });
        }}>
          {!selected && <option value="">请选择模型</option>}
          {models.map(model => <option key={model.id} value={model.id}>{model.label}</option>)}
        </select></label>
      </div>
      <p className={styles.tip}><ShieldCheck size={16} />以第一张原图为准，其他图补充细节。</p>
      <button type="button" className={styles.link} disabled={frozen} onClick={onAdvanced}><SlidersHorizontal size={15} />高级设置</button>
    </aside>
    <section className={styles.planning}>
      <div className={styles.planHead}>
        <div>
          <div className={styles.title}><h2>分图方案</h2><span className={styles.tag}>{edited ? `已调整 ${edited} 张` : '推荐方案'}</span></div>
          <p>下方为构图示例，点击图片可修改单张要求。生成时只使用你的原图。</p>
        </div>
        <div className={styles.segment} role="group" aria-label="套图张数">
          {([3, 5] as const).map(size => <button key={size} type="button" disabled={frozen} aria-pressed={size === value.size}
            onClick={() => update({ ...value, size })}>{size === 3 ? '精简' : '上架'} {size} 张</button>)}
        </div>
      </div>
      <div className={styles.tiles} data-count={value.size}>
        {PRODUCT_SET_SHOTS.slice(0, value.size).map((item, i) =>
          <button key={item.role} className={styles.tile} type="button" disabled={frozen}
            aria-label={`修改第 ${i + 1} 张 · ${item.role}`} onClick={() => { setEdit(value.edits[i] || item.caption); setEditing(i); }}>
            <span className={styles.shot}><ShotExample index={i} />
              <span className={styles.num}>0{i + 1}</span>
              {value.edits[i] && <span className={styles.edited}>已修改</span>}
            </span>
            <span className={styles.tileText}><strong>{item.role}<Pencil size={15} /></strong>
              <span title={value.edits[i] || item.caption}>{value.edits[i] || item.caption}</span>
            </span>
          </button>)}
      </div>
      <div className={styles.confirm}>
        {(error || price.warning) && <p role="alert" className={styles.warning}>{error || price.warning}
          {price.warning && <button type="button" className={styles.link} disabled={busy} onClick={price.refresh}>刷新报价</button>}</p>}
        {recovering && !busy && <p role="status"><Info size={15} /> 已保留原方案，请先恢复任务并核对状态。</p>}
        <div className={styles.cost}>
          <div><strong>{value.size} 张{price.total && ` · ${price.total} 积分`}</strong>
            <span>{price.unit && `${price.unit} 积分 / 张 · `}{settings.aspectRatio} · {settings.resolution}</span></div>
          <label className={styles.selectWrap}><FileArchive size={17} />ZIP · {value.format.toUpperCase()}<ChevronDown size={15} />
            <select value={value.format} disabled={frozen} aria-label="套图下载格式" onChange={e =>
              update({ ...value, format: e.target.value === 'png' ? 'png' : 'jpg' })}>
              <option value="jpg">JPG · 推荐</option><option value="png">PNG · 无损</option>
            </select></label>
        </div>
        <div className={styles.actions}>
          <button type="button" className={styles.link} onClick={onClose} disabled={frozen}><ChevronLeft size={15} />返回工作台</button>
          {!recovering && <button type="button" className={styles.secondary} disabled={blocked} onClick={() => onSubmit(false)}>仅生成</button>}
          <button type="button" className={styles.primary} disabled={blocked} onClick={() => onSubmit(true)}>
            {busy ? <span role="status">{busyText ?? '正在提交…'}</span> : recovering ? <>恢复任务<ArrowRight size={17} /></> : <><Download size={17} />确认生成并下载 {value.size} 张</>}
          </button>
        </div>
      </div>
    </section>
    <ContentDialog open={!!shot} title={`调整第 0${(editing ?? 0) + 1} 张 · ${shot?.role ?? ''}`} width={510}
      onClose={() => setEditing(undefined)} footer={<div className={`${styles.set} ${styles.actions}`}>
        <button type="button" className={styles.link} onClick={() => applyEdit('')}><RotateCcw size={15} />恢复默认</button>
        <button type="button" className={styles.secondary} onClick={() => setEditing(undefined)}>取消</button>
        <button type="button" className={styles.primary} onClick={() => applyEdit(edit.trim() === shot?.caption ? '' : edit.trim())}>保存修改</button>
      </div>}>
      <div className={styles.set}>
        <label className={styles.description}>本张画面要求
          <textarea autoFocus rows={5} value={edit} maxLength={500} onChange={e => setEdit(e.target.value)} /></label>
        <small>只影响本张的取景和背景，其他图片保持不变。</small>
      </div>
    </ContentDialog>
  </div>;
}
