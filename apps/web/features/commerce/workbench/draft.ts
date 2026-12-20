import { z } from 'zod';
import {
  APPAREL_AI,
  APPAREL_MODULES,
  DETAIL_MODULES,
  commerceSettingsSchema,
  commerceSceneSchema,
  sizingSchema,
  commercePlanSchema,
  filledSizeRows,
  type CommercePlan,
  type CommerceTask,
  type ApparelModuleId,
} from '@zimage/domain';
import { packageRecoverySchema } from '@/gateways/commerce-package-gateway';
import type { SetMode } from '@/features/workspace/workspace-route';
import { tools, toolFor, type ToolId } from './tools';
import type { CommerceGenerationSettings } from '../commerce-presets';

export const photoSchema = z.object({
  key: z.uuid(),
  sourceScene: commerceSceneSchema.optional(),
  role: z.enum(['product', 'style', 'background', 'logo']),
  name: z.string(),
  id: z.uuid().optional(),
  error: z.string().optional(),
});
export type Photo = z.infer<typeof photoSchema>;
const moduleSchema = z.object({
  name: z.enum(DETAIL_MODULES),
  enabled: z.boolean(),
  mode: z.enum(['auto', 'exact', 'none']),
  text: z.string(),
});
export type DetailModule = z.infer<typeof moduleSchema>;
export const detailPreset = (count: number): DetailModule[] =>
  DETAIL_MODULES.slice(0, count).map((name) => ({ name, enabled: true, mode: 'auto', text: '' }));
const modes = z.enum(['listing', 'compact', 'custom']);
const edits = z.record(z.string(), z.string());
export const formSchema = z.object({
  id: z.uuid(),
  tool: z.enum(tools.map((t) => t.id)),
  settings: commerceSettingsSchema,
  sessionId: z.string().optional(),
  taskId: z.string().optional(),
  revision: z.number().optional(),
  uploadGroupId: z.uuid(),
  template: z.string(),
  photos: z.array(photoSchema),
  description: z.string(),
  notice: z.string().optional(),
  noticeLevel: z.enum(['success', 'warning']).optional(),
  reused: z.boolean().optional(),
  set: z.object({
    mode: modes,
    count: z.number().int().min(1).max(4),
    source: z.enum(['recommended', 'custom', 'background']),
    sceneIndex: z.number(),
    prompt: z.string(),
    edits: z.record(modes, z.array(z.string())),
  }),
  clone: z.object({
    mode: z.enum(['style', 'faithful']),
    common: z.string(),
    overrides: edits,
    url: z.string(),
  }),
  detail: z.object({
    advanced: z.boolean(),
    modules: z.array(moduleSchema),
    strategy: z.string(),
    package: z.boolean(),
  }),
  apparel: sizingSchema.extend({
    sizeColumns: z
      .array(z.object({ key: z.string(), label: z.string(), unit: z.string().optional() }))
      .max(12),
    productName: z.string(),
    color: z.string(),
    order: z.array(z.enum(APPAREL_MODULES)),
    selected: z.array(z.enum(APPAREL_MODULES)),
    edits,
  }),
});
export type Form = z.infer<typeof formSchema>;
export type Change = (next: Form | ((draft: Form) => Form)) => void;
export const recoverySchema = z.object({
  creation: z
    .object({
      requestId: z.uuid(),
      plan: commercePlanSchema,
      sessionId: z.string(),
      taskId: z.string().optional(),
      expectedRevision: z.number().optional(),
    })
    .optional(),
  packageRecovery: packageRecoverySchema.optional(),
  packagePending: z.enum(['plan', 'submit']).optional(),
  saved: z.object({ taskId: z.string(), sessionId: z.string(), revision: z.number() }).optional(),
});
export type Recovery = z.infer<typeof recoverySchema>;

export const idsFor = (form: Form, role: Photo['role']) =>
  form.photos.filter((p) => p.role === role).flatMap((p) => (p.id ? [p.id] : []));
export const usesPhoto = (form: Form, p: Photo) =>
  p.role !== 'background' || (form.set.mode === 'custom' && form.set.source === 'background');
export const moved = <T>(items: T[], index: number, next: number) => {
  if (next < 0 || next >= items.length || index < 0 || index >= items.length) return items;
  const result = items.slice();
  result.splice(next, 0, ...result.splice(index, 1));
  return result;
};
export function initialDraft(
  tool: ToolId,
  settings: CommerceGenerationSettings,
  mode: SetMode = 'listing',
): Form {
  const columns = ['尺码', '衣长', '胸围', '肩宽', '袖长', '体重推荐'].map((label, i) => ({
    label,
    key: 'c' + i,
    unit: i === 0 ? '' : i === 5 ? 'kg' : 'cm',
  }));
  return {
    id: crypto.randomUUID(),
    tool,
    uploadGroupId: crypto.randomUUID(),
    settings: { ...settings, aspectRatio: tool === 'apparel-catalog' ? '3:4' : settings.aspectRatio },
    photos: [],
    description: '',
    template: tool === 'detail' ? 'detail-hero' : 'soft-studio',
    set: {
      mode,
      count: 2,
      source: 'recommended',
      sceneIndex: 1,
      prompt: '',
      edits: { listing: [], compact: [], custom: [] },
    },
    clone: { mode: 'style', common: '', overrides: {}, url: '' },
    detail: { advanced: false, modules: detailPreset(4), strategy: '', package: false },
    apparel: {
      order: [...APPAREL_MODULES],
      selected: [...APPAREL_AI],
      edits: {},
      productName: '',
      color: '',
      sizeColumns: columns,
      sizeRows: [],
      sku: '',
      fabric: '',
      care: '',
    },
  };
}
export function refPhoto(id: string, role: Photo['role'], index = 0): Photo {
  return {
    id,
    key: id,
    role,
    name:
      { product: '商品原图', style: '参考图', background: '背景图', logo: 'Logo' }[role] + ' ' + (index + 1),
  };
}
/** Keep empty table rows editable in this tab, without inventing a task in the history. */
export function hasDraftContent(draft: Form) {
  if (draft.photos.length || draft.description.trim() || draft.taskId || draft.reused) return true;
  const { apparel, set, clone, detail } = draft;
  const anyText = (fields: (string | undefined)[]) => fields.some((field) => field?.trim());
  switch (draft.tool) {
    case 'apparel-catalog':
      return (
        filledSizeRows(apparel).length > 0 ||
        anyText([
          apparel.productName,
          apparel.color,
          apparel.sku,
          apparel.fabric,
          apparel.care,
          ...Object.values(apparel.edits),
        ])
      );
    case 'product-set':
      return anyText([set.prompt, ...Object.values(set.edits).flat()]);
    case 'clone':
      return anyText([clone.common, clone.url]);
    case 'detail':
      return anyText([detail.strategy, ...detail.modules.map((m) => m.text)]);
  }
}
export function titleFor(draft: Form) {
  const name = draft.tool === 'apparel-catalog' && draft.apparel.productName.trim();
  return (
    name ||
    draft.description
      .trim()
      .split(/[\n。！？，,]/)[0]
      ?.trim()
      .slice(0, 40) ||
    toolFor(draft.tool)!.title
  );
}

function loadSettings(plan: CommercePlan) {
  const { provider, model, aspectRatio, resolution } = plan.slots[0]!;
  return { provider, model, aspectRatio, resolution };
}

/** Reuse copies layout and structure only. Adjustment rehydrates the exact revision. */
export function fromTask(task: CommerceTask, action: 'adjust' | 'reuse', includeLogo = false): Form {
  const tool = toolFor(task.scene);
  if (!tool) throw Error('原工具已下线，请返回工具目录。');
  const adjust = action === 'adjust',
    { brief, editor, apparel } = task;
  const draft = initialDraft(
    tool.id,
    loadSettings(task),
    task.scene === 'product-main' ? 'custom' : task.slots.length === 3 ? 'compact' : 'listing',
  );
  draft.template = task.templateId;
  if (adjust) {
    draft.sessionId = task.sessionId;
    draft.taskId = task.id;
    draft.revision = task.revision;
    draft.description = brief.description ?? '';
    draft.photos = brief.productReferenceIds.map((id, i) => refPhoto(id, 'product', i));
    if (!apparel)
      draft.photos.push(
        ...brief.styleReferenceIds.map((id, i) =>
          refPhoto(id, task.scene === 'product-main' ? 'background' : 'style', i),
        ),
      );
  }
  if (tool.id === 'product-set') {
    const set = draft.set;
    if (adjust) set.edits[set.mode] = task.slots.map((s) => s.instruction);
    if (set.mode === 'custom') {
      set.count = task.slots.length;
      set.sceneIndex = editor?.sceneIndex ?? 1;
      if (adjust) {
        set.source = editor?.sceneSource ?? 'recommended';
        set.prompt = editor?.common ?? '';
      }
    }
  } else if (tool.id === 'clone') {
    draft.clone.mode = brief.cloneMode ?? 'style';
    if (adjust) {
      draft.clone.common = editor?.common ?? '';
      draft.clone.overrides =
        editor?.overrides ??
        Object.fromEntries(
          task.slots.flatMap((slot, i) =>
            slot.instruction && brief.styleReferenceIds[i]
              ? [[brief.styleReferenceIds[i], slot.instruction]]
              : [],
          ),
        );
    }
  } else if (tool.id === 'detail') {
    draft.detail.advanced = task.slots.some((slot) => slot.outputSpec === 'desktop');
    const modules = task.slots.filter((slot) => slot.outputSpec !== 'mobile' && slot.module);
    if (modules.length)
      draft.detail.modules = modules.map((s) => ({
        name: s.module!,
        enabled: true,
        mode: adjust ? (s.textMode ?? 'auto') : s.textMode === 'none' ? 'none' : 'auto',
        text: adjust ? s.exactText : '',
      }));
    if (adjust) draft.detail.strategy = brief.visualStrategy ?? '';
  } else if (apparel) {
    const order: ApparelModuleId[] = apparel.modules.map((m) => m.id);
    draft.apparel.order = [...order, ...APPAREL_MODULES.filter((m) => !order.includes(m))];
    draft.apparel.selected = order.filter((id) => adjust || id !== 'size');
    draft.apparel.sizeColumns = apparel.sizeColumns.map((c) => ({ ...c }));
    if (adjust) {
      Object.assign(draft.apparel, {
        sizeRows: apparel.sizeRows,
        productName: apparel.productName ?? '',
        color: apparel.color ?? '',
        sku: apparel.sku,
        fabric: apparel.fabric,
        care: apparel.care,
      });
      for (const m of apparel.modules)
        if (m.kind === 'ai')
          draft.apparel.edits[m.id] = task.slots.find((s) => s.id === m.slotId)?.instruction ?? '';
    }
    if ((adjust || includeLogo) && apparel.logoReferenceId) {
      draft.photos.push(refPhoto(apparel.logoReferenceId, 'logo'));
      draft.sessionId = task.sessionId;
    }
  }
  if (!adjust) {
    draft.reused = true;
    draft.notice = '已复用版式和规格，请上传新款商品图。';
  }
  return draft;
}

export function transferDetail(task: CommerceTask, ids: string[], skipped: number) {
  if (
    task.scene === 'detail' ||
    !task.brief.productReferenceIds.length ||
    ids.length > 6 ||
    new Set(ids).size !== ids.length ||
    ids.some((id) => !task.brief.productReferenceIds.includes(id))
  )
    throw Error('请选择 1–6 张有效商品原图。');
  const draft = initialDraft('detail', loadSettings(task));
  if (ids.length) draft.sessionId = task.sessionId;
  draft.photos = task.brief.productReferenceIds
    .filter((id) => ids.includes(id))
    .map((id, i) => ({
      ...refPhoto(id, 'product', i),
      sourceScene: task.apparel ? ('apparel-catalog' as const) : task.scene,
    }));
  // The apparel description holds shooting directions. Only product fields are A+ facts.
  const name = task.apparel?.productName?.trim() ?? '';
  const color = task.apparel?.color?.trim() ?? '';
  draft.description = task.apparel
    ? name.includes(color)
      ? name
      : color + name
    : (task.brief.description ?? '');
  if (!ids.length || skipped) draft.noticeLevel = 'warning';
  if (!ids.length) draft.notice = '原图已过期，请重新上传商品图。已保留确认过的描述。';
  else if (skipped) draft.notice = `已带入 ${ids.length} 张商品原图，已跳过 ${skipped} 张过期图片。`;
  return draft;
}
