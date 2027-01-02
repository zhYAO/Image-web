'use client';
import { useState } from 'react';
import { z } from 'zod';
import {
  checkMarks,
  inspectionSchema,
  inspectPair,
  garmentSlotFrame,
  garmentFocusLabel,
  shotCamera,
  type CommerceTask,
  type CommerceInspection,
} from '@zimage/domain';
import type { Output, Format } from './delivery';
import s from './workbench.module.css';

// Background indices refer to different scenes at night. Never compare a
// detail crop with a full view, or a locked reference with a free set.
const backdropSchema = z.object({
  setting: z.number().int().min(0).max(15),
  night: z.boolean(),
  daylight: z.boolean(),
  close: z.boolean(),
});
function backdrop(task: CommerceTask, item: Output) {
  const shot = item.slot?.shoot;
  if (!item.slot || item.slot.module || !shot || (shot.source !== 'sample' && shot.source !== 'suggested'))
    return;
  return {
    setting: shot.environment,
    night: shot.mood === 'night',
    daylight: !!shot.camera?.daylight,
    close: shotCamera(task.brief, item.slot, task.slots).macro,
  };
}
const snapshot = z.object({
  id: z.uuid(),
  at: z.number(),
  family: z.uuid().optional(),
  sample: z.string().optional(),
  images: z
    .array(
      z.object({
        index: z.number().int().nonnegative(),
        role: z.string(),
        backdrop: backdropSchema.optional(),
        inspection: inspectionSchema,
      }),
    )
    .max(32),
});
const storageKey = (owner: string) => 'zimage:inspection:1:' + encodeURIComponent(owner);
const history = (owner: string, task: CommerceTask) => {
  try {
    return z
      .array(snapshot)
      .max(16)
      .parse(JSON.parse(sessionStorage.getItem(storageKey(owner)) ?? '[]'))
      .filter((r) => r.id !== task.id && Date.now() - r.at < 12 * 3600 * 1000);
  } catch {
    return [];
  }
};
const isFixed = (o: Output) => o.slot?.shoot?.source === 'white' || o.slot?.shoot?.source === 'faithful';
const sameModule = (a: Output, b: Output) => !!a.slot?.module && a.slot.module === b.slot?.module;
// Compare only the outer quarters of the unframed 8×8 sketches. A broad
// contrast reversal can come from composition too, so ask for a manual check.
function brighterEdge({ source }: CommerceInspection) {
  const light = (cell: number) => parseInt(source.structure.slice(2 * cell, 2 * cell + 2), 16);
  let left = 0;
  let right = 0;
  for (let i = 0; i < 64; i += 8) {
    const contrast = (light(i) + light(i + 1) - light(i + 6) - light(i + 7)) / 2;
    if (contrast >= 32) left++;
    if (contrast <= -32) right++;
  }
  return left >= 6 ? 1 : right >= 6 ? -1 : 0;
}
const roleOf = (o: Output) => [o.slot?.role, o.slot?.outputSpec].join('|');
const identity = (t: CommerceTask) => {
  const d = t.editor?.direction;
  return { family: d?.family, sample: d?.inputs.find((p) => p.role === 'primary')?.profile?.fingerprint };
};

// Only save coarse numerical observations in this tab. Never store images,
// file names, URLs, descriptions, text, or raw pixels in the review record.
export function rememberProofs(owner: string, task: CommerceTask, items: Output[]) {
  const info = identity(task);
  if (task.apparel || (!info.family && !info.sample)) return;
  const images = items.flatMap((o) =>
    !isFixed(o) && o.proof?.inspection
      ? [{ index: o.index, role: roleOf(o), backdrop: backdrop(task, o), inspection: o.proof.inspection }]
      : [],
  );
  if (!images.length) return;
  try {
    const current = { id: task.id, at: Date.now(), ...info, images };
    sessionStorage.setItem(
      storageKey(owner),
      JSON.stringify([current, ...history(owner, task)].slice(0, 16)),
    );
  } catch {
    /* current results can still be compared */
  }
}

const edgeLabel = { top: '上', bottom: '下', left: '左', right: '右' };
const note = (a: CommerceInspection, b: CommerceInspection, label: string, skip: boolean) => {
  const { final, source } = inspectPair(a, b, skip);
  const reason = final ?? source;
  if (!reason) return;
  return (
    '与' +
    label +
    (final ? '的成品' : '的原始画布') +
    (reason === 'exact'
      ? '像素重复'
      : reason === 'mirror'
        ? '可能镜像相似'
        : reason === 'shift'
          ? '可能仅改变了位置'
          : '明暗布局接近')
  );
};
export function reviewChecks(owner: string, task: CommerceTask, items: Output[]) {
  const { family, sample } = identity(task);
  const other = history(owner, task);
  const related = other.filter((r) => family && family === r.family);
  const previous = other.filter((r) => sample && sample === r.sample && !related.includes(r)).slice(0, 3);
  const neighboring = other
    .filter((r) => sample && r.sample && r.sample !== sample && !related.includes(r))
    .slice(0, 2);
  const result: Record<string, string[]> = {};
  const frames = new Map(
    items.map((row) => [
      row.id,
      garmentSlotFrame(task.apparel, row.slot, task.brief.description, undefined, task.brief.facts),
    ]),
  );
  const shapePair = (a: string, b: string) => {
    const one = frames.get(a),
      two = frames.get(b);
    return (
      one &&
      two &&
      !one.locked &&
      !two.locked &&
      ((one.id === 'hero' && two.id === 'angles') || (one.id === 'angles' && two.id === 'hero'))
    );
  };
  for (const item of items) {
    const a = item.proof?.inspection;
    if (!a) continue;
    const warnings: string[] = [];
    if (item.frame?.fit === 'cover') warnings.push('手动裁切可能移除边缘内容，请核对主体、标识和文案。');
    if (item.slot?.shoot && !task.apparel) {
      const { expectedAxis: expected, macro } = shotCamera(task.brief, item.slot, task.slots);
      const marks = !macro && checkMarks(item.slot.shoot.styling?.marks, a.source.marks);
      if (marks) warnings.push(marks);
      if (expected && a.source.axis && a.source.axis !== expected) {
        const target = expected === 'vertical' ? '纵向' : '水平';
        warnings.push(
          '本张计划' + target + '摆放，原画面的主要线条方向不同。请核对实物，背景也可能影响判断。',
        );
      }
    }
    for (const [kind, edges] of [
      ['原画布', a.source.edges],
      ['成品', a.final.edges],
    ] as const) {
      if (kind === '成品' && a.final.digest === a.source.digest) continue;
      if (edges.length && !frames.get(item.id)?.macro)
        warnings.push(kind + edges.map((e) => edgeLabel[e]).join('、') + '边有明显轮廓，请检查是否有意出框');
    }
    for (const sibling of items) {
      if (!sibling.proof?.inspection || sibling.id === item.id) continue;
      if (task.scene === 'detail' && sameModule(item, sibling)) {
        const one = item.slot?.outputSpec;
        const two = sibling.slot?.outputSpec;
        const paired = (one === 'desktop' && two === 'mobile') || (one === 'mobile' && two === 'desktop');
        if (paired && brighterEdge(a) * brighterEdge(sibling.proof.inspection) < 0)
          warnings.push(
            '与第 ' +
              (sibling.index + 1) +
              ' 张同模块的原画两侧明暗方向相反，请核对桌面和移动端的光向及投影。主体位置或背景也会影响判断。',
          );
      }
      const skip =
        (!!task.apparel && !shapePair(item.id, sibling.id)) ||
        isFixed(sibling) ||
        isFixed(item) ||
        sameModule(item, sibling);
      const issue = note(a, sibling.proof.inspection, '第 ' + (sibling.index + 1) + ' 张', skip);
      if (issue) warnings.push(issue);
    }
    if (!task.apparel && !isFixed(item)) {
      const planned = backdrop(task, item);
      // Pixel comparisons are bounded to the recent window. Matching the
      // small plan record is cheap enough across all 16 local snapshots.
      for (const r of other) {
        const sameSample = !!sample && r.sample === sample,
          group = related.includes(r);
        if (!group && !(sample && r.sample)) continue;
        const compare = group || previous.includes(r) || neighboring.includes(r);
        const prefix = group ? '同批商品' : sameSample ? '近期同图方案' : '近期其他商品';
        for (const past of r.images) {
          if ((group || !sameSample) && roleOf(item) !== past.role) continue;
          const label = prefix + ' ' + r.id.slice(-4) + ' 的第 ' + (past.index + 1) + ' 张';
          const issue = compare && note(a, past.inspection, label, false);
          if (issue) warnings.push(issue);
          else if (
            planned &&
            past.backdrop &&
            planned.setting === past.backdrop.setting &&
            planned.close === past.backdrop.close &&
            planned.night === past.backdrop.night &&
            planned.daylight === past.backdrop.daylight
          )
            warnings.push('与' + label + '的布景方案相同。请核对实际光影、景别和展示重点是否足够不同。');
        }
      }
    }
    result[item.id] = warnings;
  }
  return result;
}

const status = z.enum(['keep', 'adjust', 'verify']);
function read(key: string) {
  try {
    return status.safeParse(sessionStorage.getItem(key)).data;
  } catch {
    return;
  }
}

type Verdict = z.infer<typeof status>;
type Hold = Exclude<Verdict, 'keep'>;

// Manual concerns apply to the generation, even before the export preview
// loads or when its format changes. A positive review is still crop-specific.
export function useSampleCheck(owner: string, task: CommerceTask) {
  const sample = task.retouch?.sampleId;
  const pick = sample && task.selections.find((s) => s.slotId === sample);
  const [local, set] = useState<Record<string, Hold | undefined>>({});
  if (!pick) return;
  const key = [
    'zimage:proof-hold:1',
    encodeURIComponent(owner),
    task.id,
    task.revision,
    pick.slotId,
    pick.generationId,
    pick.version,
  ].join(':');
  const value = Object.hasOwn(local, key) ? local[key] : read(key);
  const held = value === 'adjust' || value === 'verify' ? value : undefined;
  return {
    id: pick.slotId,
    held,
    change(v?: Verdict) {
      const issue = v === 'keep' ? undefined : v;
      try {
        if (issue) sessionStorage.setItem(key, issue);
        else sessionStorage.removeItem(key);
      } catch {
        // Still apply the hold in this view when browser storage is unavailable.
      }
      set((state) => ({ ...state, [key]: issue }));
    },
  };
}

export function Review({
  sample,
  owner,
  task,
  item,
  format,
  notes,
}: {
  owner: string;
  task: CommerceTask;
  item: Output;
  format: Format;
  sample?: ReturnType<typeof useSampleCheck>;
  notes: string[];
}) {
  const key = [
    'zimage:quality:1',
    encodeURIComponent(owner),
    task.id,
    task.revision,
    item.id,
    item.image?.generationId,
    format,
    JSON.stringify(item.frame),
    item.proof?.inspection?.final.digest,
  ].join(':');
  const [local, mark] = useState<Record<string, z.infer<typeof status> | undefined>>({});
  const last = Object.hasOwn(local, key) ? local[key] : read(key);
  const value = sample ? (sample.held ?? (last === 'keep' ? last : undefined)) : last;
  const choose = (next?: Verdict) => {
    sample?.change(next);
    const v = sample && next !== 'keep' ? undefined : next;
    try {
      if (v) sessionStorage.setItem(key, v);
      else sessionStorage.removeItem(key);
    } catch {
      /* local only */
    }
    mark((a) => ({ ...a, [key]: v }));
  };
  return (
    <details
      className={s.quality}
      data-level={value === 'verify' || value === 'adjust' || (notes.length && !value) ? 'check' : 'normal'}
    >
      <summary>
        {value === 'adjust'
          ? '有问题，暂不用于上架'
          : value === 'verify'
            ? '待核实，需补充实物依据'
            : value === 'keep'
              ? '人工已核对，保留此图'
              : notes.length
                ? '有 ' + notes.length + ' 处请核对'
                : '核对实物与成品'}
      </summary>
      {notes.map((n) => (
        <p key={n}>{n}</p>
      ))}
      {!item.proof?.inspection && <p>暂无自动筛查结果，请查看原始画布与成品。</p>}
      {task.apparel?.presentation && <GarmentCheck task={task} item={item} />}
      <p>
        请对照样品，检查款式、件数、朝向、标记、风格和边缘。
        {item.slot?.exactText ? '逐字核对「' + item.slot.exactText + '」。' : '检查有无多余文字。'}
      </p>
      {notes.some((n) => /重复|相似|接近|仅改变了位置|布景方案相同/.test(n)) && (
        <p>
          相似提示仅供筛查。
          {task.apparel
            ? '核对两张是否展示了不同部位或视角。可补充侧面或背面实拍。'
            : item.slot?.shoot?.staging?.kind === 'context'
              ? '可尝试原图可见的局部近拍，保留相邻部件。'
              : '可以改用偏侧远景，让商品占画面约四成，保留场景纵深。'}
          重拍前请重新核对费用。
        </p>
      )}
      {notes.length > 0 && <p>可免费切换到完整适配，已生成的画面内容不会改变。</p>}
      <div className={s.inline}>
        {item.proof?.blob && (
          <button type="button" className={s.link} onClick={() => choose('keep')}>
            已对照，保留
          </button>
        )}
        <button type="button" className={s.link} onClick={() => choose('verify')}>
          待核实
        </button>
        <button type="button" className={s.link} onClick={() => choose('adjust')}>
          需要调整
        </button>
        {value && (
          <button type="button" className={s.link} onClick={() => choose()}>
            撤销
          </button>
        )}
      </div>
      <small>
        {sample && '待核实或需要调整会暂停本页签内的美化确认。'}仅记录在本页签，不影响结算或下载。
      </small>
    </details>
  );
}

function GarmentCheck({ task, item }: { task: CommerceTask; item: Output }) {
  const frame = garmentSlotFrame(
    task.apparel,
    item.slot,
    task.brief.description,
    undefined,
    task.brief.facts,
  );
  if (!frame) return null;
  const bottom = !frame.cutout && !frame.macro && frame.kind === 'bottom';
  const placement =
    bottom &&
    frame.support &&
    {
      flat: '平铺应贴底，裤装不应留下弯曲的膝盖或迈步姿态。',
      hanger: '确认衣架与腰头接触，夹子没有穿入面料。',
      volume: '检查腰胯是否过度鼓起或残留人体轮廓。',
      model: '',
    }[frame.support];
  const check = frame.cutout
    ? '确认原来的机位和衣物形态没有改变。'
    : {
        hero: '检查最外缘、衣长、色差和不对称设计，核对缝线与扣件数量。',
        angles: frame.locked
          ? '核对原机位、垂坠和衣物立体感。'
          : frame.oblique
            ? '检查近侧和远侧是否有自然的透视变化，留意悬空投影和多出的结构。'
            : '请对照标注的实拍视图，核对朝向、接缝和结构。',
        fabric:
          frame.focus && frame.trousers
            ? '按框内实拍核对裤管数量、外缝位置与翻折宽度。留意漏掉一侧或多画一侧。'
            : '允许局部出框，核对纹理、接缝、花型和工艺，不凭放大图推断成分。',
        outfit: '核对真实比例、衣摆与松量，检查遮挡或拉扯变形。',
      }[frame.id];
  return (
    <p>
      {frame.detailIndex >= 0
        ? '对照实拍局部图 ' + (frame.detailIndex + 1) + '，取自图 ' + (frame.index + 1)
        : '对照图 ' + (frame.index + 1)}{' '}
      · {frame.title}。{check}
      {frame.degraded}
      {frame.worn &&
        frame.support !== 'model' &&
        !frame.macro &&
        !frame.cutout &&
        '逐项核对真实版型、领型、卷边、扣件数量、口袋、车线与遮挡结构，确认未把围巾、人体姿态或背景纹理带入服装。'}
      {placement}
      {frame.check}
      {frame.layers && '检查' + frame.layers.labels.join('、') + '的纹理和边缘是否误画在衣物上。'}
      {bottom && frame.view === 'side' && '请对照前后方向和侧缝，检查裤脚是否重合或裙摆是否变形。'}
      {frame.macro &&
        '确认画面严格限制在真实选区内，未扩大选区，未带入脖子、皮肤、头发、围巾或背景等无关区域。' +
          (frame.focus
            ? '生成纹理仅供展示。核对织法、针脚或印花时，请在对照中下载实拍选区。'
            : '生成纹理仅供展示。工艺与针脚请以清晰的实拍局部为准。')}
      {frame.support === 'hanger' &&
        frame.hem === 'natural' &&
        '检查挂钩受力和下缘离地距离，确认没有出现额外拖尾。'}
      {frame.focus &&
        '请核对原图' +
          garmentFocusLabel(frame.focus) +
          '的选区，尤其是相邻缝线和左右位置。针脚和扣位以实拍为准。'}
      {!frame.cutout && (frame.caution ?? '原图遮挡或模糊的部位需补图核实。')}
    </p>
  );
}
