import {
  APLUS_SPECS,
  APPAREL_SHOTS,
  aPlusAspectRatio,
  commercePlanSchema,
  hasSizing,
  productSetPlan,
  validateCommercePlan,
  type CommerceApparel,
  type CommerceBrief,
  type CommercePlan,
  type CommerceSlot,
  type PackageOrderView,
} from '@zimage/domain';
import { idsFor, titleFor, usesPhoto, type Form } from './draft';

export const examples = [
  {
    title: '高级质感台面',
    caption: '白底主图',
    image: 'shoot-product',
    prompt: '纯白背景，完整展示商品轮廓，保留自然投影。',
  },
  {
    title: '柔光棚拍',
    caption: '柔光展台',
    image: 'shoot-studio',
    prompt: '商品放在浅色石台上，用斜射柔光照亮主体。',
  },
  {
    title: '自然光生活',
    caption: '自然光影',
    image: 'shoot-botanical',
    prompt: '侧光勾勒边缘，背景保留少量叶片光影。',
  },
  {
    title: '细节特写',
    caption: '材质特写',
    image: 'shoot-product',
    prompt: '局部特写，表现原图可见材质与细节，不虚构结构。',
  },
];
export const customExample = (form: Form, i: number) =>
  examples[(form.set.sceneIndex + i) % examples.length]!;
export const selectedModules = (draft: Form) => draft.detail.modules.filter((m) => m.enabled);
export const selectedApparel = (draft: Form) =>
  draft.apparel.order.filter((m) => draft.apparel.selected.includes(m));
export const includesSizing = (draft: Form) =>
  draft.tool === 'apparel-catalog' && selectedApparel(draft).includes('size');
export function outputCount(draft: Form) {
  switch (draft.tool) {
    case 'product-set':
      return draft.set.mode === 'listing' ? 5 : draft.set.mode === 'compact' ? 3 : draft.set.count;
    case 'clone':
      return draft.photos.filter((p) => p.role === 'style').length;
    case 'detail':
      return selectedModules(draft).length * (draft.detail.advanced ? 2 : 1);
    case 'apparel-catalog':
      return selectedApparel(draft).filter((m) => m !== 'size').length;
  }
}
export function formProblem(draft: Form) {
  const current = draft.photos.filter((p) => usesPhoto(draft, p));
  if (current.some((p) => p.error)) return '请替换或移除未上传成功的图片。';
  if (current.some((p) => !p.id)) return '图片上传中，请稍候。';
  if (draft.tool !== 'clone' && !idsFor(draft, 'product').length)
    return draft.tool === 'apparel-catalog' ? '请上传服装照片。' : '请上传商品原图。';
  if (draft.tool === 'clone' && !idsFor(draft, 'style').length) return '请添加复刻参考图。';
  if (draft.tool === 'product-set' && draft.set.mode === 'custom') {
    if (draft.set.source === 'background' && !idsFor(draft, 'background').length) return '请上传背景参考图。';
    if (draft.set.source === 'custom' && !draft.set.prompt.trim()) return '请填写自定义场景要求。';
  }
  if (!outputCount(draft) && !includesSizing(draft)) return '请至少选择一个模块。';
  if (includesSizing(draft) && !hasSizing(draft.apparel)) return '请先填写尺码或面料。';
  if (draft.tool === 'detail') {
    if (!draft.description.trim()) return '请填写商品描述。';
    const missing = selectedModules(draft).find((m) => m.mode === 'exact' && !m.text.trim());
    if (missing) return '请填写「' + missing.name + '」的指定文案。';
  }
}

export function buildPlan(draft: Form, order?: PackageOrderView): CommercePlan {
  const error = formProblem(draft);
  if (error) throw new Error(error);
  if (!outputCount(draft)) throw new Error('仅尺码信息图免费导出，无需创建任务。');
  const { set, settings, tool, clone, detail, apparel } = draft;
  const products = idsFor(draft, 'product');
  const style =
    tool === 'product-set'
      ? set.mode === 'custom' && set.source === 'background'
        ? idsFor(draft, 'background')
        : []
      : tool === 'apparel-catalog'
        ? idsFor(draft, 'logo')
        : idsFor(draft, 'style');
  const brief: CommerceBrief = {
    name: order?.review?.name || titleFor(draft),
    description: draft.description.trim(),
    placement: '商品展示',
    facts: order?.review?.facts ?? '',
    sellingPoints: '',
    platform: tool === 'detail' ? 'amazon' : 'taobao',
    language: 'none',
    productReferenceIds: products,
    styleReferenceIds: style,
  };
  const plan: CommercePlan = {
    scene: tool,
    brief,
    editor: { version: 1 },
    slots: [],
    templateId: draft.template,
  };
  function slot(role: string, other: Partial<CommerceSlot> = {}): CommerceSlot {
    return {
      ...settings,
      id: crypto.randomUUID(),
      role,
      referenceIds: [...products, ...style],
      textMode: 'none',
      exactText: '',
      instruction: '',
      ...other,
    };
  }
  switch (tool) {
    case 'product-set': {
      const edits = set.edits[set.mode];
      if (set.mode !== 'custom') {
        Object.assign(
          plan,
          productSetPlan(brief, settings, set.mode === 'compact' ? 3 : 5, edits, draft.template),
        );
        plan.editor = { version: 1, mode: set.mode };
      } else {
        plan.scene = 'product-main';
        plan.editor = {
          version: 1,
          mode: 'custom',
          sceneSource: set.source,
          sceneIndex: set.sceneIndex,
          common: set.source === 'custom' ? set.prompt : '',
        };
        brief.visualStrategy =
          set.source === 'custom'
            ? set.prompt
            : set.source === 'background'
              ? '仅使用最后一张参考图的背景，不替换商品。'
              : undefined;
        plan.slots = Array.from({ length: set.count }, (_, index) => {
          const sample = customExample(draft, index);
          return slot(sample.caption, {
            instruction: edits[index]?.trim() || (set.source === 'recommended' ? sample.prompt : ''),
          });
        });
      }
      break;
    }
    case 'clone': {
      brief.cloneMode = clone.mode;
      const overrides = Object.fromEntries(
        style.filter((id) => Object.hasOwn(clone.overrides, id)).map((id) => [id, clone.overrides[id]!]),
      );
      plan.editor = { version: 1, common: clone.common, overrides };
      plan.slots = style.map((id, i) =>
        slot('参考图 ' + (i + 1), {
          referenceIds: [...products, id],
          instruction: overrides[id] ?? clone.common,
        }),
      );
      break;
    }
    case 'detail': {
      brief.language = 'zh-CN';
      brief.visualStrategy = order?.planning?.strategy ?? detail.strategy;
      brief.moduleCopy = Object.fromEntries(
        selectedModules(draft)
          .filter((m) => m.mode === 'exact')
          .map((m) => [m.name, m.text]),
      );
      brief.moduleTextModes = Object.fromEntries(selectedModules(draft).map((m) => [m.name, m.mode]));
      const specs = detail.advanced ? (['desktop', 'mobile'] as const) : (['standard'] as const);
      // Package quotes bind all desktops in module order, followed by all mobiles.
      plan.slots = specs.flatMap((outputSpec) =>
        selectedModules(draft).map((m) => {
          const { width, height } = APLUS_SPECS[outputSpec];
          const copy =
            m.mode === 'auto' ? order?.planning?.modules.find((a) => a.name === m.name)?.copy : undefined;
          return slot(m.name, {
            module: m.name,
            textMode: copy ? 'exact' : m.mode,
            exactText: copy || (m.mode === 'exact' ? m.text : ''),
            aspectRatio: aPlusAspectRatio(outputSpec),
            outputSpec,
            targetWidth: width,
            targetHeight: height,
          });
        }),
      );
      break;
    }
    case 'apparel-catalog': {
      brief.facts = [apparel.productName, apparel.color, apparel.fabric].filter(Boolean).join('，');
      const modules: CommerceApparel['modules'] = selectedApparel(draft).map((id) => {
        if (id === 'size') return { id, kind: 'rendered' };
        const child = slot(APPAREL_SHOTS[id].name, { instruction: apparel.edits[id] ?? '' });
        plan.slots.push(child);
        return { id, kind: 'ai', slotId: child.id };
      });
      const { sizeColumns, sizeRows, productName, color, sku, fabric, care } = apparel;
      plan.apparel = {
        renderVersion: 1,
        logoReferenceId: style[0],
        modules,
        sizeColumns,
        sizeRows,
        productName,
        color,
        sku,
        fabric,
        care,
      };
      break;
    }
  }
  const parsed = commercePlanSchema.safeParse(plan);
  if (!parsed.success) throw Error(parsed.error.issues[0]?.message ?? '请检查方案。');
  validateCommercePlan(brief, plan.scene, plan.slots, plan.templateId);
  return parsed.data;
}
