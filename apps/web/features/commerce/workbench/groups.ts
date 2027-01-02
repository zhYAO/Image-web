import {
  coloredNight,
  rankedDirections,
  sceneFamilies,
  sequenceOf,
  productRegionSchema,
  type DirectionPlan,
  type SceneFit,
} from '@zimage/domain';
import { initialDraft, usesPhoto, type Form, type Photo } from './draft';
import { matchScenes } from './scene-assignment';

// Ranking can vary across all new automatic sets. Only first-shot
// purchases may enable the versioned multi-shot cover recipe below.
export function freshSet(form: Form) {
  return (
    form.tool === 'product-set' &&
    form.set.mode !== 'custom' &&
    !form.previousPlan &&
    !form.taskId &&
    form.keepMood !== false &&
    !form.manual
  );
}

export function supportsFirstProof(form: Form) {
  return form.tool === 'apparel-catalog'
    ? form.apparel.selected.some((id) => id === 'hero' || id === 'angles')
    : form.tool === 'product-set' && form.set.mode !== 'custom';
}

// This is a preference on the first successful original upload, never a
// purchase. A complete plan still goes through the same checks and quote.
export function preferFirstProof(form: Form, photo: Photo) {
  if (
    !supportsFirstProof(form) ||
    form.taskId ||
    form.previousPlan ||
    form.reused ||
    form.family ||
    form.backgroundOnly ||
    form.retouchMode ||
    form.detail.package ||
    photo.role !== 'product' ||
    !photo.id ||
    photo.error ||
    photo.extract ||
    photo.sourceScene ||
    photo.purpose === 'excluded' ||
    photo.bindTo ||
    photo.garmentView === 'detail' ||
    photo.view === 'detail' ||
    photo.view === 'packaging' ||
    needsSplit(form)
  )
    return false;
  if (form.tool === 'apparel-catalog')
    return (
      !form.apparel.legacyCamera && !form.manual && !Object.values(form.apparel.edits).some((e) => e.trim())
    );
  return (
    freshSet(form) &&
    form.creativeMain !== false &&
    !form.alternatives &&
    !form.set.edits[form.set.mode].some((e) => e.trim()) &&
    !form.photos.some((p) => p.role === 'style' || p.role === 'background')
  );
}

export function freshStudio(form: Form) {
  return freshSet(form) && form.retouchMode === 'first';
}

// Only new automatic creative sets consume physical history. Keep a
// selected source on an independent reshoot even after the history window
// moves. The report, including this preference, is never part of the order.
export function recentStudioRooms(form: Form, root: Photo) {
  if (
    !freshStudio(form) ||
    form.creativeMain === false ||
    form.alternatives ||
    form.set.edits[form.set.mode].some((s) => s.trim()) ||
    root.region ||
    root.role !== 'product' ||
    (root.pieces ?? 1) !== 1 ||
    root.report?.profile.clarity !== 'usable' ||
    form.photos.some((p) => p.bindTo === root.key && usesPhoto(form, p))
  )
    return;
  const rooms = new Set([
    ...(root.priorShoot?.rooms ?? []),
    ...(root.report.recentRooms ?? []),
    ...(root.report.adjacentRooms ?? []),
  ]);
  return rooms.size ? [...rooms] : undefined;
}

export function nightStudio(form: Form, root: Photo) {
  return (
    freshStudio(form) &&
    form.set.mode === 'compact' &&
    form.creativeMain !== false &&
    (!form.orientation || form.orientation === 'auto') &&
    !form.alternatives &&
    !form.set.edits.compact.some((s) => s.trim()) &&
    !form.description.trim() &&
    !root.facts?.trim() &&
    root.role === 'product' &&
    !root.view &&
    !root.region &&
    (root.pieces ?? 1) === 1 &&
    !form.photos.some((p) => (p.bindTo === root.key || p.role !== 'product') && usesPhoto(form, p)) &&
    coloredNight(root.report?.profile)
  );
}

// A white cover locks only its own background. Avoid unsuitable sets on
// the remaining shots without spending a preferred location on white.
export function setSceneFit(form: Form, fit?: SceneFit, root?: Photo): SceneFit | undefined {
  if (fit && root && nightStudio(form, root)) return { ...fit, night: true };
  if (form.creativeMain !== false) return fit;
  return fit?.avoidTrack ? { preferred: [], avoidTrack: true } : undefined;
}

const isRoot = (p: Photo) =>
  p.role === 'product' && (!p.purpose || p.purpose === 'primary' || p.purpose === 'apparel');
const isChild = (p: Photo) => p.purpose === 'member' || p.purpose === 'supplement';
export const originalGarments = (form: Form) =>
  form.photos.filter((p) => p.role === 'product' && p.purpose !== 'excluded' && !p.extract);
export function garmentGroupKey(form: Form, p: Photo) {
  const originals = originalGarments(form);
  const original = p.extract ? originals.find((o) => o.id === p.extract!.id) : p;
  return original && (original.garmentGroup ?? originals[0]?.key);
}
export const primaries = (form: Form) =>
  form.tool === 'apparel-catalog'
    ? originalGarments(form).filter((p) => garmentGroupKey(form, p) === p.key)
    : form.photos.filter(isRoot);
export function needsSplit(form: Form) {
  if (form.tool === 'apparel-catalog') return primaries(form).length > 1;
  const roots = primaries(form);
  return roots.length > 1 || roots.some((p) => p.purpose === 'apparel');
}
// Never silently broadcast a SKU-specific instruction, even one stored in
// an inactive preset that the user could reopen in a child draft.
export function scopedIntent(form: Form) {
  if (form.orientation && form.orientation !== 'auto') return true;
  const present = (s: string) => !!s.trim();
  if (form.tool === 'detail')
    return present(form.detail.strategy) || form.detail.modules.some((m) => present(m.text));
  if (form.tool === 'clone')
    return present(form.clone.common) || Object.values(form.clone.overrides).some(present);
  return (
    present(form.set.prompt) ||
    [...Object.values(form.set.edits), ...Object.values(form.set.sourceEdits ?? {})].flat().some(present)
  );
}
export function groupProblem(form: Form) {
  if (form.tool === 'apparel-catalog') {
    const photos = form.photos.filter((p) => p.role === 'product' && usesPhoto(form, p));
    const roots = primaries(form);
    if (new Set(photos.map((p) => p.key)).size !== photos.length) return '分组有重复的照片，请重新选择。';
    if (photos.some((p) => !roots.some((r) => r.key === garmentGroupKey(form, p))))
      return '服装分组的主图已失效，请重新指定同款关系。';
    if (new Set(photos.flatMap((p) => (p.id ? [p.id] : []))).size !== photos.filter((p) => p.id).length)
      return '无需重复选择同一张服装实拍。';
    return;
  }
  const roots = primaries(form),
    active = form.photos.filter((p) => usesPhoto(form, p));
  if (new Set(form.photos.map((p) => p.key)).size !== form.photos.length)
    return '存在重复的照片编号，请重新选择。';
  if (active.some((p) => p.region && !productRegionSchema.safeParse(p.region).success))
    return '商品选区无效，请重新框选。';
  if (active.some((p) => (isChild(p) || p.bindTo) && !roots.some((r) => r.key === p.bindTo && p !== r)))
    return '原主图已失效，请重新指定图片用途。';
  if (active.some((p) => p.role === 'product' && !!p.bindTo && !isChild(p))) return '请检查商品图绑定。';
  for (const root of roots) {
    const linked = active.filter((p) => p.bindTo === root.key && p.role === 'product');
    const members = linked.filter((p) => p.purpose === 'member');
    if (members.length && (!root.pieces || root.pieces < members.length + 1))
      return '请确认套装实际件数，不能少于已指定的成员。';
    if (
      root.purpose === 'apparel' &&
      (members.length || root.region || active.some((p) => p.bindTo === root.key && p.role !== 'product'))
    )
      return '服装请保留同款照片，另行处理套装、选区与风格图。';
    if (root.purpose === 'apparel' && [root, ...linked].some((photo) => photo.view === 'packaging'))
      return '包装图不能作为服装视图，请移除或重新标注。';
    const ids = [root, ...linked].map((p) => p.id).filter(Boolean);
    if (new Set(ids).size !== ids.length)
      return '同一张原图无需重复补充。多主体请拆成独立商品或直接指定件数。';
  }
  const eligible = roots.filter((p) => p.purpose !== 'apparel');
  if (
    scopedIntent(form) &&
    form.intentScope !== 'all' &&
    (form.intentScope ? !eligible.some((p) => p.key === form.intentScope) : eligible.length > 1)
  )
    return '请确认拍摄要求和指定文案的适用范围。';
  const accessories = active.filter((p) => p.role !== 'product');
  if (roots.length && roots.every((p) => p.purpose === 'apparel') && accessories.length)
    return '风格和背景图没有对应的非服装商品，请移除或另存。';
  if (
    form.tool === 'product-set' &&
    form.set.mode === 'custom' &&
    form.set.source === 'background' &&
    roots.some(
      (p) =>
        p.purpose !== 'apparel' &&
        !accessories.some((a) => a.role === 'background' && (!a.bindTo || a.bindTo === p.key)),
    )
  )
    return '请为每件商品指定背景，或切换其他场景来源。';
  if (
    form.tool === 'clone' &&
    roots.some(
      (p) =>
        p.purpose !== 'apparel' &&
        !accessories.some((a) => a.role === 'style' && (!a.bindTo || a.bindTo === p.key)),
    )
  )
    return '请为每件复刻商品至少指定一张参考图。';
}

// Promoting a view changes the primary in its own group only. Keep crop,
// angle and measured evidence on the photo they describe.
export function promotePhoto(form: Form, key: string): Form {
  const selected = form.photos.find((p) => p.key === key && p.role === 'product');
  if (!selected || selected.purpose === 'excluded') return form;
  const old = primaries(form).find((p) => p.key === selected.bindTo);
  const promote = old && isChild(selected);
  const primary = promote
    ? { ...selected, purpose: old.purpose, bindTo: undefined, pieces: old.pieces, facts: old.facts }
    : selected;
  const rest = form.photos
    .filter((p) => p !== selected)
    .map((p): Photo => {
      if (!promote) return p;
      if (p === old)
        return { ...p, purpose: selected.purpose, bindTo: key, pieces: undefined, facts: undefined };
      return p.bindTo === old.key ? { ...p, bindTo: key } : p;
    });
  return {
    ...form,
    photos: [primary, ...rest],
    intentScope: promote && form.intentScope === old.key ? key : form.intentScope,
    variant: undefined,
    arrangement: undefined,
    reservedScenes: undefined,
    alternatives: undefined,
  };
}

// Each camera family changes the distance, viewpoint or detail target,
// even if the user fixed the background. Keep a hand-picked direction
// outside of this ranking. The chosen number is frozen in the order.
export function preferFraming(form: Form, root: Photo, choices: number[], peers: number[] = []) {
  const mode =
    form.tool === 'detail'
      ? 'detail'
      : form.tool === 'clone'
        ? 'style'
        : form.set.mode === 'custom' && form.set.source !== 'recommended'
          ? form.set.source
          : 'set';
  const recent = root.report?.framing?.[mode] ?? [];
  const other = root.report?.adjacentFraming?.[mode] ?? [];
  if (!recent.length && !peers.length && !other.length) return choices;
  const used = [...new Set([...peers, ...recent, ...other])];
  const near = used.slice(0, 3);
  const fixedLocation = mode === 'custom' || mode === 'background';
  const score = (n: number) => {
    // A move of five (or minus five) in 16 viewpoints always changes
    // the quadrant of a wide shot, including across the cycle boundary.
    const phase = (Math.abs(n - used[0]!) * 5) % 16;
    const shift = mode === 'set' ? 0 : Math.abs(5 - Math.min(phase, 16 - phase));
    return (
      (used.includes(n) ? (32 - used.indexOf(n)) * 16 : 0) +
      // Prefer another physical viewpoint over a lateral shift when
      // both variants are unused. Do not resurrect an older chosen set.
      (fixedLocation && n % 4 === used[0]! % 4 ? 32 : 0) +
      (used.slice(0, 7).some((v) => v % 8 === n % 8) ? 10 : 0) +
      (near.some((v) => v % 4 === n % 4) ? 5 : 0) +
      shift
    );
  };
  return choices.slice().sort((a, b) => score(a) - score(b));
}

// Freeze only the chosen variant and ordering. A replay does not consult
// current history. Try rotations first, then a bounded repair if necessary.
export function allocateScenes(
  choices: number[],
  count: number,
  avoid: number[],
  positions: number[][] = [],
  planned: number[][] = [],
  earlier: number[][] = [],
  others: number[][] = [],
  series = false,
  fit?: SceneFit,
  rooms?: number[],
  reserved?: number[],
) {
  if (!Number.isInteger(count) || count < 1 || count > 5 || !choices.length) {
    throw Error('每组可策划 1 至 5 张，请检查张数和拍摄方向。');
  }
  // With no history or competing products the frozen sequencer already
  // handles most sets. Keep that plan compact unless a slot needs repair.
  const unsuitable =
    fit?.avoidTrack &&
    (avoid.length > 0 ||
      planned.length > 0 ||
      positions.some((r) => r.length) ||
      sequenceOf(choices[0]!, avoid, count, series).some((n) => sceneFamilies[n] === 'stadium'));
  if (
    unsuitable ||
    (series && (rooms?.length || planned.length || positions[0]?.length)) ||
    earlier.some((r) => r.length) ||
    others.some((r) => r.length)
  )
    return matchScenes(
      choices,
      count,
      avoid,
      positions,
      planned,
      earlier,
      others,
      series,
      fit,
      rooms,
      reserved,
    );
  const used = new Set(planned.flat());
  const orders = [avoid];
  if (avoid.length + count > 16) {
    for (let i = 1; i < avoid.length; i++) orders.push([...avoid.slice(i), ...avoid.slice(0, i)]);
  }
  // The same position is the strongest comparison, first in this batch
  // and then in history. A repeat in a different position is less visible.
  // At most five pictures contribute to each digit of the score.
  const historyPosition = 100;
  function evaluate(variant: number, order: number[]) {
    const sequence = sequenceOf(variant, order, count, series);
    const conflicts = sequence.reduce(
      (sum, n, i) =>
        sum +
        (planned.some((other) => other[i] === n) ? 1000 : 0) +
        (positions[i]?.includes(n) ? historyPosition : 0) +
        (used.has(n) ? 10 : 0) +
        (avoid.includes(n) ? 1 : 0),
      0,
    );
    return { variant, sequence, conflicts, order, arrangement: undefined };
  }
  let best = evaluate(choices[0]!, avoid);
  for (const variant of choices)
    for (const order of orders) {
      if (!best.conflicts) return best;
      const option = evaluate(variant, order);
      if (option.conflicts < best.conflicts) best = option;
    }
  if (best.conflicts < historyPosition) return best;
  // A rotation preserves adjacent scenes, so the same pair can stay stuck
  // together after all rotations. Swap one pair of priorities (at most
  // 120 pairs). Preserve the actual history set and the frozen sequencer.
  const priority = best.order;
  for (let i = priority.length - 1; i > 0; i--) {
    for (let j = 0; j < i; j++) {
      const order = priority.slice();
      [order[i], order[j]] = [order[j]!, order[i]!];
      for (const variant of choices) {
        const option = evaluate(variant, order);
        if (option.conflicts < best.conflicts) best = option;
        if (best.conflicts < historyPosition) return best;
      }
    }
  }
  return best;
}

// One independently priced task per primary. Keep the original business
// session, but never copy a paid receipt or an existing task into a child.
function garmentDraft(form: Form, root: Photo): Form {
  const original = garmentGroupKey(form, originalGarments(form)[0]!) === root.key;
  const photos = form.photos
    .filter(
      (p) =>
        usesPhoto(form, p) &&
        (p.role === 'product' ? garmentGroupKey(form, p) === root.key : p.role === 'logo' && original),
    )
    .map((p) => ({ ...p, garmentGroup: undefined }));
  const focus = form.apparel.fabricFocus;
  const clean = initialDraft('apparel-catalog', form.settings);
  // Facts, edits, size measurements and the logo belong to the original
  // garment. Carry generic camera choices only into newly separated drafts.
  const apparel = original
    ? form.apparel
    : {
        ...clean.apparel,
        order: form.apparel.order,
        heroStyle: form.apparel.heroStyle,
        selected: form.apparel.selected.filter((m) => m !== 'size'),
      };
  return {
    ...clean,
    photos,
    sessionId: form.sessionId,
    template: form.template,
    description: original ? form.description : '',
    apparel: { ...apparel, fabricFocus: photos.some((p) => p.id && p.id === focus?.id) ? focus : undefined },
    retouchMode: form.retouchMode,
    backgroundOnly: form.backgroundOnly,
  };
}
export function productGroup(form: Form, root: Photo): Form {
  if (form.tool === 'apparel-catalog') return garmentDraft(form, root);
  const others = form.photos.filter((p) => p.role === 'product' && p.bindTo === root.key && isChild(p));
  const refs = form.photos.filter(
    (p) => p.role !== 'product' && usesPhoto(form, p) && (!p.bindTo || p.bindTo === root.key),
  );
  const multiple = primaries(form).length > 1;
  const description = root.facts ?? (multiple ? '' : form.description);
  const product = { ...root, bindTo: undefined, purpose: undefined, facts: undefined };
  if (root.purpose === 'apparel') {
    const garmentPhoto = (p: Photo): Photo => ({
      ...p,
      bindTo: undefined,
      purpose: undefined,
      garmentView: p.view && p.view !== 'packaging' && p.view !== 'visible' ? p.view : 'auto',
    });
    return {
      ...initialDraft('apparel-catalog', form.settings),
      id: root.key,
      sessionId: form.sessionId,
      description,
      photos: [product, ...others].map(garmentPhoto),
      retouchMode: form.retouchMode,
    };
  }
  const child: Form = {
    ...form,
    description,
    intentScope: undefined,
    photos: [product, ...others, ...refs.map((p) => ({ ...p, bindTo: undefined }))],
  };
  if (form.intentScope && form.intentScope !== 'all' && form.intentScope !== root.key) {
    child.orientation = 'auto';
    child.set = {
      ...child.set,
      prompt: '',
      edits: { listing: [], compact: [], custom: [] },
      sourceEdits: undefined,
    };
    child.clone = { ...child.clone, common: '', overrides: {}, url: '' };
    child.detail = {
      ...child.detail,
      strategy: '',
      modules: child.detail.modules.map((m) => ({
        ...m,
        text: '',
        mode: m.mode === 'exact' ? 'none' : m.mode,
      })),
    };
  }
  if (form.tool === 'clone' && multiple) {
    child.clone = {
      ...child.clone,
      url: '',
      overrides: Object.fromEntries(
        refs.flatMap((p) =>
          p.id && Object.hasOwn(child.clone.overrides, p.id) ? [[p.id, child.clone.overrides[p.id]!]] : [],
        ),
      ),
    };
  }
  return child;
}
export function splitProducts(form: Form): Form[] {
  if (form.tool === 'apparel-catalog' && !needsSplit(form)) return [form];
  const problem = groupProblem(form);
  if (problem) throw Error(problem);
  const roots = primaries(form);
  if (!roots.length) return [{ ...form, photos: form.photos.filter((p) => usesPhoto(form, p)) }];
  if (!needsSplit(form)) return [productGroup(form, roots[0]!)];
  if (form.photos.some((p) => usesPhoto(form, p) && (!p.id || p.error))) throw Error('请先完成上传。');
  if (form.taskId || form.revision) throw Error('调整已有任务只能保留一个商品，请新建方案或明确同款关系。');
  if (form.retouchMode === 'first' && !supportsFirstProof(form))
    throw Error('当前方案不支持美化首图，请恢复全貌首图或选择直接用原片。');
  if (form.tool === 'apparel-catalog')
    return roots.map((root, i) => ({
      ...garmentDraft(form, root),
      family: form.id,
      notice: `第${i + 1} 款，共 ${roots.length} 款。分组已保存，请分别核对款色、资料、Logo 和拍摄费用。`,
    }));
  // Allocate in stable identity order so a drag does not change creative intent.
  const groups = roots.map((root) => ({
    root,
    child: { ...productGroup(form, root), alternatives: undefined },
  }));
  const assigned = new Map<string, number>();
  const reserved = new Map<string, number[]>();
  const arrangements = new Map<string, number[]>();
  const planned: number[][] = [];
  for (const { root: p, child } of groups.slice().sort((a, b) => a.root.key.localeCompare(b.root.key))) {
    if (p.purpose === 'apparel') continue;
    const used = new Set(planned.flat());
    const avoid = [...new Set([...used, ...(p.report?.usedScenes ?? [])])];
    // Split reservations stay fixed if a child later changes proof mode.
    const ranks = rankedDirections(
      p.report?.profile,
      p.facts ?? '',
      p.key,
      [...assigned.values(), ...(p.report?.recent ?? [])],
      avoid,
      freshSet(form),
    );
    const choices = preferFraming(form, p, ranks.choices, [...assigned.values()]);
    if (!choices.length) throw Error('可用风格已分配完，请减少商品数量或分批策划。');
    const custom = form.set.mode === 'custom';
    if (
      form.tool !== 'product-set' ||
      (custom && !(form.set.source === 'recommended' && form.set.sceneIndex < 0))
    ) {
      assigned.set(p.key, choices[0]!);
      continue;
    }
    const count = custom ? form.set.count : form.set.mode === 'listing' ? 5 : 3;
    // A sibling's photo or private shot instruction must not cancel this
    // product's history or change the kind of studio it can use.
    const subject = child.photos[0]!;
    const best = allocateScenes(
      choices,
      count,
      avoid,
      p.report?.positionScenes,
      planned,
      p.report?.earlierPositions,
      p.report?.otherPositions,
      !custom,
      setSceneFit(child, ranks.fit, subject),
      recentStudioRooms(child, subject),
    );
    reserved.set(p.key, best.order);
    // Persist split-set assignments even if the user later changes
    // proof mode. The same batch must not reclaim a sibling's rooms.
    if (!custom || best.arrangement) arrangements.set(p.key, best.sequence);
    assigned.set(p.key, best.variant);
    planned.push(best.sequence);
  }
  return groups.map(({ root: p, child }, index) => {
    return {
      ...child,
      // Changing a split draft's length or per-view edits must not mutate
      // the original batch or another product's saved mode.
      set: structuredClone(child.set),
      id: crypto.randomUUID(),
      uploadGroupId: crypto.randomUUID(),
      family: form.id,
      previous: undefined,
      retained: undefined,
      previousPlan: undefined,
      approvedOriginalIds: undefined,
      variant: assigned.get(p.key),
      reservedScenes: reserved.get(p.key),
      arrangement: arrangements.get(p.key),
      detail: { ...child.detail, package: false },
      notice:
        '商品 ' + (index + 1) + ' / ' + roots.length + ' · 已拆为独立草稿。请分别核对图片、文案和费用。',
    };
  });
}

export function switchSource(form: Form, source: Form['set']['source']): Form {
  const set = form.set;
  if (set.source === source) return form;
  const sourceEdits = { ...set.sourceEdits, [set.source]: set.edits.custom };
  return {
    ...form,
    set: { ...set, source, sourceEdits, edits: { ...set.edits, custom: sourceEdits[source] ?? [] } },
  };
}

export function evidenceFor(form: Form): DirectionPlan['inputs'] {
  const photos = form.photos.filter((p) => usesPhoto(form, p) && p.id && p.role !== 'logo');
  return [...photos.filter((p) => p.role === 'product'), ...photos.filter((p) => p.role !== 'product')].map(
    (p, index) => ({
      id: p.id!,
      role:
        p.role === 'product'
          ? index === 0
            ? 'primary'
            : p.purpose === 'member'
              ? 'member'
              : 'supplement'
          : p.role === 'background'
            ? 'background'
            : 'style',
      region: p.region,
      view: p.view,
      profile: p.report?.profile,
    }),
  );
}
