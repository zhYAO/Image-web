'use client';

import { useEffect, useRef, useState } from 'react';
import {
  APPAREL_MODULES,
  APPAREL_SHOTS,
  GARMENT_PHOTO_VERSION,
  hasFrontMarks,
  filledSizeRows,
  garmentKindSchema,
  garmentHeroSchema,
  garmentSlotFrame,
  garmentViewLabel,
  garmentFocusLabel,
  garmentExtractKey,
  hasSizing,
  type ApparelModuleId,
  type ProductRegion,
} from '@zimage/domain';
import {
  Download,
  Info,
  Plus,
  X,
  Ruler,
  ScanSearch,
  Rotate3d,
  Shirt,
  PersonStanding,
  ZoomIn,
} from 'lucide-react';
import Image from '../PublicExampleImage';
import {
  Arrows,
  Card,
  Description,
  EditInstruction,
  Pictures,
  Ratios,
  Reference,
  type EditorFields,
} from './Fields';
import { GarmentDetailActions } from './GarmentDetailActions';
import { garmentVersion, sizePhotoId, moved, type Form } from './draft';
import { selectedApparel } from './plans';
import { messageOf, uploadLimit } from './uploads';
import { originalBlob, renderSize, saveFile } from './sizing';
import { SubjectRegion } from './SubjectRegion';
import { Modal, Notice } from './Shell';
import { numberOf } from './tools';
import s from './workbench.module.css';

type Apparel = Form['apparel'];
type Update = (patch: Partial<Apparel>) => void;

function Table({ values, update }: { values: Apparel; update: Update }) {
  const { sizeColumns: columns, sizeRows: rows } = values;
  const [edit, setEdit] = useState(false);
  const patch = (key: string, upd: Partial<Apparel['sizeColumns'][number]>) =>
    update({ sizeColumns: columns.map((c) => (c.key === key ? { ...c, ...upd } : c)) });
  function remove(key: string) {
    update({
      sizeColumns: columns.filter((c) => c.key !== key),
      sizeRows: rows.map((row) => {
        const next = { ...row };
        delete next[key];
        return next;
      }),
    });
  }
  return (
    <div className={s.group}>
      <div className={s.between}>
        <small>只显示已填写的行、列和单位</small>
        <button type="button" className={s.link} onClick={() => setEdit(!edit)}>
          {edit ? '完成编辑' : '自定义列'}
        </button>
      </div>
      {edit && (
        <div className={s.group}>
          {columns.map(({ label, key, unit }, i) => (
            <div key={key} className={s.between}>
              <input
                className={s.grow}
                aria-label={'第' + (i + 1) + '列名称'}
                maxLength={32}
                value={label}
                placeholder="列名"
                onChange={(e) => patch(key, { label: e.target.value })}
              />
              <input
                className={s.grow}
                aria-label={'第' + (i + 1) + '列单位'}
                maxLength={12}
                value={unit ?? ''}
                placeholder="单位（可选）"
                onChange={(e) => patch(key, { unit: e.target.value })}
              />
              <button
                type="button"
                className={s.icon}
                disabled={columns.length <= 1}
                aria-label={'删除列' + label}
                onClick={() => remove(key)}
              >
                <X size={15} />
              </button>
            </div>
          ))}
          <button
            className={s.secondary}
            type="button"
            disabled={columns.length >= 12}
            onClick={() =>
              update({
                sizeColumns: [...columns, { key: 's' + crypto.randomUUID(), label: '新列', unit: '' }],
              })
            }
          >
            <Plus size={15} />
            添加列
          </button>
        </div>
      )}
      <div className={s.tableScroll}>
        <table className={s.sizeTable}>
          <thead>
            <tr>
              {columns.map((c) => (
                <th key={c.key}>
                  {c.label}
                  {c.unit && <small>{c.unit}</small>}
                </th>
              ))}
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i}>
                {columns.map(({ key, label }) => (
                  <td key={key}>
                    <input
                      aria-label={'第' + (i + 1) + '行' + label}
                      maxLength={64}
                      value={row[key] ?? ''}
                      onChange={(e) =>
                        update({
                          sizeRows: rows.map((r, j) => (i === j ? { ...r, [key]: e.target.value } : r)),
                        })
                      }
                    />
                  </td>
                ))}
                <td>
                  <button
                    className={s.link}
                    type="button"
                    aria-label={'删除第' + (i + 1) + '行'}
                    onClick={() => update({ sizeRows: rows.filter((_, j) => i !== j) })}
                  >
                    删除行
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button
        type="button"
        className={s.secondary}
        disabled={rows.length >= 40}
        onClick={() => update({ sizeRows: [...rows, {}] })}
      >
        <Plus size={16} />
        添加尺码行
      </button>
    </div>
  );
}

export function SizePreview({
  photo,
  form,
  uploads,
  close,
}: { photo?: string; close: () => void } & Pick<EditorFields, 'form' | 'uploads'>) {
  const [image, setImage] = useState<{ blob: Blob; url: string }>();
  const [error, setError] = useState('');
  const [attempt, retry] = useState(0);
  const gateway = uploads.gateway;
  useEffect(() => {
    let live = true,
      url = '';
    async function preview() {
      if (!photo) throw Error('请先上传服装照片。');
      const blob = await renderSize(form.apparel, await originalBlob(gateway, photo));
      if (live) {
        url = URL.createObjectURL(blob);
        setImage({ blob, url });
      }
    }
    void preview().catch((e) => {
      if (live) setError(messageOf(e, '排版失败，请重试。'));
    });
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [form.apparel, photo, gateway, attempt]);
  return (
    <Modal title="尺码信息图预览" onClose={close}>
      {image ? (
        <div className={s.sizePreview}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img alt="尺码与面料信息" src={image.url} />
        </div>
      ) : error ? (
        <Notice
          level="danger"
          text={error}
          retry={() => {
            setError('');
            retry(attempt + 1);
          }}
        />
      ) : (
        <p>正在排版…</p>
      )}
      <div className={s.between}>
        <small>按填写内容排版 · 0 积分</small>
        <button
          className={s.primary}
          type="button"
          disabled={!image}
          onClick={() => {
            if (image) saveFile(image.blob, '尺码与面料信息.png');
          }}
        >
          <Download size={16} />
          免费导出尺码信息图
        </button>
      </div>
    </Modal>
  );
}

const icons = { hero: Shirt, angles: Rotate3d, fabric: ScanSearch, outfit: PersonStanding, size: Ruler };
const photos = { hero: 'main-1', angles: 'main-2', fabric: 'detail-04', outfit: 'main-3', size: 'detail-07' };
export function ApparelEditor({ form, change, uploads, unit, plan }: EditorFields) {
  const { apparel } = form;
  const [edit, open] = useState<ApparelModuleId>();
  const [source, setSource] = useState<ApparelModuleId>();
  const [focusId, selectFocus] = useState<string>();
  const area = apparel.fabricFocus;
  const focusPhoto = focusId && form.photos.find((p) => p.id === focusId && p.role === 'product' && !p.error);
  const hasPhoto = !apparel.legacyCamera && form.photos.some((photo) => photo.role === 'product');
  // A detail from another photo or a previous box is not the active macro.
  function attachedTo(id: string, box: ProductRegion) {
    const key = garmentExtractKey({ id, box });
    return form.photos.find(
      (p) =>
        p.role === 'product' &&
        p.id &&
        !p.error &&
        p.purpose !== 'excluded' &&
        p.extract &&
        garmentExtractKey(p.extract) === key,
    );
  }
  const attached = area && attachedTo(area.id, area.box);
  const frameOf = (id: ApparelModuleId) => {
    const part = plan?.apparel?.modules.find((m) => m.id === id);
    const slotId = part?.kind === 'ai' ? part.slotId : undefined;
    const frame = garmentSlotFrame(
      plan?.apparel,
      plan?.slots.find((s) => s.id === slotId),
      plan?.brief.description,
      undefined,
      plan?.brief.facts,
    );
    const presentation = plan?.apparel?.presentation;
    const inputs = presentation?.inputs;
    const macro = id === 'fabric' && frame?.focus && presentation && presentation.version >= 8;
    const origin = frame && '图 ' + (frame.index + 1);
    if (macro && attached && inputs) {
      const index = frame.detailIndex;
      if (index >= 0 && inputs[index]?.id === attached.id) {
        const photo = '图 ' + (index + 1);
        return {
          frame,
          slotId,
          input: inputs[index],
          index,
          label: photo + ' · 实拍局部，取自' + origin,
          hint: '微距 · ' + photo + ' 局部，取自' + origin,
        };
      }
    }
    const index =
      id === 'size' ? plan?.brief.productReferenceIds.indexOf(sizePhotoId(form) ?? '') : frame?.index;
    const input = index === undefined ? undefined : inputs?.[index];
    const label = index !== undefined && input ? '图 ' + (index + 1) + ' · ' + garmentViewLabel(input) : '';
    const hint = frame && (macro ? '微距 · 仅标位置' : frame.title) + ' · ' + origin;
    return { frame, slotId, input, index, label, hint };
  };
  const preview = source && frameOf(source);
  const editing = edit && frameOf(edit);
  const table = useRef<HTMLDetailsElement>(null);
  const update: Update = (patch) => change((d) => ({ ...d, apparel: { ...d.apparel, ...patch } }));
  const selected = selectedApparel(form);
  const { frame: cover, input: coverInput } = frameOf('hero');
  const angle = frameOf('angles').frame;
  const caution = cover?.caution ?? angle?.caution;
  const degradations = [
    ...new Set(
      selected.flatMap((id) => {
        const note = frameOf(id).frame?.degraded;
        return note ? [note] : [];
      }),
    ),
  ];
  const excluded = [...new Set(selected.flatMap((id) => frameOf(id).frame?.layers?.labels ?? []))];
  const sameSetup =
    cover &&
    angle &&
    cover.index === angle.index &&
    !angle.oblique &&
    cover.support === angle.support &&
    (cover.support === 'hanger' || cover.support === 'flat' || cover.support === 'volume');
  const version = garmentVersion(form);
  const previousVersion = form.previousPlan?.apparel?.presentation?.version;
  const sleevePhoto =
    version >= 27 &&
    !form.previousPlan &&
    !form.taskId &&
    form.retouchMode === 'first' &&
    selected.includes('hero') &&
    plan?.apparel?.presentation?.inputs.length === 1 &&
    form.photos.filter((p) => p.role === 'product').length === 1 &&
    ((cover?.pose === 'front' &&
      (coverInput?.detailState === 'print' ||
        coverInput?.detailState === 'complete' ||
        (version >= 32 &&
          coverInput?.onBody &&
          coverInput.view === 'front' &&
          (!coverInput.detailState || coverInput.detailState === 'clear') &&
          cover.coat &&
          cover.kind === 'top' &&
          cover.support === 'volume' &&
          cover.wear?.traceCuffs &&
          !cover.locked &&
          !cover.layers &&
          !cover.motion &&
          !cover.problem))) ||
      (cover?.pose === 'rear' &&
        cover.support === 'volume' &&
        cover.kind !== 'bottom' &&
        !cover.sleeve &&
        coverInput?.detailState === 'print'))
      ? coverInput.id
      : undefined;
  const rearPhoto =
    version >= 29 &&
    cover?.pose === 'rear' &&
    cover.support === 'volume' &&
    cover.kind !== 'bottom' &&
    !cover.sleeve &&
    coverInput?.view === 'back' &&
    coverInput.onBody &&
    !coverInput.extract
      ? coverInput.id
      : undefined;
  const removeDetails = !!previousVersion && previousVersion < 8 && form.photos.some((p) => p.extract);
  const marked =
    !!previousVersion &&
    form.photos.some((p) =>
        (previousVersion < 18 && (p.onBody || p.detailState)) ||
        (previousVersion < 19 && p.detailState === 'clear') ||
        (previousVersion < 20 && p.detailState === 'complete') ||
        (previousVersion < 24 && !!p.wornDetails) ||
        (previousVersion < 30 && hasFrontMarks(p.wornDetails)),
    );
  const canFocus = selected.includes('fabric') && !apparel.legacyCamera && version >= 3;
  const canExtract = !apparel.legacyCamera && version >= 8;
  const sizing = hasSizing(apparel);
  const room = uploadLimit(form, 'product') - form.photos.filter((p) => p.role === 'product').length;
  function focusTable() {
    if (table.current) {
      table.current.open = true;
      table.current.scrollIntoView({ block: 'center' });
      table.current.querySelector('summary')?.focus();
    }
  }
  function toggle(id: ApparelModuleId) {
    if (!selected.includes(id) && id === 'size' && !sizing) {
      focusTable();
      return;
    }
    update({ selected: selected.includes(id) ? selected.filter((v) => v !== id) : [...selected, id] });
  }
  return (
    <>
      <Card title="服装资料">
        <Pictures
          title="服装照片"
          role="product"
          form={form}
          uploads={uploads}
          hint={'必填 · 还可上传 ' + room + ' 张'}
          focusFabric={canFocus || canExtract ? selectFocus : undefined}
          detailOnly={!canFocus}
          sleevePhoto={sleevePhoto}
          rearPhoto={rearPhoto}
          bottom={apparel.garment === 'bottom' || cover?.kind === 'bottom'}
          compact
        />
        {canFocus && area && (
          <div className={s.between}>
            <small>
              已框选图{' '}
              {form.photos.filter((p) => p.role === 'product').findIndex((p) => p.id === area.id) + 1} ·{' '}
              {garmentFocusLabel(area.box)}
              {canExtract && (attached ? ' · 已附选区实拍' : ' · 仅标位置，可能拍到框外。')}
              {version >= 16 &&
                attached &&
                '，微距只参考该局部' + (plan?.apparel?.logoReferenceId ? '和 Logo。' : '。')}
            </small>
            <button type="button" className={s.link} onClick={() => update({ fabricFocus: undefined })}>
              清除微距选区
            </button>
          </div>
        )}
        {(canFocus || canExtract) && focusPhoto && focusId && (
          <SubjectRegion
            key={focusId}
            fabric
            detailOnly={!canFocus}
            ratio={canFocus ? form.settings.aspectRatio : undefined}
            hasDetail={(box) => !!attachedTo(focusId, box)}
            actions={
              canExtract
                ? (box, size) => (
                    <GarmentDetailActions
                      key={form.id + garmentExtractKey({ id: focusId, box })}
                      id={focusId}
                      box={box}
                      size={size}
                      form={form}
                      uploads={uploads}
                      focus={canFocus}
                      room={room}
                      close={() => selectFocus(undefined)}
                    />
                  )
                : undefined
            }
            gateway={uploads.gateway}
            photo={{ ...focusPhoto, region: area?.id === focusId ? area.box : undefined }}
            canSplit={false}
            close={() => selectFocus(undefined)}
            save={(box) => {
              update({ fabricFocus: box ? { id: focusId, box } : undefined });
              selectFocus(undefined);
            }}
          />
        )}
        <small className={s.fileLimit}>
          照片与 Logo 合计最多 10 张。服装照不超过 32 MB、3600 万像素，超过 10 MB 会在本机等比缩小副本。Logo
          不超过 10 MB。
        </small>
        {apparel.legacyCamera ? (
          <div className={s.group}>
            <small>此任务沿用旧版机位。切换后按所选 AI 模块重新报价。</small>
            <button type="button" className={s.secondary} onClick={() => update({ legacyCamera: false })}>
              启用服装专用机位
            </button>
          </div>
        ) : (
          <small>
            同款同色放在一起。请标明背面、侧面和局部图。穿搭照请写清目标单品，需要核实的遮挡部位请补图。
          </small>
        )}
        {previousVersion && previousVersion < GARMENT_PHOTO_VERSION && !apparel.legacyCamera && (
          <div className={s.group}>
            <small>
              {apparel.latestCamera
                ? '新版会按实物安排机位，已选 AI 图将重新报价。' +
                  (removeDetails ? '恢复前请先移除新增的实拍局部。' : '') +
                  (marked ? '恢复旧版前请清除旧版不支持的穿搭、印花或结构标注（含穿搭细节）。' : '')
                : '此任务沿用原拍摄方式。升级后会重新安排机位，已选 AI 图将重新报价。'}
            </small>
            <button
              type="button"
              className={s.secondary}
              disabled={!!apparel.latestCamera && (removeDetails || marked)}
              onClick={() => update({ latestCamera: !apparel.latestCamera })}
            >
              {apparel.latestCamera ? '恢复原拍摄方式' : '升级拍摄方式'}
            </button>
          </div>
        )}
        <Pictures title="透明 PNG Logo（选填）" role="logo" form={form} uploads={uploads} />
        <div className={s.double}>
          <label className={s.group}>
            <b>商品名称</b>
            <input
              maxLength={160}
              placeholder="填写商品名"
              value={apparel.productName}
              onChange={(e) => update({ productName: e.target.value })}
            />
          </label>
          <label className={s.group}>
            <b>颜色（选填）</b>
            <input
              maxLength={80}
              placeholder="填写颜色"
              value={apparel.color}
              onChange={(e) => update({ color: e.target.value })}
            />
          </label>
        </div>
        {!apparel.legacyCamera && (
          <div className={s.double}>
            <label className={s.group}>
              <b>服装品类</b>
              <select
                aria-label="服装品类"
                value={apparel.garment ?? 'auto'}
                onChange={(e) => update({ garment: garmentKindSchema.parse(e.target.value) })}
              >
                <option value="auto">自动判断</option>
                <option value="top">上衣 / 短外套</option>
                <option value="bottom">裤装 / 半裙</option>
                <option value="dress">连衣裙 / 长款</option>
                <option value="set">成套服装</option>
              </select>
            </label>
            <label className={s.group}>
              <b>首屏展示方式</b>
              <select
                disabled={!selected.includes('hero')}
                aria-label="首屏展示方式"
                value={apparel.heroStyle ?? 'auto'}
                onChange={(e) => update({ heroStyle: garmentHeroSchema.parse(e.target.value) })}
              >
                <option value="auto">自动整理</option>
                <option value="flat">平铺俯拍</option>
                <option value="volume">隐形人台</option>
                <option value="hanger">衣架挂拍</option>
              </select>
            </label>
          </div>
        )}
        <Description form={form} change={change} />
        <details className={s.disclosure} ref={table}>
          <summary>
            尺码表（选填）<span>已填 {filledSizeRows(apparel).length} 行</span>
          </summary>
          <Table values={apparel} update={update} />
        </details>
        <details className={s.disclosure}>
          <summary>
            款号、面料与洗护<span>选填</span>
          </summary>
          <div className={s.group}>
            <label className={s.inlineChoice}>
              款号
              <input
                maxLength={80}
                placeholder="填写商品款号"
                value={apparel.sku ?? ''}
                onChange={(e) => update({ sku: e.target.value })}
              />
            </label>
            <label className={s.inlineChoice}>
              面料
              <textarea
                rows={2}
                maxLength={500}
                placeholder="填写成分或面料说明"
                value={apparel.fabric ?? ''}
                onChange={(e) => update({ fabric: e.target.value })}
              />
            </label>
            <label className={s.inlineChoice}>
              洗护
              <textarea
                rows={2}
                maxLength={500}
                placeholder="填写清洗和保养要求"
                value={apparel.care ?? ''}
                onChange={(e) => update({ care: e.target.value })}
              />
            </label>
            <small>只展示已填内容。填写尺码或面料后，可勾选免费信息图。</small>
          </div>
        </details>
        <Ratios form={form} change={change} />
      </Card>
      <Card
        title="详情模块方案"
        actions={<span className={s.tag}>已选 {selected.length} 个模块</span>}
        foot={
          <>
            <Info size={15} />
            尺码信息图免费，不占用 AI 生成名额。按模块顺序打包 ZIP 或合并长图。
          </>
        }
      >
        <p className={s.muted}>
          {plan?.apparel?.presentation
            ? '缩略图为拍摄依据，点击可核对原图。勾选需要的模块，用箭头调序。'
            : '独立勾选模块，使用上下箭头调序。选中项按当前顺序自动编号。'}
        </p>
        {caution && (
          <p className={s.muted} role="status">
            {caution}
          </p>
        )}
        {degradations.map((note) => (
          <p key={note} className={s.muted} role="status">
            {note}
          </p>
        ))}
        {excluded.length > 0 && (
          <p className={s.muted} role="status">
            按拍摄要求会分开处理{excluded.join('、')}
            和衣物。被挡住的领口、扣件或袋型可能画错，请补充无遮挡的实拍。
            {canExtract && room > 0 && excluded.includes('围巾或披肩') &&
              '框选衣料或扣位时，请避开围巾或披肩的边缘。'}
          </p>
        )}
        {sameSetup && (
          <p className={s.muted} role="status">
            首屏和版型两张都按图 {cover.index + 1}{' '}
            {cover.support === 'hanger' ? '挂拍' : cover.support === 'flat' ? '平铺' : '立体棚拍'}
            ，画面可能相似。可换首屏展示方式、补充其他视图或只选其中一张。
          </p>
        )}
        <div className={s.lines} role="group" aria-label="详情模块顺序">
          {apparel.order.map((id, i) => {
            const shot = APPAREL_SHOTS[id];
            const on = selected.includes(id);
            const render = id === 'size';
            const { frame, slotId, input, index, label, hint } = frameOf(id);
            const Icon = icons[id];
            return (
              <div key={id} className={s.line} data-active={on}>
                <div className={s.lineHead}>
                  <input
                    type="checkbox"
                    aria-label={shot.name}
                    data-adjust-price={on && !render}
                    checked={on}
                    onChange={() => toggle(id)}
                    disabled={render && !sizing && !on}
                  />
                  <span className={s.ordinal}>{on ? numberOf(selected.indexOf(id)) : '—'}</span>
                  {input && index !== undefined ? (
                    <button
                      type="button"
                      className={s.garmentSource}
                      aria-label={'查看' + shot.name + '的参考图 ' + (index + 1)}
                      title={label}
                      onClick={() => setSource(id)}
                    >
                      <Reference
                        key={input.id}
                        gateway={uploads.gateway}
                        id={input.id}
                        name={label}
                        passive
                        className={s.garmentThumb}
                      />
                      <ZoomIn size={16} aria-hidden="true" />
                    </button>
                  ) : hasPhoto ? (
                    <span className={s.garmentSource} aria-hidden="true">
                      <Icon size={22} />
                    </span>
                  ) : (
                    <Image
                      width={100}
                      height={116}
                      src={'/commerce/apparel-v2/' + photos[id] + '.webp'}
                      alt=""
                    />
                  )}
                  <div className={s.grow}>
                    <div className={s.row}>
                      <strong>{shot.name}</strong>
                      {render ? (
                        <span className={s.tag} data-level="success">
                          免费
                        </span>
                      ) : (
                        unit && <small>{unit} 积分/张</small>
                      )}
                    </div>
                    <span className={s.hint}>{hint || apparel.edits[id] || shot.caption}</span>
                    {frame && apparel.edits[id] && <span className={s.hint}>{apparel.edits[id]}</span>}
                  </div>
                  <button
                    type="button"
                    className={s.secondary}
                    onClick={() => (render && !sizing ? focusTable() : open(id))}
                  >
                    {render ? (!sizing ? '填写尺码或面料' : '预览') : '编辑'}
                  </button>
                  <Arrows
                    name={shot.name}
                    at={i}
                    length={APPAREL_MODULES.length}
                    move={(to) => update({ order: moved(apparel.order, i, to) })}
                  />
                </div>
                {frame && slotId && form.retained?.includes(slotId) && (
                  <label className={s.inline}>
                    <input
                      type="checkbox"
                      checked={form.forceSlots?.includes(slotId) ?? false}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        change((d) => ({
                          ...d,
                          forceSlots: checked
                            ? [...(d.forceSlots ?? []), slotId]
                            : (d.forceSlots ?? []).filter((v) => v !== slotId),
                        }));
                      }}
                    />
                    即使相同也重拍「{shot.name}」
                  </label>
                )}
              </div>
            );
          })}
        </div>
        {source && preview?.input && (
          <Modal
            title={APPAREL_SHOTS[source].name + ' · ' + preview.label}
            onClose={() => setSource(undefined)}
          >
            <Reference
              key={preview.input.id}
              gateway={uploads.gateway}
              id={preview.input.id}
              name={preview.label}
              className={s.preview}
            />
            {preview.frame && <p>拍摄计划 · {preview.frame.title}</p>}
          </Modal>
        )}
        {edit === 'size' ? (
          <SizePreview
            form={form}
            uploads={uploads}
            photo={sizePhotoId(form)}
            close={() => open(undefined)}
          />
        ) : (
          edit && (
            <EditInstruction
              title={APPAREL_SHOTS[edit].name}
              sample={
                <p>
                  {editing?.frame ? editing.label + ' · ' + editing.frame.title : APPAREL_SHOTS[edit].caption}
                </p>
              }
              value={apparel.edits[edit] ?? ''}
              onChange={(value) => update({ edits: { ...apparel.edits, [edit]: value } })}
              close={() => open(undefined)}
            />
          )
        )}
      </Card>
    </>
  );
}
