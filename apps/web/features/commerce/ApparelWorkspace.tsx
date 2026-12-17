"use client";

import { ApparelSizes } from "./ApparelSizes";
import { DraftTextEditor } from "./DraftTextEditor";
import { sizesFromBrief } from "./apparel-sizes";

import { PreviewImage, ImageGallery } from '@/features/controls/PreviewImage';
import { CommerceSelect } from "@/features/commerce/CommerceSelect";

import { publicAssetUrl } from "@/lib/public-assets";
import {
  MAX_APPAREL_REFERENCES,
  isReferenceSize,
  APPAREL_LAYOUT_VERSION,
  apparelBriefSchema,
  type ApparelBrief,
  type ApparelTask,
  type ApparelGateway,
  type UploadReference,
} from "@zimage/domain";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { HttpApparelGateway } from "@/gateways/http-apparel-gateway";

import { ArrowRight, CircleHelp, Download, ImagePlus, Upload, X } from "lucide-react";
import {
  loadApparelDraft,
  saveApparelDraft,
  type ApparelDraft,
} from "./apparel-draft-storage";
import styles from "./apparel.module.css";
import { ApparelResultImage } from "./ApparelResultImage";
import { buildApparelModelPrompt } from "./apparel-model-prompt";
const examplePages = [
  ...Array.from({ length: 5 }, (_, index) => ({
    file: `main-${index + 1}`,
    title: `主图 ${index + 1}`,
    width: 750,
    height: 1000,
  })),
  { file: "detail-01", title: "商品首图", width: 790, height: 1227 },
  { file: "detail-03", title: "商品信息", width: 790, height: 574 },
  { file: "detail-04", title: "尺码信息", width: 790, height: 631 },
  { file: "detail-05", title: "DESIGN", width: 790, height: 1555 },
  { file: "detail-06", title: "FABRIC", width: 790, height: 1243 },
  { file: "detail-07", title: "产品展示", width: 790, height: 1334 },
];
const empty: ApparelBrief = {
  name: "",
  sku: "",
  color: "",
  composition: "",
  care: "",
  size: "",
  measurements: { length: "", chest: "", shoulder: "", sleeve: "" },
  weightRecommendation: "",
  design: "",
  fabric: "",
};
const keyOf = (ref: UploadReference) =>
  ref.file
    ? `${ref.name}:${ref.size}:${ref.file.lastModified}`
    : (ref.id ?? ref.name);
interface Props {
  gateway?: ApparelGateway;
  onDraftSaved?: (name: string, saved: boolean, shooting?: string) => void;
  sessionId: string;
  ownerKey: string;
  task?: ApparelTask;
  references: UploadReference[];
  referencesPreparing?: boolean;
  onReferenceAdd: (files: FileList) => void;
  onReferenceRemove: (index: number) => void;
  onPrepareModelPrompt?: (prompt: string, references: UploadReference[]) => boolean;
}
export function ApparelWorkspace({
  gateway,
  onDraftSaved,
  sessionId,
  ownerKey,
  task,
  references,
  referencesPreparing = false,
  onReferenceAdd,
  onReferenceRemove,
  onPrepareModelPrompt,
}: Props) {
  const storageKey = `${ownerKey}:${sessionId}:${task?.id ?? "new"}`;
  const ownerScope = useRef({ active: false, epoch: 0, storageKey, gateway });
  useLayoutEffect(() => {
    ownerScope.current = { active: true, epoch: ownerScope.current.epoch + 1, storageKey, gateway };
    return () => { ownerScope.current.active = false; ownerScope.current.epoch++; };
  }, [storageKey, gateway]);
  const captureOwner = useCallback(() => {
    const epoch = ownerScope.current.epoch;
    return () => {
      if (!ownerScope.current.active || ownerScope.current.epoch !== epoch || ownerScope.current.storageKey !== storageKey || ownerScope.current.gateway !== gateway) return false;
      try { if (gateway instanceof HttpApparelGateway) gateway.assertOwnerCurrent(); } catch { return false; }
      return true;
    };
  }, [storageKey, gateway]);
  const [draft, setDraft] = useState<ApparelDraft>(
    () =>
      loadApparelDraft(storageKey) ?? {
        brief: task?.plan.brief ?? empty,
        sizes: sizesFromBrief(task?.plan.brief ?? empty),
        shooting: "",
        crop: task?.plan.fabricCrop ?? [0.24, 0.2, 0.76, 0.57],
        roles: {},
        removed: [],
        sessionRequest: crypto.randomUUID(),
        baseRevision: task?.revision,
      },
  );
  const [busy, setBusy] = useState(false),
    [error, setError] = useState<string>(),
    [previewRun, setPreviewRun] = useState<string>();
  useEffect(() => {
    if (!captureOwner()()) return;
    try {
      saveApparelDraft(storageKey, draft);
    } catch {
      onDraftSaved?.(draft.brief.name, false, draft.shooting);
      return;
    }
    onDraftSaved?.(draft.brief.name, true, draft.shooting);
  }, [captureOwner, storageKey, draft, onDraftSaved]);
  const update = (patch: Partial<ApparelDraft>) =>
    setDraft((current) => ({ ...current, ...patch }));
  const roleOf = (ref: UploadReference) => {
    const explicit = draft.roles[keyOf(ref)];
    if (explicit) return explicit.startsWith("main-") ? "main" : explicit;
    if (!ref.id || draft.removed.includes(ref.id)) return "unused";
    const main = task?.plan.sources.mains.indexOf(ref.id) ?? -1;
    return main >= 0
      ? "main"
      : ref.id === task?.plan.sources.logo
        ? "logo"
        : task?.plan.sources.displays.some((item) => item.id === ref.id)
          ? "display"
          : "unused";
  };
  const materials = [...references];
  if (task) {
    const saved = [
      ...task.plan.sources.mains.map((id, i) => ({
        id,
        name: `主图 ${i + 1}.jpg`,
        mimeType: "image/jpeg",
        size: 0,
        status: "ready" as const,
      })),
      ...task.plan.sources.displays.map((item) => ({
        ...item,
        mimeType: "image/jpeg",
        size: 0,
        status: "ready" as const,
      })),
      {
        id: task.plan.sources.logo,
        name: "Logo.png",
        mimeType: "image/png",
        size: 0,
        status: "ready" as const,
      },
    ];
    for (const ref of saved)
      if (
        !references.some((item) => item.id === ref.id) &&
        !draft.removed.includes(ref.id)
      )
        materials.push(ref);
  }
  // The first reference is also the cover in the studio and result view.
  // Keep pick order within each role and leave the upload list intact for removal.
  const order = ["main", "display", "logo"];
  const selected = materials.filter(ref => ref.file && roleOf(ref) !== "unused")
    .sort((a, b) => order.indexOf(roleOf(a)) - order.indexOf(roleOf(b)));
  const single = selected.length === 1 ? selected[0] : undefined;
  const saved = materials.filter(ref => !ref.file && roleOf(ref) !== "unused");
  const full = selected.length >= MAX_APPAREL_REFERENCES;
  const photosBusy = busy || referencesPreparing;
  const add = (files: FileList | null, role: string) => {
    if (photosBusy || !files?.length) return;
    const list = Array.from(files),
      expected = role === "logo" ? "image/png" : "image/jpeg";
    if (
      list.some(
        (file) => file.type !== expected || !isReferenceSize(file.size),
      )
    ) {
      setError(
        `${role === "logo" ? "Logo 须为透明 PNG" : "照片须为 JPEG"}，每张不超过 10 MB。`,
      );
      return;
    }
    if (selected.length + list.length > MAX_APPAREL_REFERENCES) {
      setError(`服装生图最多支持 ${MAX_APPAREL_REFERENCES} 张参考图，还可添加 ${MAX_APPAREL_REFERENCES - selected.length} 张。`);
      return;
    }
    if (role === "logo" && (list.length > 1 || selected.some(ref => roleOf(ref) === "logo"))) {
      setError("请先移除当前 Logo 再替换。");
      return;
    }
    const keys = list.map((file) =>
      keyOf({
        file,
        name: file.name,
        size: file.size,
        mimeType: file.type,
        status: "ready",
      }),
    );
    if (
      new Set(keys).size !== keys.length ||
      keys.some((key) =>
        materials.some((ref) => keyOf(ref) === key && roleOf(ref) !== "unused"),
      )
    ) {
      setError("请为每个上传位置选择不同素材。");
      return;
    }
    update({
      roles: {
        ...draft.roles,
        ...Object.fromEntries(keys.map((key) => [key, role])),
      },
    });
    setError(undefined);
    onReferenceAdd(files);
  };
  const remove = (ref: UploadReference) => {
    setError(undefined);
    const index = references.indexOf(ref);
    if (index >= 0) onReferenceRemove(index);
    update({
      roles: { ...draft.roles, [keyOf(ref)]: "unused" },
      removed: ref.id ? [...draft.removed, ref.id] : draft.removed,
    });
  };
  const patch = (
    field: keyof Omit<ApparelBrief, "measurements">,
    value: string,
  ) => update({ brief: { ...draft.brief, [field]: value } });
  const act = async (work: (isCurrent: () => boolean) => Promise<void>) => {
    const isCurrent = captureOwner();
    if (busy || !isCurrent()) return;
    setBusy(true);
    setError(undefined);
    try {
      await work(isCurrent);
    } catch (error) {
      if (isCurrent()) setError(error instanceof Error ? error.message : "操作失败，请重试。");
    } finally {
      if (isCurrent()) setBusy(false);
    }
  };
  const prepare = () => {
    if (photosBusy || !captureOwner()() || !onPrepareModelPrompt) return;
    setError(undefined);
    try {
      const prompt = buildApparelModelPrompt(draft.brief, selected.map(roleOf), draft.sizes, draft.shooting);
      if (!onPrepareModelPrompt(prompt, selected)) setError("生图工作台已有未发送的草稿或参考图；请先处理那份草稿。");
    } catch (error) {
      setError(error instanceof Error ? error.message : "请检查服装照片与商品名称。");
    }
  };
  const run =
    task?.runs.find((item) => item.id === (previewRun ?? task.selectedRunId)) ??
    task?.runs.at(-1);
  const download = () =>
    act(async (isCurrent) => {
      if (!gateway || !task || !run) return;
      const blob = await gateway.download(task.id, {
        requestId: crypto.randomUUID(),
        revision: task.revision,
        runId: run.id,
      });
      if (!isCurrent()) return;
      const url = URL.createObjectURL(blob),
        a = document.createElement("a");
      a.href = url;
      a.download = `${task.plan.brief.name}-v${run.revision}.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    });
  const upload = (title: string, role: "main" | "display" | "logo") => (
    <label className={styles.file}>
      <Upload size={15} />
      {role === "main" ? (selected.some(ref => roleOf(ref) === role) ? "添加主图" : "上传主图") : title}
      <input
        aria-label={title}
        type="file"
        accept={role === "logo" ? "image/png" : "image/jpeg"}
        multiple={role !== "logo"}
        disabled={photosBusy}
        onChange={(event) => {
          add(event.target.files, role);
          event.target.value = "";
        }}
      />
    </label>
  );
  const material = (ref: UploadReference) => (
    <div className={styles.material} key={keyOf(ref)} title={ref.name}>
      {ref.previewUrl && <PreviewImage src={ref.previewUrl} alt={ref.name} />}
      {(!ref.previewUrl || ref !== single) && <span>{ref.name}</span>}
      <button type="button" disabled={photosBusy} aria-label={`移除 ${ref.name}`} onClick={() => remove(ref)}>
        <X size={14} />
      </button>
    </div>
  );
  const fields: Array<
    [keyof Omit<ApparelBrief, "measurements">, string, boolean?]
  > = [
    ["sku", "款号"],
    ["composition", "面料成分", true],
    ["care", "洗涤方式", true],
    ["design", "Design", true],
    ["fabric", "Fabric", true],
  ];
  const stale = Boolean(
    task &&
    draft.baseRevision !== undefined &&
    draft.baseRevision !== task.revision,
  );
  const loadLatest = () => {
    if (!task) return;
    update({
      brief: task.plan.brief,
      sizes: sizesFromBrief(task.plan.brief),
      shooting: "",
      crop: task.plan.fabricCrop,
      roles: {},
      removed: [],
      pending: undefined,
      submit: undefined,
      baseRevision: task.revision,
    });
    setError(undefined);
  };
  const example = (item: typeof examplePages[number], index: number) => (
    <PreviewImage
      key={item.file}
      previewOrder={index}
      src={publicAssetUrl(`/commerce/apparel-v2/${item.file}.${index === 0 ? "jpg" : "webp"}`)}
      alt={`原创 AI 服装示例 · ${item.title}`}
      loading={index === 0 ? "eager" : "lazy"}
      fullSource={publicAssetUrl(`/commerce/apparel-v2/${item.file}.jpg`)}
    />
  );
  return (
    <section className={styles.workspace} aria-label="服装商品图">
      <div className={styles.form}>
        <div className={styles.formScroll}>
        <header className={styles.sectionHead}>
          <h2>商品资料</h2>
          <span className={styles.tag} aria-live="polite">
            {referencesPreparing ? "正在恢复照片…" : `${selected.length} 张参考图`}
          </span>
        </header>
        {stale && (
          <p role="status">
            已有方案 v{task!.revision}。当前草稿基于 v{draft.baseRevision}
            ；加载最新方案将替换当前表单与素材选择。
            <button type="button" disabled={busy} onClick={loadLatest}>
              加载最新方案
            </button>
          </p>
        )}
        <fieldset disabled={busy} aria-label="商品照片">
          <ImageGallery>
            <div className={styles.product}>
              {single && material(single)}
              {!selected.length && <label className={styles.drop}>
                <ImagePlus size={23} />
                上传主图
                <input aria-label="主图" type="file" accept="image/jpeg" multiple disabled={photosBusy}
                  onChange={event => { add(event.target.files, "main"); event.target.value = ""; }} />
              </label>}
              <div className={styles.identity}>
                <input aria-label="商品名称" placeholder="填写商品名称" value={draft.brief.name}
                  maxLength={apparelBriefSchema.shape.name.maxLength ?? undefined}
                  onChange={event => patch("name", event.target.value)} />
                <input aria-label="颜色" placeholder="颜色（选填）" value={draft.brief.color}
                  maxLength={apparelBriefSchema.shape.color.maxLength ?? undefined}
                  onChange={event => patch("color", event.target.value)} />
                {!selected.length && <small>上传服装照片或填写商品名称</small>}
                {single && <small className={styles.photoMeta}>
                  {roleOf(single) === "logo" ? "品牌 Logo" : roleOf(single) === "display" ? "展示照片" : "商品主图"}
                  {single.previewUrl && <span title={single.name}>{single.name}</span>}
                </small>}
              </div>
              {selected.length > 1 && <div className={styles.materials}>{selected.map(material)}</div>}
            </div>
          </ImageGallery>
          {!full && <div className={styles.pickers}>
            {!!selected.length && upload("主图", "main")}
            {upload("展示照片（可选）", "display")}
            {!selected.some(ref => roleOf(ref) === "logo") && upload("透明 PNG Logo", "logo")}
          </div>}
          {!!saved.length && <details className={styles.extra}>
            <summary>历史素材 · 需重新上传才能带入工作台</summary>
            <div className={styles.materials}>{saved.map(material)}</div>
          </details>}
        </fieldset>
        <div className={styles.shooting}>
          <div className={styles.sectionHead}>
            <h3>陈列与拍摄</h3>
            <DraftTextEditor title="陈列与拍摄" label="拍摄要求" disabled={busy}
              placeholder="描述要保留的服装细节、模特姿势和拍摄背景（选填）"
              value={draft.shooting} onApply={shooting => update({ shooting })} />
          </div>
          <textarea aria-label="陈列与拍摄" rows={3} maxLength={2000} disabled={busy}
            placeholder="描述要保留的服装细节、模特姿势和拍摄背景（选填）"
            value={draft.shooting} onChange={event => update({ shooting: event.target.value })} />
        </div>
        <p className={styles.hint}><ImagePlus size={17}/>主图、展示照片和 Logo 合计最多 {MAX_APPAREL_REFERENCES} 张。照片支持 JPEG。</p>
        <ApparelSizes rows={draft.sizes} onChange={sizes => update({ sizes })} />
        <details className={styles.extra}>
          <summary>更多商品资料 <small>选填</small></summary>
          <div className={styles.fields}>
            {fields.map(([field, title, long]) => (
              <label key={field} className={long ? styles.wide : undefined}>
                {title}
                {long ? (
                  <textarea
                    aria-label={title}
                    rows={3}
                    maxLength={apparelBriefSchema.shape[field].maxLength ?? undefined}
                    value={draft.brief[field]}
                    onChange={(event) => patch(field, event.target.value)}
                  />
                ) : (
                  <input
                    aria-label={title}
                    value={draft.brief[field]}
                    maxLength={apparelBriefSchema.shape[field].maxLength ?? undefined}
                    onChange={(event) => patch(field, event.target.value)}
                  />
                )}
              </label>
            ))}
          </div>
        </details>
        </div>
        <footer className={styles.actionBar}>
          <p>将照片和描述带入生图工作台。</p>
          <p>确认生成图片后才会计费。</p>
          {error && <p role="alert" className={styles.error}>{error}</p>}
          <button type="button" className={styles.primary} disabled={photosBusy || stale || !onPrepareModelPrompt} onClick={prepare}>
            带入生图工作台 <ArrowRight size={16} />
          </button>
        </footer>
      </div>
      <aside className={styles.preview}>
        <header>
          <h2>{task?.runs.length ? "历史整套效果" : "拍摄效果示例"}</h2>
          {!task?.runs.length && <small className={styles.previewHint}>点击图片放大</small>}
          {task && task.runs.length > 0 && (
            <span>
              方案 v{task.revision} · 版式 {APPAREL_LAYOUT_VERSION}
            </span>
          )}
        </header>
        {task?.runs.length ? (
          <>
            <label>
              历史整套版本
              <CommerceSelect
                aria-label="历史整套版本"
                value={run?.id ?? ""}
                onChange={(value) => setPreviewRun(value)}
              >
                {[...task.runs].reverse().map((item) => (
                  <option key={item.id} value={item.id}>
                    v{item.revision} ·{" "}
                    {item.status === "succeeded"
                      ? `${item.assets.length} 张成品`
                      : item.status === "failed"
                        ? "失败，可重试"
                        : "执行中"}
                  </option>
                ))}
              </CommerceSelect>
            </label>
            {run?.error && <p role="alert">{run.error}</p>}
            {run?.status === "processing" && (
              <p role="status">正在排版；页面刷新后可继续同一请求。</p>
            )}
            <button
              className={styles.download}
              disabled={
                busy ||
                run?.status !== "succeeded" ||
                run.assets.some((asset) => asset.expired)
              }
              onClick={download}
            >
              <Download size={16} />
              下载原始 JPEG ZIP
            </button>
            <ImageGallery sources={run?.assets.filter(asset => !asset.expired && asset.url).map(asset => ({ src: asset.url!, alt: asset.name }))}>
              <div className={styles.results}>
                {run?.assets.map((asset) => (
                  <figure key={`${ownerKey}:${task.id}:${run.id}:${asset.id}`}>
                    {asset.expired ? (
                      <p>结果已过期</p>
                    ) : (
                      asset.url && (
                        <ApparelResultImage
                          key={asset.url}
                          url={asset.url}
                          name={asset.name}
                        />
                      )
                    )}
                    <figcaption>
                      {asset.name}
                      <br />
                      {asset.width} × {asset.height}
                    </figcaption>
                  </figure>
                ))}
              </div>
            </ImageGallery>
          </>
        ) : (
          <section className={styles.examples} aria-label="服装排版效果示例">
            <ImageGallery>
              <div className={styles.gallery}>{examplePages.slice(0, 4).map(example)}</div>
              <details className={styles.exampleNotes}>
                <summary title="示例与历史成品说明">
                  <CircleHelp size={16} /><span>示例与历史成品说明</span>
                </summary>
                <div className={styles.results}>
                  {examplePages.slice(4).map((item, index) => (
                    <figure key={item.file}>
                      {example(item, index + 4)}
                      <figcaption>{item.title} · {item.width} × {item.height}</figcaption>
                    </figure>
                  ))}
                </div>
              <p>原创 AI 示例 · 虚构商品，仅展示历史固定排版。示例资料不会填入你的方案。</p>
              <p>历史版式包含 5 张 750 × 1000 主图及 790 px 宽的详情模块。点击示例可查看原始 JPEG。</p>
              <p>当前流程根据商品资料准备中文提示词，带入生图工作台后可编辑，确认生成后计费。</p>
              <p>历史固定排版成品原定保留 90 天，实际有效期以任务记录为准。未过期的成品仍可下载。</p>
              </details>
            </ImageGallery>
          </section>
        )}
      </aside>
    </section>
  );
}
