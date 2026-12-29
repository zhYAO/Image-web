import {
  APLUS_SPECS,
  automaticCaption,
  candidateDirections,
  planShot,
  sequenceOf,
  shotCamera,
  shootConflict,
  forbidsPlatform,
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
import { assignSlotIds, idsFor, titleFor, usesPhoto, type Form, type Photo } from './draft';
import { allocateScenes, groupProblem, needsSplit, splitProducts, evidenceFor } from './groups';

import { examples } from './set-examples';
export { examples };
export const customExample = (form: Form, i: number) => {
  if (form.set.source === 'recommended' && form.set.sceneIndex >= 0) {
    const start = form.set.sceneIndex;
    const base = [start, ...[1, 2, 3].filter((k) => k !== start)];
    const selected = examples[base[i] ?? -1];
    if (selected === examples[1] && forbidsPlatform(form.description)) {
      return {
        title: '平面光影',
        caption: '平面光影',
        image: 'shoot-botanical',
        prompt: '以单面色彩和斜向的边光表现完整外形，无台座与道具，主体靠画面一侧。',
      };
    }
    if (selected && selected === examples[3] && shootConflict(form.description + '。' + selected.prompt)) {
      return {
        title: '完整外观',
        caption: '完整外观',
        image: 'shoot-product',
        prompt: '让完整商品位于前景，保留主要部件与外轮廓的相对位置，背景为纵向渐变。',
      };
    }
    if (selected) return selected;
    return {
      title: '明暗轮廓',
      caption: '明暗轮廓',
      image: 'shoot-product',
      prompt: '用侧逆光和深浅渐变映出边缘，完整展示实物。',
    };
  }
  const legacy = form.previousPlan?.editor?.direction && !form.previousPlan.editor.direction.cameraVersion;
  const cameraText = [form.description, form.set.source === 'custom' ? form.set.prompt : ''].join('。');
  const flexibleAngle =
    shootConflict(cameraText + '。俯拍') || /只(?:能|要)?平视|固定机位|保持原图机位/u.test(cameraText);
  const captions = legacy
    ? ['场景全貌', '轮廓近景', '可见细节', '空间关系']
    : ['场景全貌', '环境远景', '可见细节', flexibleAngle ? '光影与留白' : '俯视与光影'];
  return { title: '独立取景', caption: captions[i]!, image: 'shoot-product', prompt: '' };
};
export const plannedRoles = ['创意主图', '配色与外观', '环境展示', '可见细节', '尺度与轮廓'];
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
  const groupError = groupProblem(draft);
  if (groupError) return groupError;
  if (needsSplit(draft)) return '请先逐件核对分组，确认每件商品的原图和费用。';
  if (draft.reviewedLegacy === false) return '请先确认旧方案中的多张商品原图属于同款。';
  if (draft.tool !== 'clone' && !idsFor(draft, 'product').length)
    return draft.tool === 'apparel-catalog' ? '请上传服装照片。' : '请上传商品原图。';
  if (draft.tool === 'clone' && !idsFor(draft, 'style').length) return '请添加复刻参考图。';
  if (draft.tool !== 'apparel-catalog') {
    const conflict = shootConflict(
      [
        draft.description,
        draft.tool === 'detail'
          ? draft.detail.strategy
          : draft.tool === 'product-set' && draft.set.mode === 'custom' && draft.set.source === 'custom'
            ? draft.set.prompt
            : '',
      ].join('。'),
      draft.orientation,
      draft.tool === 'product-set' &&
        (draft.set.mode === 'custom'
          ? draft.set.source === 'recommended' && draft.set.sceneIndex === 0
          : draft.creativeMain === false),
    );
    if (conflict) return conflict;
    if (draft.tool === 'product-set') {
      const requested = draft.set.edits[draft.set.mode]
        .slice(0, outputCount(draft))
        .map((s) => s?.trim())
        .filter(Boolean);
      for (const instruction of requested) {
        const conflict = shootConflict(
          [
            draft.description,
            draft.set.mode === 'custom' && draft.set.source === 'custom' ? draft.set.prompt : '',
            instruction,
          ].join('。'),
          draft.orientation,
        );
        if (conflict) return conflict;
      }
      const fixed = requested.filter((s) => /完全相同|一模一样|相同构图/u.test(s));
      if (new Set(fixed).size < fixed.length)
        return '分镜要求完全相同。请为每张指定不同的取景，或减少出图张数。';
    }
  }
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

// A clone's reference order is editable. Keep the assigned camera when a
// sibling moves or leaves. Reuse vacant positions only for a new reference.
function referencePositions(ids: string[], before?: Record<string, number>) {
  const assigned: Record<string, number> = {};
  const used = new Set<number>();
  for (const id of ids) {
    const pos = before?.[id];
    if (pos !== undefined) {
      assigned[id] = pos;
      used.add(pos);
    }
  }
  let next = 0;
  for (const id of ids)
    if (!Object.hasOwn(assigned, id)) {
      while (used.has(next)) next++;
      assigned[id] = next++;
    }
  return assigned;
}

// Keep the original comparison set when one shot is edited. The explicit
// override applies to that shot only, leaving all other choices in place.
export function usesDraftScenes(form: Form, root: Photo) {
  const { set } = form;
  return (
    form.tool === 'product-set' &&
    !form.taskId &&
    !form.revision &&
    !form.previousPlan &&
    !form.family &&
    !form.manual &&
    form.variant === undefined &&
    !form.reservedScenes &&
    form.creativeMain !== false &&
    root.role === 'product' &&
    (!root.purpose || root.purpose === 'primary') &&
    (set.mode !== 'custom' || (set.source === 'recommended' && set.sceneIndex === -1))
  );
}

function automaticDirection(
  draft: Form,
  root: Photo,
  count: number,
  automatic: boolean,
  otherDraftScenes?: number[][],
) {
  const used = otherDraftScenes?.length
    ? [...new Set([...otherDraftScenes.flat(), ...(root.report?.usedScenes ?? [])])]
    : root.report?.usedScenes;
  const choices = candidateDirections(
    root.report?.profile,
    draft.description,
    root.key,
    root.report?.recent,
    used,
  );
  const proposed =
    draft.variant === undefined && automatic && (root.report?.positionScenes || otherDraftScenes?.length)
      ? allocateScenes(choices, count, used ?? [], root.report?.positionScenes, otherDraftScenes)
      : undefined;
  return {
    variant: draft.variant ?? proposed?.variant ?? choices[0]!,
    proposed,
  };
}
export function proposeDraftScenes(form: Form, root: Photo, others: number[][]) {
  if (
    !usesDraftScenes(form, root) ||
    !root.report ||
    form.alternatives ||
    form.set.edits[form.set.mode].some((v) => v.trim()) ||
    formProblem(form)
  )
    return;
  const count = outputCount(form);
  const { variant, proposed } = automaticDirection(
    { ...form, description: root.facts ?? form.description },
    root,
    count,
    true,
    others,
  );
  return proposed?.sequence ?? sequenceOf(variant, root.report.usedScenes ?? [], count);
}

export function buildPlan(draft: Form, order?: PackageOrderView): CommercePlan {
  if (!groupProblem(draft) && !needsSplit(draft)) draft = splitProducts(draft)[0]!;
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
        plan.slots.forEach((s, i) => {
          if (i || draft.creativeMain !== false) {
            s.role = plannedRoles[i]!;
            if (!i) s.category = 'selling';
          }
        });
      } else {
        plan.scene = 'product-main';
        plan.editor = {
          version: 1,
          mode: 'custom',
          sceneSource: set.source,
          sceneIndex: set.sceneIndex < 0 ? undefined : set.sceneIndex,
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
          const proposed = order?.planning?.modules.find((a) => a.name === m.name)?.copy?.trim();
          const copy = m.mode === 'auto' ? automaticCaption(brief.description ?? '', m.name) : '';
          // A planner suggestion is not user approval. Only reuse a literal
          // approved visible phrase or an explicitly supplied exact caption.
          const approved = copy && proposed === copy ? proposed : copy;
          return slot(m.name, {
            module: m.name,
            textMode: m.mode,
            exactText: approved || (m.mode === 'exact' ? m.text : ''),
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
  assignSlotIds(draft, plan);
  if (tool !== 'apparel-catalog' && plan.editor) {
    const inputs = evidenceFor(draft);
    const root = draft.photos[0]!;
    const override = Object.fromEntries(
      Object.entries(draft.alternatives ?? {}).filter(([id]) => plan.slots.some((s) => s.id === id)),
    );
    const previous = draft.previousPlan?.editor?.direction;
    const priorPrimary = previous?.inputs.find((p) => p.role === 'primary');
    const sameSubject =
      priorPrimary?.id === products[0] &&
      JSON.stringify(priorPrimary?.region) === JSON.stringify(root.region);
    const sampleScene =
      plan.scene === 'product-main' && set.source === 'recommended' && set.sceneIndex === -1;
    const { variant, proposed } = automaticDirection(
      draft,
      root,
      plan.slots.length,
      plan.scene === 'product-set' || sampleScene,
      usesDraftScenes(draft, root) && root.report ? root.otherDraftScenes : undefined,
    );
    plan.editor.direction = {
      groupId: root.key,
      family: draft.family,
      version: 2,
      inputs,
      pieces: root.pieces,
      referencePositions:
        plan.scene === 'clone' && (!previous || previous.referencePositions)
          ? referencePositions(style, previous?.referencePositions)
          : undefined,
      sampleScene: sampleScene || undefined,
      creativeMain: draft.creativeMain !== false,
      keepMood: draft.keepMood !== false,
      orientation: draft.orientation ?? 'auto',
      variant,
      cameraVersion: draft.previousPlan?.editor?.direction
        ? draft.previousPlan.editor.direction.cameraVersion
        : 3,
      avoidScenes:
        tool === 'product-set'
          ? previous && sameSubject
            ? previous.avoidScenes
            : (draft.reservedScenes ?? proposed?.order ?? root.report?.usedScenes ?? [])
          : undefined,
      edited:
        tool === 'product-set'
          ? plan.slots.filter((_, i) => set.edits[set.mode][i]?.trim()).map((s) => s.id)
          : [],
      manual: !!draft.manual || inputs.some((i) => !i.profile),
      override: Object.keys(override).length ? override : undefined,
    };
    plan.slots.forEach((slot, i) => {
      slot.shoot = planShot(plan, slot, i);
    });
  }
  const parsed = commercePlanSchema.safeParse(plan);
  if (!parsed.success) throw Error(parsed.error.issues[0]?.message ?? '请检查方案。');
  validateCommercePlan(brief, plan.scene, plan.slots, plan.templateId);
  return parsed.data;
}

export function shootText(plan: CommercePlan, index: number) {
  const slot = plan.slots[index]!,
    shot = slot.shoot!;
  const { art, macro, userFrame } = shotCamera(plan.brief, slot, plan.slots);
  if (shot.source === 'white') return '白底 · 完整轮廓与自然接触阴影';
  if (shot.source === 'faithful') return '按对应的参考图复刻构图、景深、光向和比例';
  const free = shot.source === 'sample' || shot.source === 'suggested';
  const frame = userFrame
    ? '按指定机位与构图'
    : macro
      ? '放大已知局部，保留相邻结构'
      : shot.staging?.kind === 'study'
        ? '完整呈现实物与部件位置'
        : art.frame;
  return [
    art.name,
    free ? art.scene : '保留指定环境和光影',
    frame,
    free ? art.lighting : '',
    shot.limited ? '只展示清楚的外观' : art.detail,
  ]
    .filter(Boolean)
    .join(' · ');
}
