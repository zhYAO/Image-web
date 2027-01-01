'use client';

import { useState } from 'react';
import {
  checkMarks,
  usesCoverProjection,
  usesNightCoverProjection,
  formatCredits,
  imageCreditItem,
  WorkspaceError,
  type CommerceGateway,
  type CommerceTask,
  type RetouchAccess,
} from '@zimage/domain';
import { useCredits } from '@/features/credits/CreditsProvider';
import { submitCommerceOnce } from '../commerce-submission';
import { chargeError, quote, shortage } from './billing';
import { type Output } from './delivery';
import { fromTask } from './draft';
import { type Navigate } from './Editor';
import { Reference } from './Fields';
import { ProofDetail } from './ProofDetail';
import { GarmentZoom } from './GarmentZoom';
import {
  adoptionInput,
  garmentProofCheck,
  nightProofCheck,
  hasUnconfirmedView,
  needsGarmentComparison,
  checkGarmentPrint,
  proofSelection,
  retouchRemainder,
} from './retouch-order';
import { draftLink, latestDraft, lockedDraft, persistForm } from './storage';
import { toolFor } from './tools';
import { deadlinePassed, taskActions } from './useTask';
import { comparisons, PhotoView } from './Viewer';
import s from './workbench.module.css';
import v from './retouch.module.css';

type Props = {
  held: boolean;
  owner: string;
  gateway: CommerceGateway;
  task: CommerceTask;
  items: Output[];
  access?: RetouchAccess;
  navigate: Navigate;
  busy: boolean;
  accept: (t: CommerceTask) => void;
  perform: (label: string, action: () => Promise<void>, onError?: (err: unknown) => string) => Promise<void>;
  refresh: () => Promise<void>;
  recheck: () => void;
};

export function RetouchDecision({
  held,
  owner,
  gateway,
  task,
  items,
  access,
  navigate,
  busy,
  accept,
  perform,
  refresh,
  recheck,
}: Props) {
  const credit = useCredits();
  const [identity, checkIdentity] = useState(false);
  const [view, checkView] = useState(false);
  const [seenSource, inspectSource] = useState(false);
  const [seenSample, inspectSample] = useState(false);
  const [original, loadOriginal] = useState('');
  const [decoded, decode] = useState(false);
  const [index, setIndex] = useState(0);
  const [comparison, choose] = useState('');
  const data = task.retouch!;
  const approved = data.stage === 'accepted';
  const checkShot = garmentProofCheck(task);
  const source = data.goal;
  const cover = source.slots.find((slot) => slot.id === data.sampleId)?.shoot;
  const projected = source.slots.some(
    (slot) => data.guideSlotIds.includes(slot.id) && usesCoverProjection(slot.shoot, cover),
  );
  const choice = proofSelection(task);
  // A selected paid proof can be expired or lack a verified deadline. Show
  // that receipt even when it is no longer eligible for a new approval.
  const sampleId = approved
    ? data.generationId
    : task.selections.find((s) => s.slotId === data.sampleId)?.generationId;
  const sample = task.runs
    .flatMap((run) => run.items)
    .find((i) => i.slotId === data.sampleId && i.generationId === sampleId);
  const validSample =
    (approved || !!choice) &&
    sample &&
    sample.status === 'succeeded' &&
    !sample.expired &&
    !sample.needsReview &&
    !!sample.assetExpiresAt &&
    Number.isFinite(Date.parse(sample.assetExpiresAt)) &&
    !deadlinePassed(sample.assetExpiresAt);
  const actions = taskActions(task);
  const waiting = !!actions.receipt || actions.pending || actions.review;
  const still = actions.canAdjust && !busy && !waiting;
  const products = approved
    ? items.filter((item) => item.image && !item.review && !item.image.expired && item.id !== data.sampleId)
    : [];
  const output = products.find((item) => item.id === comparison) ?? products[0];
  const picture = output ?? items.find((item) => item.id === data.sampleId);
  const marks = picture?.slot?.shoot?.styling?.marks;
  const markCheck = !approved && checkMarks(marks, picture?.proof?.inspection?.source.marks);
  const productIds = source.brief.productReferenceIds;
  const matching = picture ? comparisons(task, picture).filter((p) => productIds.includes(p.id)) : [];
  const first = matching[0]?.id;
  const labelFor = (id: string) =>
    (task.apparel && matching.find((p) => p.id === id)?.label) ?? '图 ' + (productIds.indexOf(id) + 1);
  const originals = first ? [first, ...productIds.filter((id) => id !== first)] : productIds;
  const ref = originals[index] ?? originals[0]!;
  const requiredRefs = [
    ...productIds,
    ...source.brief.styleReferenceIds,
    ...(approved && data.referenceId ? [data.referenceId] : []),
  ];
  const expiredRef = requiredRefs.some((id) => deadlinePassed(task.referenceExpiresAt?.[id]));
  const expiredSample = sample && (sample.expired || deadlinePassed(sample.assetExpiresAt));
  const unverified =
    requiredRefs.some((id) => !Number.isFinite(Date.parse(task.referenceExpiresAt?.[id] ?? ''))) ||
    (!!sample && sample.status === 'succeeded' && !Number.isFinite(Date.parse(sample.assetExpiresAt ?? '')));
  const missing = expiredRef || unverified;
  const comparable = validSample && !deadlinePassed(task.referenceExpiresAt?.[ref]);
  const supporting = ref !== originals[0];
  const ready = !held && !!choice && !supporting && original === ref && decoded && !missing && !approved;
  const closeCheck = needsGarmentComparison(task);
  const canConfirm = ready && (!closeCheck || (seenSource && seenSample));
  const inspected = canConfirm && identity && view;
  const resetChecks = () => {
    checkIdentity(false);
    checkView(false);
    inspectSource(false);
    inspectSample(false);
  };
  const remaining = retouchRemainder(task);
  const prices = task.slots
    .filter((slot) => remaining.includes(slot.id))
    .map((slot) => imageCreditItem({ ...slot, count: 1 }));
  const price = quote(credit.catalog, prices);
  const insufficient = price && credit.wallet && price.totalMinor > credit.wallet.availableMinor;
  const approve = () =>
    void perform('正在保存采纳记录…', async () => {
      if (!inspected || !choice || !still || !access?.enabled) return;
      const latest = await gateway.get(task.id);
      if (latest.id !== task.id || latest.sessionId !== task.sessionId || latest.revision !== task.revision)
        throw Error('此任务已更新，请刷新后核对。');
      const input = await adoptionInput(gateway, latest, choice);
      const saved = await gateway.save(task.id, input);
      if (
        saved.revision !== task.revision + 1 ||
        saved.retouch?.stage !== 'accepted' ||
        saved.retouch.generationId !== choice.generationId
      )
        throw Error('尚未核实采纳记录，请刷新原任务。');
      accept(saved);
    });
  const buy = () =>
    void perform(
      '正在确认报价…',
      async () => {
        if (
          !still ||
          held ||
          !price ||
          !access?.submit ||
          !credit.wallet ||
          insufficient ||
          missing ||
          (approved && !validSample)
        )
          return;
        const billing = credit.confirm(prices);
        if (!billing || billing.version !== price.version || billing.totalMinor !== price.totalMinor) {
          credit.refresh();
          throw Error('报价已变化，请重新核对后再确认。');
        }
        try {
          accept(await submitCommerceOnce(gateway, task, billing, remaining));
        } catch (e) {
          if (e instanceof WorkspaceError && e.safe.apiCode === 'price_changed') credit.refresh();
          throw e;
        } finally {
          recheck();
        }
      },
      (e) => chargeError(e, price?.totalMinor, credit.wallet),
    );
  const adjust = (raw: boolean) =>
    void perform('正在恢复原片…', async () => {
      if (!still) return;
      const existing = latestDraft(owner, toolFor(source.scene)!.id, undefined, task.id);
      if (existing && lockedDraft(owner, existing)) throw Error('有未核对的原单，请先返回原方案恢复。');
      const draft = fromTask(task, 'adjust');
      if (raw) {
        draft.retouchMode = undefined;
        draft.approvedOriginalIds = undefined;
        draft.notice = '已选原片重新规划，核对后才会下单。成功预拍仍计费，原任务及已生成图片保留。';
      }
      persistForm(owner, draft);
      navigate(draftLink(draft));
    });
  const tries = task.runs.filter((run) =>
    run.items.some(
      (item) => item.slotId === data.sampleId && item.compatibilityHash === task.slotHashes[data.sampleId],
    ),
  ).length;
  return (
    <section className={s.paper + ' ' + v.decision} aria-label="对照美化图">
      <div className={v.heading}>
        <h3>{approved ? '已采用美化图' : '先核对美化图'}</h3>
        <span>{!approved ? '第 1 步 · 单张美化' : remaining.length ? '第 2 步 · 确认余图' : '核对成品'}</span>
      </div>
      <p>
        {data.mode === 'first'
          ? '这张计入交付，采用后不会重复购买。'
          : '预拍只作参考，单独计费，不列入整套成品。'}
        {!approved && ' 未采用的成功预拍仍计费。对照使用未裁切的原始画布。'}
      </p>
      {access && !access.enabled && <p role="status">先美化已暂停，已有图片可继续查看和下载。</p>}
      {access?.enabled && !access.submit && <p role="status">新购买已暂停，确认不会触发扣费。</p>}
      {expiredRef && <p role="alert">原片或参考图已过期，请补照片再确认。已购结果仍可下载。</p>}
      {expiredSample && (
        <p role="alert">美化原画已失效，{approved ? '不能继续按此版本购买余图。' : '请改用原片或补照片。'}</p>
      )}
      {!expiredRef && !expiredSample && unverified && (
        <p role="status">图片有效期尚未核实，请刷新采纳状态后再继续。</p>
      )}
      {approved && !validSample && !expiredSample && !unverified && (
        <p role="alert">美化原画状态尚未确认，请刷新采纳状态。已购结果保留。</p>
      )}
      {comparable && sample && (
        <div className={v.compare} data-output={!!output}>
          <figure>
            <figcaption>
              实拍原片
              {originals.length > 1 && (
                <select
                  aria-label="切换实拍原片"
                  value={index}
                  onChange={(e) => {
                    setIndex(Number(e.target.value));
                    loadOriginal('');
                    resetChecks();
                  }}
                >
                  {originals.map((id, n) => (
                    <option key={id} value={n}>
                      {labelFor(id)}
                    </option>
                  ))}
                </select>
              )}
            </figcaption>
            <div
              key={ref}
              onLoadCapture={() => loadOriginal(ref)}
              onErrorCapture={() => {
                loadOriginal('');
                resetChecks();
              }}
            >
              <GarmentZoom label="实拍" onInspect={() => inspectSource(true)}>
                <Reference gateway={gateway} id={ref} name="美化前的实拍原片" className={v.image} />
              </GarmentZoom>
            </div>
            {source.apparel && original === ref && (
              <ProofDetail key={'detail-' + ref} gateway={gateway} id={ref} />
            )}
          </figure>
          <figure>
            <figcaption>美化原画</figcaption>
            <div
              onLoadCapture={() => decode(true)}
              onErrorCapture={() => {
                decode(false);
                resetChecks();
              }}
            >
              <GarmentZoom label="美化图" onInspect={() => inspectSample(true)}>
                <PhotoView
                  raw
                  gateway={gateway}
                  item={{ image: sample, label: '美化原画' }}
                  className={v.image}
                />
              </GarmentZoom>
            </div>
          </figure>
          {output && (
            <figure>
              <figcaption>
                {output.proof?.blob ? '成品预览' : '成图原画'}
                {products.length > 1 ? (
                  <select
                    aria-label="切换对照成品"
                    value={output.id}
                    onChange={(e) => {
                      choose(e.target.value);
                      setIndex(0);
                    }}
                  >
                    {products.map((item) => (
                      <option key={item.id} value={item.id}>
                        第 {item.index + 1} 张 · {item.label}
                      </option>
                    ))}
                  </select>
                ) : (
                  <small>{output.label}</small>
                )}
              </figcaption>
              <div key={[output.id, output.image?.generationId, !!output.proof?.blob].join(':')}>
                <GarmentZoom label="成品">
                  <PhotoView gateway={gateway} raw={!output.proof?.blob} item={output} className={v.image} />
                </GarmentZoom>
              </div>
            </figure>
          )}
        </div>
      )}
      {output && comparable && (
        <small>
          {output.slot?.retouch?.kind === 'guide'
            ? usesCoverProjection(output.slot.shoot, cover) ||
              usesNightCoverProjection(output.slot.shoot, cover)
              ? '对照首图核对机位、轮廓和宽高比，再对照实拍检查部件与标识。请确认场景已更换。'
              : '此图采用了已确认的美化参考，核对颜色和质感，检查是否展示了新角度或新细节。'
            : '该机位未附加美化图，请按原片核对可见面和局部。'}
        </small>
      )}
      {held && (
        <p role="alert">
          美化图已标为待核实或需要调整，暂缓采纳或生成余图。请核实后在该图的审核栏保留或撤销标记。
        </p>
      )}
      {checkShot && <p>{checkShot}</p>}
      {hasUnconfirmedView(task) && (
        <p>检查配饰是否变成印花或五金。若朝向不符或补画了遮挡处，请改回实拍视图或补图后再核对。</p>
      )}
      {markCheck && <p role="status">{markCheck}</p>}
      {validSample && !approved && access?.enabled && (
        <>
          {!missing && !held && !ready && (
            <small role="status">
              {supporting
                ? '这是辅助照片，请切回图 ' +
                  (productIds.indexOf(originals[0]!) + 1) +
                  ' 对照该机位后再确认。'
                : '请等实拍和美化原画都显示后再核对。'}
            </small>
          )}
          {closeCheck && ready && (
            <p role="status">
              {canConfirm
                ? '已查看两张大图。'
                : '请分别放大实拍和美化图后核对。' +
                  (seenSource ? '还需查看美化图。' : seenSample ? '还需查看实拍。' : '')}
              {checkGarmentPrint(task) &&
                '逐块核对图案的轮廓、字形、留白与条纹色序。逐行检查字母、贴章和单侧袖花是否缺失、改写或镜像。'}
              看不清时请补拍。
            </p>
          )}
          <label className={v.confirmation}>
            <input
              type="checkbox"
              checked={identity}
              disabled={!canConfirm || !still}
              onChange={(e) => checkIdentity(e.currentTarget.checked)}
            />
            款式、颜色、件数和关键部件与原片一致
          </label>
          <label className={v.confirmation}>
            <input
              type="checkbox"
              checked={view}
              disabled={!canConfirm || !still}
              onChange={(e) => checkView(e.currentTarget.checked)}
            />
            方向与可见面正确，未补画遮挡处的结构或纹样
          </label>
          {!closeCheck && (
            <p>
              {source.apparel
                ? '放大核对原有剪裁、扣位、口袋和接缝。'
                : '放大核对原有文字、材质、标识、磨损与接触面。'}
              {nightProofCheck(task)}
              {projected && '余图中同一可见面的环境图或留白图会参考首图的机位与比例，另选布景。'}
              {(cover?.perspective ?? 0) >= 2 &&
                '若为直立容器，请核对顶面是否只露窄边、底部是否贴地，按钮和手柄有没有换边。'}
              有疑问请补照片。
            </p>
          )}
          <div className={s.row}>
            <button type="button" className={s.primary} disabled={!inspected || !still} onClick={approve}>
              采用美化图
            </button>
            <small>只记录采纳，暂不扣费</small>
          </div>
        </>
      )}
      {approved && (
        <ol className={v.schedule}>
          {task.slots.map((slot) => (
            <li key={slot.id}>
              <span>{slot.role}</span>
              <span>
                {slot.id === data.sampleId
                  ? '沿用首图 · 已付'
                  : slot.retouch?.kind === 'guide'
                    ? '原片 + 已确认美化图'
                    : '仅按原方案取图'}
              </span>
              {remaining.includes(slot.id) && <small>待购买</small>}
            </li>
          ))}
        </ol>
      )}
      {remaining.length > 0 && !waiting && access?.submit && !task.archived && (
        <>
          {price && credit.wallet && insufficient && (
            <p role="alert">{shortage(price.totalMinor, credit.wallet.availableMinor)}</p>
          )}
          <div className={s.row}>
            <button
              className={s.primary}
              type="button"
              onClick={buy}
              disabled={
                !still ||
                held ||
                !price ||
                !credit.wallet ||
                !!insufficient ||
                missing ||
                (approved && !validSample)
              }
            >
              {approved ? '确认生成剩余 ' + remaining.length + ' 张' : '确认美化 1 张'}
              {price ? '（' + formatCredits(price.totalMinor) + ' 积分）' : ' · 等待报价'}
            </button>
            {(!price || !credit.wallet) && (
              <button type="button" className={s.link} onClick={credit.refresh}>
                刷新报价
              </button>
            )}
          </div>
        </>
      )}
      {tries >= 2 && !approved && <p>已尝试多次。若款式仍有变化，建议改用原片或补无遮挡实拍。</p>}
      {!waiting && actions.canAdjust && (
        <div className={s.row}>
          {!approved && access?.enabled && (
            <button className={s.secondary} type="button" disabled={busy} onClick={() => adjust(false)}>
              改这张或补照片
            </button>
          )}
          <button className={s.secondary} type="button" disabled={busy} onClick={() => adjust(true)}>
            {approved ? '撤销采纳，改用原片规划' : '改用原片'}
          </button>
          <button className={s.link} type="button" disabled={busy} onClick={() => void refresh()}>
            刷新采纳状态
          </button>
        </div>
      )}
      {approved && <small>修改先生成草稿，保存新版本后才会撤销采纳。原订单与已付结果保留。</small>}
    </section>
  );
}
