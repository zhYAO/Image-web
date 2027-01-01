'use client';
import {
  candidateDirections,
  differentDimensions,
  planShot,
  settingLabel,
  shotCamera,
  compileCommerceSlot,
  type CommercePlan,
  type SampleProfile,
} from '@zimage/domain';
import { type Form, type Change, usesPhoto } from './draft';
import { cameraScope, usesDraftScenes, shootText } from './plans';
import { numberOf } from './tools';
import { freshSet, primaries } from './groups';
import type { useSampleReports } from './useSampleReports';
import s from './workbench.module.css';

const tone = { warm: '暖色', cool: '冷色', green: '绿色', neutral: '低彩度', violet: '紫色' };
const ground = { light: '明亮背景', dark: '深色背景', mixed: '混合背景', clear: '透明背景' };
const light = { low: '暗调', bright: '高调', mid: '中间调' };
const observed = (p: SampleProfile) =>
  '样片观察 · ' + tone[p.tone] + '为主 · ' + ground[p.ground] + ' · ' + light[p.light];
function duplicateWarning(form: Form) {
  const seen = new Set<string>();
  for (const p of form.photos.filter((p) => usesPhoto(form, p))) {
    const fingerprint = p.report?.profile.fingerprint ?? p.id;
    if (fingerprint && seen.has(fingerprint)) return '发现重复素材。请核对是否要逐图生成，或移除重复参考。';
    if (fingerprint) seen.add(fingerprint);
  }
}
function alternative(plan: CommercePlan, index: number) {
  const d = plan.editor!.direction!,
    slot = plan.slots[index]!;
  const current = d.override?.[slot.id] ?? d.variant;
  if (slot.instruction.trim()) return;
  const compiled = compileCommerceSlot(plan.brief, slot, plan.templateId, plan.slots);
  for (let delta = 1; delta < 16; delta++) {
    const variant = (current + delta) % 16;
    const test = {
      ...plan,
      editor: { ...plan.editor!, direction: { ...d, override: { ...d.override, [slot.id]: variant } } },
    };
    const candidate = planShot(test, slot, index);
    const proposed = { ...slot, shoot: candidate };
    if (
      !slot.module &&
      d.cameraVersion === 4 &&
      (candidate.source === 'sample' || candidate.source === 'suggested') &&
      plan.slots.some(
        (s) =>
          s.id !== slot.id &&
          (s.shoot?.source === 'sample' || s.shoot?.source === 'suggested') &&
          s.shoot.environment === candidate.environment,
      )
    )
      continue;
    try {
      if (compiled === compileCommerceSlot(plan.brief, proposed, plan.templateId, plan.slots)) continue;
    } catch {
      continue;
    }
    if (
      plan.slots.every(
        (other) =>
          !other.shoot ||
          (slot.module && slot.module === other.module) ||
          other.shoot.source === 'white' ||
          other.shoot.source === 'faithful' ||
          (differentDimensions(candidate, other.shoot).length >= 2 &&
            (candidate.composition !== other.shoot.composition || candidate.light !== other.shoot.light)),
      )
    )
      return variant;
  }
}
export function DirectionReview({
  form,
  change,
  reports,
  plan,
  grouped,
}: {
  grouped?: boolean;
  form: Form;
  change: Change;
  reports: ReturnType<typeof useSampleReports>;
  plan?: CommercePlan;
}) {
  const root = primaries(form)[0] ?? form.photos.find((p) => p.role === 'style');
  if (!root || form.tool === 'apparel-catalog') return null;
  const report = root.report,
    profile = report?.profile,
    d = plan?.editor?.direction;
  const duplicate = duplicateWarning(form);
  const choices = candidateDirections(
    profile,
    form.description,
    root.key,
    report?.recent,
    report?.usedScenes,
    freshSet(form),
  );
  const next = choices.find((v) => v !== d?.variant);
  const automatic = plan?.slots.find(
    (s) => s.shoot?.source === 'sample' || s.shoot?.source === 'suggested',
  )?.shoot;
  const matched = plan?.slots.some((s) => s.shoot?.source === 'faithful');
  const locked =
    matched ||
    !!plan?.brief.styleReferenceIds.length ||
    (form.tool === 'product-set' && form.set.mode === 'custom' && !d?.sampleScene);
  const repeated = plan?.slots.some(
    (s) =>
      s.shoot &&
      ['sample', 'suggested'].includes(s.shoot.source) &&
      (d?.avoidScenes ?? report?.usedScenes)?.includes(s.shoot.environment),
  );
  const cameras =
    d?.cameraVersion === 4 && plan
      ? plan.slots
          .filter((s) => s.shoot?.staging?.revision === 4 && s.outputSpec !== 'mobile')
          .map((s) => shotCamera(plan.brief, s, plan.slots).view!)
      : [];
  const constrained = cameras.length > 0 && cameras.every((v) => v.lockedGroup);
  const fixed =
    (!automatic && cameras.length > 0 && cameras.every((v) => v.fixed)) ||
    plan?.slots.every(
      (s) => s.instruction.trim() || s.shoot?.source === 'white' || s.shoot?.source === 'faithful',
    );
  return (
    <div className={s.group}>
      <div className={s.inline}>
        {reports.failed ? (
          <>
            <b>部分图片观察失败，未调用付费模型。</b>
            <button type="button" className={s.link} onClick={reports.retry}>
              重新观察
            </button>
            <button type="button" className={s.link} onClick={reports.manual}>
              改用手工策划
            </button>
          </>
        ) : reports.pending ? (
          <span role="status">正在免费观察原图色彩与光影…</span>
        ) : grouped ? (
          <small>
            {form.manual
              ? '手工策划，拆分后可分别指定每件商品的拍摄要求。'
              : '每件商品单独策划，拆分后可分别核对分镜。'}
          </small>
        ) : profile ? (
          <>
            <b>{observed(profile)}</b>
            <div className={s.palette} role="img" aria-label="样品摄影色板">
              {profile.palette.map((color) => (
                <span key={color} style={{ background: '#' + color }} />
              ))}
            </div>
            {!!report.recent.length && <small>已参考近期 {report.recent.length} 份同图方案</small>}
            {!!report.adjacentScenes?.length && <small>已参考近期其他样品，尽量错开场景</small>}
          </>
        ) : (
          <small>手工策划 · 按原图与填写内容拍摄，不推测商品功能。</small>
        )}
        {automatic?.styling?.subject === 'unknown' && (
          <small>未确认单一用途，按实拍线索选择中性展示。可补充品类、材质或指定场景。</small>
        )}
        {!reports.pending && reports.incomplete > 0 && (
          <>
            <small role="status">
              {grouped ? reports.incomplete + ' 件商品的' : ''}历史记录未完整读取，部分取景可能重复。
            </small>
            {reports.refreshHistory && (
              <button type="button" className={s.link} onClick={reports.refreshHistory}>
                重新读取历史
              </button>
            )}
          </>
        )}
      </div>
      {!grouped && profile?.clarity === 'limited' && (
        <p className={s.reason}>选区较小或对比度低，请补拍细节。当前只按清楚可见的外观规划。</p>
      )}
      {form.photos.some(
        (p) => usesPhoto(form, p) && p.role === 'product' && !p.region && p.report?.profile.geometry?.busy,
      ) && <p className={s.reason}>原图纹理密集，可能包含多件商品或杂物。请核对主角，必要时框选或补拍。</p>}
      {duplicate && <p className={s.reason}>{duplicate}</p>}
      {d && plan && !reports.pending && (
        <>
          {cameras.length > 1 && cameras.length <= 5 && !constrained && (
            <small>本组取景 · {cameras.map((v) => v.label).join(' → ')}</small>
          )}
          {constrained && cameras.length > 1 && (
            <p className={s.reason}>
              机位或构图已限定，成片可能相似。可调整单张要求、放宽构图限制或减少张数。
            </p>
          )}
          <div className={s.inline}>
            {!fixed && (
              <button
                type="button"
                className={s.secondary}
                onClick={() => {
                  const position = choices.indexOf(d.variant);
                  const variant = position === -1 ? next : choices[(position + 1) % choices.length];
                  // A hand-picked direction is no longer an automatic split assignment.
                  change((f) => ({ ...f, variant, arrangement: undefined, alternatives: undefined }));
                }}
              >
                {locked ? '更换整组取景' : '换一种风格'}
              </button>
            )}
            {!locked && !fixed && (
              <label>
                策划方向　
                <select
                  className={s.shootSelect}
                  aria-label="策划方向"
                  value={d.variant}
                  onChange={(e) =>
                    change((f) => ({
                      ...f,
                      variant: Number(e.target.value),
                      arrangement: undefined,
                      alternatives: undefined,
                    }))
                  }
                >
                  {[...new Set([d.variant, ...choices.slice(0, 3), ...(report?.recent ?? [])])].map((v) => (
                    <option key={v} value={v}>
                      {settingLabel(v, automatic)}
                      {report?.recent.includes(v) ? ' · 沿用历史' : ''}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {profile && !locked && (
              <label>
                <input
                  type="checkbox"
                  checked={d.keepMood}
                  onChange={(e) => change((f) => ({ ...f, keepMood: e.target.checked }))}
                />{' '}
                保留原片光影特征
              </label>
            )}
            {!!plan.brief.productReferenceIds.length && (
              <label>
                朝向　
                <select
                  className={s.shootSelect}
                  value={d.orientation}
                  onChange={(e) =>
                    change((f) => ({ ...f, orientation: e.target.value as Form['orientation'] }))
                  }
                >
                  {Object.entries({
                    auto: '按原图和描述',
                    'toe-left': '鞋头朝左',
                    'toe-right': '鞋头朝右',
                    'handle-left': '杯柄朝左',
                    'handle-right': '杯柄朝右',
                  }).map(([key, name]) => (
                    <option key={key} value={key}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <small>
            锁定实物外观、部件与真实标记。
            {locked ? '保留指定参考，变化范围受其约束。' : '环境和取景为建议，可免费调整。'}
            下单前请核对使用授权、朝向和完整性。
          </small>
          {!!root.otherDraftScenes?.length && usesDraftScenes(form, root) && (
            <p className={s.reason}>这次策划也参考了当前浏览器中其他草稿的布景，优先错开同一位置的取景。</p>
          )}
          {root.otherDraftCameras && cameraScope(form) === root.otherDraftCameras.scope && !fixed && (
            <p className={s.reason}>已参考当前浏览器的其他草稿，优先错开拍摄角度和取景距离。</p>
          )}
          {repeated && (
            <p className={s.reason}>部分场景与近期或同批方案接近，可换取景、调整单张要求，或保留当前方案。</p>
          )}
          {fixed && !matched && !constrained && (
            <p>各张画面已指定。要改变差异程度，请编辑单张要求或解除固定场景。</p>
          )}
          <details className={s.bindings}>
            <summary>查看 {plan.slots.length} 张分镜与原图归属</summary>
            {plan.slots.map((slot, index) => {
              const changeable =
                !fixed && !matched && slot.shoot?.source !== 'white' && slot.outputSpec !== 'mobile';
              const variant = changeable ? alternative(plan, index) : undefined;
              return (
                <div key={slot.id} className={s.bindingRow}>
                  <div className={s.grow} data-testid={'shoot-' + (index + 1)}>
                    <b>
                      {numberOf(index)} · {slot.role}
                      {slot.outputSpec === 'mobile'
                        ? ' · 移动'
                        : slot.outputSpec === 'desktop'
                          ? ' · 桌面'
                          : ''}
                    </b>
                    <p>{slot.instruction ? '指定画面 · ' + slot.instruction : shootText(plan, index)}</p>
                    {slot.instruction && slot.shoot?.staging?.revision === 4 && (
                      <small>{shootText(plan, index)}</small>
                    )}
                    <small>
                      {slot.referenceIds
                        .map((id) => {
                          const i = d.inputs.findIndex((input) => input.id === id);
                          const label = {
                            primary: '商品',
                            member: '成员',
                            supplement: '补充',
                            background: '背景',
                            style: '风格',
                          }[d.inputs[i]!.role];
                          return label + ' ' + (i + 1);
                        })
                        .join(' · ')}{' '}
                      {slot.targetWidth && ' · ' + slot.targetWidth + '×' + slot.targetHeight}
                    </small>
                  </div>
                  {form.retained?.includes(slot.id) && (
                    <label>
                      <input
                        type="checkbox"
                        checked={form.forceSlots?.includes(slot.id) ?? false}
                        onChange={(e) =>
                          change((f) => ({
                            ...f,
                            forceSlots: e.target.checked
                              ? [...(f.forceSlots ?? []), slot.id]
                              : (f.forceSlots ?? []).filter((id) => id !== slot.id),
                          }))
                        }
                      />
                      即使相同也重拍第 {index + 1} 张
                    </label>
                  )}
                  {variant !== undefined && (
                    <button
                      type="button"
                      className={s.link}
                      onClick={() =>
                        change((f) => ({
                          ...f,
                          alternatives: {
                            ...f.alternatives,
                            ...Object.fromEntries(
                              plan.slots
                                .filter((s) => s.id === slot.id || (s.module && s.module === slot.module))
                                .map((s) => [s.id, variant]),
                            ),
                          },
                        }))
                      }
                    >
                      {slot.module ? '换模块取景' : '换这张'}
                      <span className={s.srOnly}>，第 {index + 1} 张</span>
                    </button>
                  )}
                </div>
              );
            })}
          </details>
        </>
      )}
    </div>
  );
}
