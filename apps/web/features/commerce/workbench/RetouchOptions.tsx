'use client';
import {
  formatCredits,
  imageCreditItem,
  retouchRoute,
  type CommercePlan,
  type RetouchMode,
  type CommerceGateway,
  type CreditCatalog,
} from '@zimage/domain';
import { PhotoCorrection } from './PhotoCorrection';
import { garmentProofCheck, hasUnconfirmedView, nightProofCheck } from './retouch-order';
import { quote } from './billing';
import { originalGarments, garmentGroupKey, primaries, supportsFirstProof } from './groups';
import { cameraUpgradeForProof, type Change, type Form } from './draft';
import { buildPlan, outputCount } from './plans';
import s from './workbench.module.css';
import v from './retouch.module.css';

function Grouping({ form, change }: { form: Form; change: Change }) {
  const photos = originalGarments(form);
  if (photos.length < 2) return null;
  const roots = primaries(form);
  const ids = photos.flatMap((p) => (p.id ? [p.id] : []));
  const initial = photos[0]!;
  return (
    <div className={v.grouping}>
      <strong>款色与视图</strong>
      <p>
        同一款同一颜色可补充不同角度。不同款色先拆成各自的草稿，实拍裁片跟随来源。尺码、Logo
        与商品资料只带到首款。
      </p>
      {!form.taskId &&
        photos.map((p, i) => (
          <label key={p.key} className={s.inline}>
            <span>
              图 {i + 1} · {p.name}
            </span>
            <select
              aria-label={`第 ${i + 1} 张的款色分组`}
              value={garmentGroupKey(form, p)}
              onChange={(e) => {
                const key = e.target.value;
                change((d) => ({
                  ...d,
                  approvedOriginalIds: undefined,
                  photos: d.photos.map((x) => {
                    if (!photos.some((photo) => photo.key === x.key)) return x;
                    const old = garmentGroupKey(d, x);
                    return { ...x, garmentGroup: x.key === p.key || old === p.key ? key : old };
                  }),
                }));
              }}
            >
              <option value={initial.key}>首款 · 图 1</option>
              {i !== 0 && <option value={p.key}>单独一款 · 图 {i + 1}</option>}
              {roots
                .filter((r) => r.key !== initial.key && r.key !== p.key)
                .map((r) => (
                  <option key={r.key} value={r.key}>
                    同图 {photos.indexOf(r) + 1} 的款色
                  </option>
                ))}
            </select>
          </label>
        ))}
      {form.retouchMode && roots.length < 2 && (
        <label className={v.confirmation}>
          <input
            type="checkbox"
            disabled={ids.length !== photos.length}
            checked={ids.join() === form.approvedOriginalIds?.join()}
            onChange={() =>
              change((d) => ({
                ...d,
                approvedOriginalIds: ids.join() === d.approvedOriginalIds?.join() ? undefined : ids,
              }))
            }
          />
          已核对全部实拍属于同款同色，已检查可见面、配饰与遮挡，局部没有串款
        </label>
      )}
    </div>
  );
}
export function RetouchOptions({
  form,
  gateway,
  change,
  plan,
  basePlan,
  catalog,
  available,
  split,
  sourceCheck,
}: {
  form: Form;
  gateway: CommerceGateway;
  change: Change;
  plan?: CommercePlan;
  basePlan?: CommercePlan;
  catalog?: CreditCatalog;
  available: boolean;
  split: boolean;
  sourceCheck?: { verified: boolean; update: (checked: boolean) => void };
}) {
  const proof = plan?.retouch;
  const checkNight = nightProofCheck(plan);
  const goal = proof?.goal;
  const checkShot = plan && garmentProofCheck(plan, form.photos);
  const apparel = form.tool === 'apparel-catalog';
  const current = form.retouchMode ?? (form.backgroundOnly ? 'background' : 'direct');
  const count = outputCount(form);
  const clean =
    apparel &&
    count === 1 &&
    form.apparel.selected.some((m) => m === 'hero' || m === 'angles') &&
    !form.apparel.legacyCamera;
  const noWhole =
    apparel && !form.apparel.selected.some((id) => id === 'hero' || id === 'angles' || id === 'outfit');
  const special = form.clone.mode === 'faithful' && form.tool === 'clone';
  const firstSupported = supportsFirstProof(form);
  const incompatible = (count > 0 || split) && form.retouchMode === 'first' && !firstSupported;
  const showPrice = count > 0 && !noWhole && !special && (form.retouchMode !== 'first' || firstSupported);
  const source = goal ?? plan ?? basePlan;
  function check(mode: RetouchMode) {
    // The user can still be filling out an incomplete draft. Check the real
    // plan as soon as it is available without making mode changes a dead end.
    if (!source || form.backgroundOnly || special || noWhole) return;
    const upgrade = cameraUpgradeForProof(form);
    if (upgrade) return { issue: upgrade };
    try {
      // A direct set or delivered cover can have a camera that is unavailable
      // for separate references. Validate the actual switch, not its old lens.
      const target =
        mode === 'reference' && current !== 'reference' && (source.editor?.direction?.styling ?? 0) >= 6
          ? buildPlan({ ...form, retouchMode: mode }).retouch!.goal
          : source;
      return {
        route: retouchRoute(target, mode, proof?.mode === mode ? form.previousPlan?.retouch : undefined),
      };
    } catch (e) {
      return { issue: e instanceof Error ? e.message : '请先核对实拍和画面要求。' };
    }
  }
  const first = firstSupported ? check('first') : undefined;
  const reference = check('reference');
  const warnings = [...new Set([first?.issue, reference?.issue].filter(Boolean))];
  const recommend = firstSupported && available && !first?.issue && !special && !form.taskId;
  const direct = { id: 'direct', name: '直接用原片', note: '按原方案生成全部图位' } as const;
  const cover = {
    id: 'first',
    name: '美化首图',
    note: recommend ? '推荐 · 先拍一张，采用后计入成品' : '先拍一张，采用后计入成品',
  } as const;
  const options = [
    ...(recommend
      ? [cover, direct]
      : firstSupported || (incompatible && available)
        ? [direct, cover]
        : [direct]),
    ...(!noWhole && !special
      ? ([{ id: 'reference', name: '单独美化作参考', note: '先预拍一张，费用另计' }] as const)
      : []),
    ...(clean || form.backgroundOnly
      ? ([{ id: 'background', name: '只换背景', note: '锁定原机位、光影和姿态' }] as const)
      : []),
  ] as const;
  const estimate =
    goal &&
    plan &&
    quote(
      catalog,
      [...goal.slots, ...(proof.mode === 'reference' ? plan.slots : [])].map((slot) =>
        imageCreditItem({ ...slot, count: 1 }),
      ),
    );
  const warning = (proof?.mode === 'first' ? first : reference)?.route?.warning;
  return (
    <div className={v.options}>
      {apparel && <Grouping form={form} change={change} />}
      <PhotoCorrection gateway={gateway} photos={form.photos} />
      {incompatible && <p role="status">当前方案不支持美化首图，请恢复全貌首图或选择直接用原片。</p>}
      {split && (form.retouchMode === 'reference' || incompatible) ? (
        <div className={v.terms}>
          {form.retouchMode === 'reference' && (
            <p>当前仅估算成品费用。各款单独美化作参考的预拍费用另计，拆分后逐件确认。</p>
          )}
          <button
            type="button"
            className={s.link}
            onClick={() => change((d) => ({ ...d, retouchMode: undefined }))}
          >
            改为直接用原片
          </button>
        </div>
      ) : (
        split &&
        firstSupported &&
        !form.backgroundOnly &&
        (available || form.retouchMode === 'first') && (
          <label className={v.confirmation}>
            <input
              type="checkbox"
              checked={form.retouchMode === 'first'}
              onChange={(e) => {
                const enabled = e.currentTarget.checked;
                change((d) => ({ ...d, retouchMode: enabled ? 'first' : undefined }));
              }}
            />
            每款先美化首图，拆分免费，各款另行确认。预拍成功即计费，采用后计入成品。
          </label>
        )
      )}
      {!split && (count > 0 || form.retouchMode) && (
        <>
          <div className={v.heading}>
            <h3>商品展示方式</h3>
            {proof && (
              <span>整套预估 {estimate ? formatCredits(estimate.totalMinor) + ' 积分' : '待核价'}</span>
            )}
          </div>
          <div className={v.modes}>
            {options.map((option) => (
              <label key={option.id}>
                <input
                  type="radio"
                  name={'treatment-' + form.id}
                  checked={current === option.id}
                  disabled={
                    (option.id !== 'direct' && !available) ||
                    (option.id === 'first' && (incompatible || !!first?.issue)) ||
                    (option.id === 'reference' && !!reference?.issue)
                  }
                  onChange={() =>
                    change((d) => ({
                      ...d,
                      backgroundOnly: option.id === 'background' || undefined,
                      retouchMode: option.id === 'first' || option.id === 'reference' ? option.id : undefined,
                    }))
                  }
                />
                <span>
                  <strong>{option.name}</strong>
                  <small>{option.note}</small>
                </span>
              </label>
            ))}
          </div>
          {warnings.map((message) => (
            <p key={message}>{message}</p>
          ))}
          {apparel && !noWhole && <small>原片已平整可沿用原片。免费校正只另存副本，不改变生图依据。</small>}
          {apparel && form.apparel.selected.includes('fabric') && (
            <p>工艺微距仍由 AI 生成。核对花纹和针脚时，请框选清晰细节，选择“下载实拍局部”。</p>
          )}
          {noWhole && form.apparel.selected.includes('size') && <p>尺码图按原资料排版，无需美化。</p>}
          {special && <p>高度复刻沿用指定构图和参考顺序。</p>}
          {form.retouchMode && showPrice && (
            <div className={v.terms} aria-live="polite">
              <p>
                {form.retouchMode === 'reference'
                  ? `预拍 1 张只供参考，另拍 ${count} 张成品。采用后单独确认成品报价。`
                  : count === 1
                    ? '美化首图计入成品，采用后无需再拍。'
                    : `首图计入成品，共 ${count} 张。采用后确认余图报价，最多再拍 ${count - 1} 张。`}
                预拍成功即计费，未采用也会保留预拍记录。
              </p>
              {goal && (
                <p>
                  {proof.guideSlotIds.length
                    ? '会参考美化效果的图位有' +
                      goal.slots
                        .filter((item) => proof.guideSlotIds.includes(item.id))
                        .map((s) => s.role)
                        .join('、') +
                      '。'
                    : '没有需要附加美化图的图位。'}
                  实物结构始终以原片为准。{warning}
                </p>
              )}
              {checkNight && <p>{checkNight}</p>}
              {!!proof?.guideSlotIds.length && (
                <p>采纳时转存美化图会占用一次上传额度。原画超过 10 MB 或名额不足时，可保留预拍，改用原片。</p>
              )}
              {plan && hasUnconfirmedView(plan) && (
                <p>
                  上身参考和自动判断不能保证拍摄方向。只看见侧面或背面，请先在相应照片上选好视图。
                  {checkShot}
                  分清独立配饰与衣物自带的装饰。关键部位被挡住或超出画面时，请先补同款清晰照片。
                </p>
              )}
              {!hasUnconfirmedView(plan) && checkShot && <p>{checkShot}</p>}
              {sourceCheck && (
                <label className={v.confirmation}>
                  <input
                    type="checkbox"
                    checked={sourceCheck.verified}
                    onChange={(event) => sourceCheck.update(event.currentTarget.checked)}
                  />
                  已核对可见面和配饰，关键结构能从实拍中看清
                </label>
              )}
              <small>无色卡时请人工核对色差、文字与细小结构。</small>
            </div>
          )}
        </>
      )}
    </div>
  );
}
