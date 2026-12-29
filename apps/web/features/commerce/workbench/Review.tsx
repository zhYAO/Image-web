'use client';
import { useState } from 'react';
import { z } from 'zod';
import {
  inspectionSchema,
  inspectPair,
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
  for (const item of items) {
    const a = item.proof?.inspection;
    if (!a) continue;
    const warnings: string[] = [];
    if (item.frame?.fit === 'cover') warnings.push('手动裁切可能移除边缘内容，请核对主体、标识和文案。');
    if (item.slot?.shoot && !task.apparel) {
      const expected = shotCamera(task.brief, item.slot, task.slots).expectedAxis;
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
      if (edges.length)
        warnings.push(kind + edges.map((e) => edgeLabel[e]).join('、') + '边有明显轮廓，请检查是否有意出框');
    }
    for (const sibling of items) {
      if (!sibling.proof?.inspection || sibling.id === item.id) continue;
      const skip = !!task.apparel || isFixed(sibling) || isFixed(item) || sameModule(item, sibling);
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

const status = z.enum(['keep', 'adjust']);
function read(key: string) {
  try {
    return status.safeParse(sessionStorage.getItem(key)).data;
  } catch {
    return;
  }
}

export function Review({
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
  const value = Object.hasOwn(local, key) ? local[key] : read(key);
  const choose = (v?: z.infer<typeof status>) => {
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
      data-level={value === 'adjust' || (notes.length && !value) ? 'check' : 'normal'}
    >
      <summary>
        {value === 'adjust'
          ? '有问题，暂不用于上架'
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
      <p>
        请对照样品，检查款式、件数、朝向、标记、风格和边缘。
        {item.slot?.exactText ? '逐字核对「' + item.slot.exactText + '」。' : '检查有无多余文字。'}
      </p>
      {notes.some((n) => /重复|相似|接近|仅改变了位置|布景方案相同/.test(n)) && (
        <p>
          相似提示仅供筛查。
          {item.slot?.shoot?.staging?.kind === 'context'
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
        <button type="button" className={s.link} onClick={() => choose('adjust')}>
          需要调整
        </button>
        {value && (
          <button type="button" className={s.link} onClick={() => choose()}>
            撤销
          </button>
        )}
      </div>
      <small>仅记录在本页签，不影响结算或下载。</small>
    </details>
  );
}
