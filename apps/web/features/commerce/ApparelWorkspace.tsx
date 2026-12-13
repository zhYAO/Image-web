"use client";

import Link from "next/link";
import { CopyImages, useCopyImages } from './copy-images';
import type { CommerceWizardProps } from './CommerceWizard';
import { CreativeTextField } from './CreativeTextField';
import { isLocalCommerceDraft } from '@/features/workspace/workspace-route';

import { PreviewImage, ImageGallery } from '@/features/controls/PreviewImage';

import { publicAssetUrl } from "@/lib/public-assets";
import {
  apparelBriefSchema,
  type ApparelBrief,
  type UploadReference,
} from "@zimage/domain";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { Upload, X } from "lucide-react";
import {
  loadApparelDraft,
  saveApparelDraft,
  type ApparelDraft,
} from "./apparel-draft-storage";
import styles from "./apparel.module.css";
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

interface Props extends Partial<Pick<CommerceWizardProps, 'gateway' | 'ensureSession'>> {
  sessionId: string;
  ownerKey: string;
  references: UploadReference[];
  onReferenceAdd: (files: FileList) => void;
  onReferenceRemove: (index: number) => void;
  onPrepareModelPrompt?: (prompt: string, references: UploadReference[]) => boolean;
}

export function ApparelWorkspace({
  gateway, ensureSession,
  sessionId,
  ownerKey,
  references,
  onReferenceAdd,
  onReferenceRemove,
  onPrepareModelPrompt,
}: Props) {
  const storageKey = `${ownerKey}:${sessionId}:new`;
  const ownerScope = useRef({ active: false, epoch: 0, storageKey });
  useLayoutEffect(() => {
    ownerScope.current = { active: true, epoch: ownerScope.current.epoch + 1, storageKey };
    return () => { ownerScope.current.active = false; ownerScope.current.epoch++; };
  }, [storageKey]);
  const captureOwner = useCallback(() => {
    const epoch = ownerScope.current.epoch;
    return () =>
      ownerScope.current.active &&
      ownerScope.current.epoch === epoch &&
      ownerScope.current.storageKey === storageKey;
  }, [storageKey]);
  const [draft, setDraft] = useState<ApparelDraft>(
    () =>
      loadApparelDraft(storageKey) ?? {
        brief: empty,
        roles: {},
      },
  );
  const [error, setError] = useState<string>();
  useEffect(() => {
    if (!captureOwner()()) return;
    try {
      saveApparelDraft(storageKey, draft);
    } catch {}
  }, [captureOwner, storageKey, draft]);
  const update = (patch: Partial<ApparelDraft>) =>
    setDraft((current) => ({ ...current, ...patch }));
  const roleOf = (ref: UploadReference) => draft.roles[keyOf(ref)] ?? "unused";
  const materials = [...references];
  const group = (role: string) =>
    materials.filter((ref) => roleOf(ref) === role);
  const add = (files: FileList | null, role: string) => {
    if (!files) return;
    const list = Array.from(files),
      expected = role === "logo" ? "image/png" : "image/jpeg";
    if (
      list.some(
        (file) => file.type !== expected || file.size > 10 * 1024 * 1024,
      )
    ) {
      setError(
        `${role === "logo" ? "Logo 须为透明 PNG" : "照片须为 JPEG"}，每张不超过 10 MB。`,
      );
      return;
    }
    if (materials.filter((ref) => ref.file && roleOf(ref) !== "unused").length + list.length > 4) {
      setError("生图最多支持 4 张参考图。");
      return;
    }
    if (group(role).filter((ref) => ref.file).length + list.length > (role === "display" ? 4 : 1)) {
      setError(
        role === "display"
          ? "展示照片最多 4 张。"
          : "请先移除当前图片再替换。",
      );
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
    const index = references.indexOf(ref);
    if (index >= 0) onReferenceRemove(index);
    update({
      roles: { ...draft.roles, [keyOf(ref)]: "unused" },
    });
  };
  const patch = (
    field: keyof Omit<ApparelBrief, "measurements">,
    value: string,
  ) => update({ brief: { ...draft.brief, [field]: value } });
  const prepare = () => {
    if (!captureOwner()() || !onPrepareModelPrompt) return;
    setError(undefined);
    try {
      const selected = materials.filter((ref) => ref.file && roleOf(ref) !== "unused");
      const prompt = buildApparelModelPrompt(apparelBriefSchema.parse(draft.brief), selected.map(roleOf));
      if (!onPrepareModelPrompt(prompt, selected)) setError("生图工作台已有未发送的草稿或参考图；请先处理那份草稿。");
    } catch (error) {
      setError(error instanceof Error && error.name !== "ZodError" ? error.message : "请填写必填商品资料，并检查字数限制。");
    }
  };
  const upload = (title: string, role: string) => (
    <div className={styles.upload} key={role}>
      <strong>{title}</strong>
      {group(role).map((ref) => (
        <div className={styles.material} key={keyOf(ref)}>
          {ref.previewUrl && (
            <PreviewImage
              src={ref.previewUrl}
              alt={ref.name}
              width={58}
              height={70}
              style={{ objectFit: "cover" }}
            />
          )}
          <span>{ref.name}</span>
          <button
            type="button"
            aria-label={`移除 ${ref.name}`}
            onClick={() => remove(ref)}
          >
            <X size={14} />
          </button>
        </div>
      ))}
      <label className={styles.file}>
        <Upload size={14} />
        {group(role).length ? "添加照片" : "上传图片"}
        <input
          aria-label={title}
          type="file"
          accept={role === "logo" ? "image/png" : "image/jpeg"}
          multiple={role === "display"}
          disabled={role !== "display" && group(role).some((ref) => ref.file)}
          onChange={(event) => {
            add(event.target.files, role);
            event.target.value = "";
          }}
        />
      </label>
    </div>
  );
  const copySession = useRef(crypto.randomUUID());
  const copyImages = useCopyImages({
    sessionId, gateway, keyOf,
    references: materials.filter(r => roleOf(r).startsWith('main-') || roleOf(r) === 'display'),
    roleOf: () => 'product',
    target: async () => {
      if (!isLocalCommerceDraft(sessionId)) return sessionId;
      if (!ensureSession) throw Error('暂时无法创建会话。');
      return ensureSession(draft.brief.name || '服装商品图片', copySession.current);
    },
  });
  const fields: Array<
    [keyof Omit<ApparelBrief, "measurements">, string, boolean?]
  > = [
    ["sku", "款号"],
    ["name", "商品名称"],
    ["color", "颜色"],
    ["composition", "面料成分", true],
    ["care", "洗涤方式", true],
    ["size", "上架尺码"],
    ["weightRecommendation", "体重推荐"],
    ["design", "Design", true],
    ["fabric", "Fabric", true],
  ];
  return (
    <div className={styles.page}>
      <nav className={styles.breadcrumb} aria-label="工具导航"><Link href="/create">工具目录</Link><span>/</span><h1>服装商品图片</h1></nav>
    <section className={styles.workspace}>
      <div className={styles.form}>
        <div className={styles.formScroll}>
        <header>
          <h1>服装商品图片</h1>
          <p>根据商品资料准备中文生图提示词。在生图工作台发送后才生图，按模型计费。</p>
        </header>
        <fieldset>
          <legend>商品照片</legend>
          <p>参考图可选，最多 4 张。</p>
          <div className={styles.mains}>
            {Array.from({ length: 5 }, (_, i) =>
              upload(`主图 ${i + 1}`, `main-${i}`),
            )}
          </div>
          {upload("展示照片（可选）", "display")}
          {upload("透明 PNG Logo", "logo")}
        </fieldset>
        <fieldset>
          <legend>商品资料</legend>
          <CopyImages.Provider value={copyImages}>
          <div className={styles.fields}>
            {fields.map(([field, title, long]) => (
              <label key={field} className={long ? styles.wide : undefined}>
                {title}
                {long || field === 'name' || field === 'color' ? (
                  <CreativeTextField
                    field={field === 'design' || field === 'fabric' ? 'description' : 'facts'}
                    context={field === 'design' ? '服装设计细节' : field === 'fabric' ? '面料可见纹理，不推断成分' : title}
                    productContext={{ name: draft.brief.name.slice(0, 160), facts: draft.brief.composition, scene: 'apparel-catalog' }}
                    aria-label={title} multiline={long} rows={3} maxLength={field === 'name' ? 160 : field === 'composition' ? 1000 : long ? 2000 : 200}
                    allowOptimization={Boolean(draft.brief[field].trim()) || !['composition','care'].includes(field)}
                    value={draft.brief[field]} onChange={text => patch(field, text)}
                  />
                ) : (
                  <input aria-label={title} value={draft.brief[field]} maxLength={200}
                    onChange={(event) => patch(field, event.target.value)} />
                )}
              </label>
            ))}
            {(["length", "chest", "shoulder", "sleeve"] as const).map(
              (field, i) => (
                <label key={field}>
                  {["衣长", "胸围", "肩宽", "袖长"][i]}
                  <input
                    aria-label={["衣长", "胸围", "肩宽", "袖长"][i]}
                    value={draft.brief.measurements[field]}
                    maxLength={80}
                    onChange={(event) =>
                      update({
                        brief: {
                          ...draft.brief,
                          measurements: {
                            ...draft.brief.measurements,
                            [field]: event.target.value,
                          },
                        },
                      })
                    }
                  />
                </label>
              ),
            )}
          </div>
          </CopyImages.Provider>
        </fieldset>
        </div>
        <footer className={styles.actionBar}>
        {error && (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        )}
        <div className={styles.actions}>
          <button type="button" className={styles.primary} disabled={!onPrepareModelPrompt} onClick={prepare}>
            前往生图工作台
          </button>
        </div>
        </footer>
      </div>
      <aside className={`${styles.preview} ${styles.previewWithExamples}`}>
        <header>
          <div><span className={styles.overline}>APPAREL STUDIO</span><h2>整套效果示例</h2></div>
        </header>
        <section className={styles.examples} aria-label="服装排版效果示例">
          <ImageGallery>
            <div className={styles.results}>
              {examplePages.map((example) => (
                <figure key={example.file}>
                  <PreviewImage
                    src={publicAssetUrl(`/commerce/apparel-v2/${example.file}.webp`)}
                    alt={`原创 AI 服装示例 · ${example.title}`}
                    loading="lazy"
                    fullSource={publicAssetUrl(`/commerce/apparel-v2/${example.file}.jpg`)}
                  />
                  <figcaption>{example.title}<small>{example.width} × {example.height}</small></figcaption>
                </figure>
              ))}
            </div>
          </ImageGallery>
          <details className={styles.exampleNotes}>
            <summary>示例说明</summary>
            <p>原创 AI 示例 · 虚构商品，仅作视觉效果参考。示例资料不会填入你的方案。</p>
            <p>当前流程根据商品资料准备中文提示词，前往生图工作台后可编辑，发送后按所选模型生图和计费。</p>
          </details>
        </section>
      </aside>
    </section></div>
  );
}
