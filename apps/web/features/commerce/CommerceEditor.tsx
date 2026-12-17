"use client";

import Link from "next/link";

import { ContentDialog } from '@/features/controls/NativeControls';
import { PreviewImage } from '@/features/controls/PreviewImage';
import { publicAssetUrl } from "@/lib/public-assets";

import { useRef, useState, type ReactNode } from "react";

import Image from "@/features/commerce/PublicExampleImage";
import {
  ArrowRight,
  ArrowUp,
  ArrowDown,
  Check,
  Minus,
  Plus,
  Upload,
  X,
} from "lucide-react";
import {
  REFERENCE_MIME_TYPES,
  DETAIL_MODULES,
  SELLING_LAYOUTS,
  templatesForScene,
  type CommerceGateway,
  type CommerceBrief,
  type CommercePlan,
  type CommerceScene,
  type CommerceSlot,
  type CreativeTextOptimizeRequest,
  type ProviderCapability,
  type UploadReference,
} from "@zimage/domain";
import { ReferenceThumbnail } from "./ReferenceThumbnail";
import { CommerceExample } from "./CommerceExample";
import { CommerceSelect } from "./CommerceSelect";
import { CreativeTextField } from "./CreativeTextField";
import { StudioModules } from "./StudioModules";
import { DraftTextEditor } from "./DraftTextEditor";
import { StudioPhotos } from "./StudioPhotos";
import { productNameFromFile } from "./product-set-draft";
import css from "./commerce-studio.module.css";
import styles from "./meitu.module.css";

type Settings = Pick<
  CommerceSlot,
  "provider" | "model" | "aspectRatio" | "resolution"
>;
type Counts = Record<"white" | "selling" | "scene" | "other", number>;
export interface CommerceEditorProps {
  gateway?: CommerceGateway;
  analysisPanel?: ReactNode;
  studio?: boolean;
  packageFlow?:boolean;
  referenceSource: "files" | "url";
  setReferenceSource: (value: "files" | "url") => void;
  sceneTab: "templates" | "custom" | "reference";
  setSceneTab: (value: "templates" | "custom" | "reference") => void;
  referenceInstruction: (ref: UploadReference) => string;
  setReferenceInstruction: (ref: UploadReference, value: string) => void;
  scene: CommerceScene;
  brief: CommerceBrief;
  patch: (patch: Partial<CommerceBrief>) => void;
  references: UploadReference[];
  roleOf: (reference: UploadReference) => "product" | "style";
  addFiles: (files: FileList, role: "product" | "style", replaceIndex?: number) => void;
  remove: (index: number) => void;
  settings: Settings;
  capabilities: ProviderCapability[];
  changeSettings: (patch: Partial<Settings>) => void;
  setPlatform: (value: string) => void;
  setRegion: (value: string) => void;
  setLanguage: (value: string) => void;
  templateId: string;
  setTemplate: (value: string) => void;
  count: number;
  setCount: (value: number) => void;
  counts: Counts;
  setCounts: (value: Counts) => void;
  layouts: string[];
  setLayouts: (value: string[]) => void;
  modules: string[];
  setModules: (value: string[]) => void;
  advanced: boolean;
  setAdvanced: (value: boolean) => void;
  stage: "configure" | "review";
  setStage: (value: "configure" | "review") => void;
  instruction: string;
  setInstruction: (value: string) => void;
  plan?: CommercePlan;
  setPlan: (value: CommercePlan) => void;
  showPlan: boolean;
  selectedSlotId?: string;
  selectSlot: (id: string) => void;
  prepare: () => void;
  save: (generate?: boolean) => void;
  close: () => void;
  importUrl: () => void;
  generateStrategy: () => void;
  generateListing: () => void;
  textFee: ReactNode;
  fee: ReactNode;
  productContext: CreativeTextOptimizeRequest["productContext"];
  chatModel: 'gpt-6.1-sol';
  busy: boolean;
  busyText?: string;
  recovering: boolean;
  active: boolean;
  error?: string;
  total: number;
  unavailableModel?: boolean;
}

function Section({
  title,
  children,
  extra,
}: {
  title: string;
  children: ReactNode;
  extra?: ReactNode;
}) {
  return (
    <section className={styles.section}>
      <div className={styles.sectionTitle}>
        <h2>{title}</h2>
        {extra}
      </div>
      {children}
    </section>
  );
}

function Uploader({
  p,
  role,
  optional,
  title,
  existingOnly = false,
}: {
  p: CommerceEditorProps;
  role: "product" | "style";
  optional?: boolean;
  title: string;
  existingOnly?: boolean;
}) {
  const entries = p.references
    .map((ref, index) => ({ ref, index }))
    .filter(({ ref }) => p.roleOf(ref) === role);
  const max = role === "product" ? 6 : p.scene === "clone" ? 20 : 6;
  const label =
    role === "product"
      ? "上传电商参考图"
      : p.scene === "product-main"
        ? "上传背景参考图"
        : "上传风格参考图";
  return (
    <Section
      title={`${title}${optional ? "（选填）" : ""}`}
      extra={
        <small>
          {entries.length}/{max}
        </small>
      }
    >
      <div
        className={styles.uploadArea}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          if (!existingOnly && !p.busy && !p.recovering)
            p.addFiles(event.dataTransfer.files, role);
        }}
      >
        {entries.length > 0 && (
          <div className={styles.thumbnails}>
            {entries.map(({ ref, index }) => (
              <div key={`${ref.name}:${index}`}>
                <ReferenceThumbnail key={ref.previewUrl ?? ref.id} reference={ref} gateway={p.gateway} className={styles.thumbnailPreview} />
                <button
                  type="button"
                  className={styles.thumbnailRemove}
                  disabled={p.busy || p.recovering}
                  aria-label={`移除参考图 ${index + 1}`}
                  onClick={() => p.remove(index)}
                >
                  <X size={12} />
                </button>
                <small title={ref.name}>{ref.name}</small>
                <span className={styles.referenceKind} aria-label={`参考图 ${index + 1} 用途`}>
                  {role === 'product' ? '商品图' : '风格参考图'}
                </span>
              </div>
            ))}
          </div>
        )}
        {!existingOnly && entries.length < max && <label className={styles.uploadButton}>
          <Upload size={16} aria-hidden />
          {entries.length
            ? "继续添加"
            : role === "product"
              ? "上传图片"
              : "上传参考图"}
          <input
            aria-label={label}
            disabled={p.busy || p.recovering}
            type="file"
            multiple
            accept={REFERENCE_MIME_TYPES.join(',')}
            onChange={(event) => {
              if (event.target.files) p.addFiles(event.target.files, role);
              event.target.value = "";
            }}
          />
        </label>}
        {!existingOnly && <><p>
          {optional
            ? "有商品需替换时上传，无商品可跳过"
            : role === "product"
              ? "同一产品，最多 6 张"
              : `最多 ${max} 张参考图`}
        </p>
        <small>PNG、JPG、WebP · 每张不超过 10 MB</small></>}
      </div>
    </Section>
  );
}

function GenerationSettings({ p }: { p: CommerceEditorProps }) {
  const model = p.capabilities
    .find((c) => c.provider === p.settings.provider)
    ?.models.find((m) => m.id === p.settings.model);
  return (
    <Section title="生成设置">
      <div className={styles.settingGrid}>
        {p.scene === "detail" ? (
          <CommerceSelect
            aria-label="A+ 输出规格"
            value={p.advanced ? "advanced" : "standard"}
            onChange={(value) => p.setAdvanced(value === "advanced")}
          >
            <option value="standard">普通 A+ · 970 × 600</option>
            <option value="advanced">高级 A+ · 桌面 + 移动</option>
          </CommerceSelect>
        ) : (
          <CommerceSelect
            aria-label="电商画面比例"
            value={p.settings.aspectRatio}
            onChange={(value) =>
              p.changeSettings({
                aspectRatio: value as Settings["aspectRatio"],
              })
            }
          >
            {!model?.aspectRatios.includes(p.settings.aspectRatio) && <option disabled>{p.settings.aspectRatio}</option>}
            {model?.aspectRatios.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </CommerceSelect>
        )}
        <CommerceSelect aria-label="电商分辨率" value={p.settings.resolution} onChange={value => p.changeSettings({ resolution: value as Settings['resolution'] })}>
          {!model?.resolutions.includes(p.settings.resolution) && <option disabled>{p.settings.resolution}</option>}
          {model?.resolutions.map(value => <option key={value}>{value}</option>)}
        </CommerceSelect>
      </div>
    </Section>
  );
}

function Description({ p }: { p: CommerceEditorProps }) {
  return (
    <Section title={p.studio ? "商品资料" : "商品卖点 & 要求"}>
      <CreativeTextField
        field="description"
        chatModel={p.chatModel}
        aria-label="商品描述"
        label={p.studio ? undefined : "商品描述"}
        productContext={p.productContext}
        value={
          p.brief.description ??
          [p.brief.name, p.brief.facts, p.brief.sellingPoints]
            .filter(Boolean)
            .join("\n")
        }
        onChange={(description) => p.patch({ description })}
        multiline
        rows={p.studio ? 3 : 5}
        maxLength={4000}
        placeholder={
          p.studio ? "填写商品名称、卖点和画面要求" : "建议包含以下信息生成更精准：\n1. 产品名称\n2. 核心卖点\n3. 适用人群\n4. 期望场景\n5. 已确认的规格"
        }
      />
    </Section>
  );
}

export function ProductSetFlow({ p }: { p: CommerceEditorProps }) {
  const [layoutOpen, setLayoutOpen] = useState(false);
  return (
    <>
      <Uploader p={p} role="product" title="商品原图" />
      {p.references.some(reference => p.roleOf(reference) === 'style') && <Uploader p={p} role="style" title="已保存风格参考" existingOnly />}
      <GenerationSettings p={p} />
      <Description p={p} />
      <Section title="套图结构配置" extra={<small>共 {p.total} 张</small>}>
        {(["white", "selling", "scene", "other"] as const).map((key) => (
          <div className={styles.countCard} key={key}>
            <div className={styles.countRow}>
              <strong>
                {
                  {
                    white: "白底图",
                    selling: "卖点图",
                    scene: "场景图",
                    other: "其他",
                  }[key]
                }
              </strong>
              <div className={styles.stepper}>
                <button
                  type="button"
                  aria-label={`减少${key}图片数量`}
                  disabled={p.counts[key] === 0}
                  onClick={() =>
                    p.setCounts({ ...p.counts, [key]: p.counts[key] - 1 })
                  }
                >
                  <Minus size={13} />
                </button>
                <input
                  aria-label={`${key}图片数量`}
                  type="number"
                  min={0}
                  max={20}
                  value={p.counts[key]}
                  onChange={(event) =>
                    p.setCounts({
                      ...p.counts,
                      [key]: Math.max(
                        0,
                        Math.min(20, Number(event.target.value) || 0),
                      ),
                    })
                  }
                />
                <button
                  type="button"
                  aria-label={`增加${key}图片数量`}
                  disabled={p.total >= 20}
                  onClick={() =>
                    p.setCounts({ ...p.counts, [key]: p.counts[key] + 1 })
                  }
                >
                  <Plus size={13} />
                </button>
              </div>
            </div>
            {key === "selling" && (
              <button
                className={styles.layoutTrigger}
                type="button"
                onClick={() => setLayoutOpen(true)}
              >
                选择卖点图版式参考{" "}
                <span>
                  {p.layouts.filter((l) => l !== "自动分配").length || "自动"}{" "}
                  <ArrowRight size={14} />
                </span>
              </button>
            )}
          </div>
        ))}
      </Section>
      <details className={styles.more}>
        <summary>商品上架文案（可选）</summary>
        <p>结合商品图片和已填写资料生成，文字费用单独计算。</p>
        {p.textFee}
        <button type="button" onClick={p.generateListing} disabled={p.busy} aria-busy={p.busy}>
          {p.busy && !p.busyText ? "正在生成…" : "AI 编写上架文案"}
        </button>
        {(["title", "highlights", "description", "keywords"] as const).map(
          (key) => (
            <label key={key}>
              {
                {
                  title: "标题",
                  highlights: "核心卖点",
                  description: "详情描述",
                  keywords: "关键词",
                }[key]
              }
              <CreativeTextField multiline field="content" productContext={p.productContext} context={`上架文案 · ${({ title: "标题", highlights: "核心卖点", description: "详情描述", keywords: "关键词" })[key]}`}
                aria-label={`上架文案${key}`}
                rows={3}
                maxLength={
                  key === "description"
                    ? 4000
                    : key === "highlights"
                      ? 2000
                      : key === "title"
                        ? 300
                        : 1000
                }
                value={p.brief.listingCopy?.[key] ?? ""}
                onChange={(text) =>
                  p.patch({
                    listingCopy: {
                      title: "",
                      highlights: "",
                      description: "",
                      keywords: "",
                      ...p.brief.listingCopy,
                      [key]: text,
                    },
                  })
                }
              />
            </label>
          ),
        )}
        <button
          type="button"
          onClick={() =>
            void navigator.clipboard.writeText(
              Object.values(p.brief.listingCopy ?? {}).join("\n"),
            )
          }
        >
          复制文案
        </button>
      </details>
      <ContentDialog
        title="选择卖点图版式参考"
        open={layoutOpen}
        onClose={() => setLayoutOpen(false)}
        onConfirm={() => setLayoutOpen(false)}
        confirmLabel="完成"
        hideCancel
        width={720}
      >
        <p>为每张卖点图指定版式，生成时将使用对应构图要求。</p>
        {Array.from({ length: p.counts.selling }, (_, i) => (
          <label className={styles.layoutLabel} key={i}>
            卖点图 {i + 1}
            <CommerceSelect
              aria-label={`卖点图 ${i + 1} 版式`}
              value={p.layouts[i] ?? "自动分配"}
              onChange={(value) => {
                const next = [...p.layouts];
                next[i] = value;
                p.setLayouts(next);
              }}
            >
              {SELLING_LAYOUTS.map((layout) => (
                <option key={layout}>{layout}</option>
              ))}
            </CommerceSelect>
          </label>
        ))}
      </ContentDialog>
    </>
  );
}

function ModuleChoices({ p }: { p: CommerceEditorProps }) {
  return (
    <Section
      title="包含模块（多选）"
      extra={<small>已选 {p.modules.length} 项</small>}
    >
      <div className={styles.moduleGrid}>
        {DETAIL_MODULES.map((module) => (
          <label
            className={
              p.modules.includes(module) ? styles.moduleSelected : ""
            }
            key={module}
          >
            <input
              type="checkbox"
              checked={p.modules.includes(module)}
              onChange={(event) =>
                p.setModules(
                  event.target.checked
                    ? [...p.modules, module]
                    : p.modules.filter((m) => m !== module),
                )
              }
            />
            <strong>{module}</strong>
            <small>围绕{module}呈现商品信息</small>
            {p.modules.includes(module) && <Check size={14} aria-hidden />}
          </label>
        ))}
      </div>
    </Section>
  );
}

export function DetailFlow({ p }: { p: CommerceEditorProps }) {
  const editModule = (module: string, index: number) => {
    const copy = p.brief.moduleCopy?.[module];
    const previousSlot = p.plan?.slots.find(slot => (slot.module ?? slot.role) === module);
    const textMode = p.brief.moduleTextModes?.[module]
      ?? (copy !== undefined ? copy ? 'exact' : 'none' : previousSlot?.textMode ?? 'auto');
    return (
      <article className={styles.moduleReview} key={module}>
        <div>
          <strong>
            {String(index + 1).padStart(2, "0")} · {module}
          </strong>
          <span>
            {[-1, 1].map((direction) => (
              <button
                key={direction}
                type="button"
                aria-label={`${direction < 0 ? "上移" : "下移"}${module}`}
                disabled={
                  index + direction < 0 ||
                  index + direction >= p.modules.length
                }
                onClick={() => {
                  const next = [...p.modules];
                  [next[index], next[index + direction]] = [
                    next[index + direction]!,
                    next[index]!,
                  ];
                  p.setModules(next);
                }}
              >
                {direction < 0 ? (
                  <ArrowUp size={14} />
                ) : (
                  <ArrowDown size={14} />
                )}
              </button>
            ))}
          </span>
        </div>
        <label>
          画面文字
          <CommerceSelect aria-label={`${module}文字模式`} value={textMode} onChange={value => p.patch({
            moduleTextModes: { ...p.brief.moduleTextModes, [module]: value as 'auto' | 'exact' | 'none' },
            ...(value === 'exact' ? { moduleCopy: { ...p.brief.moduleCopy, [module]: copy ?? previousSlot?.exactText ?? '' } } : {}),
          })}>
            <option value="auto">自动文案</option>
            <option value="exact">指定文案</option>
            <option value="none">不显示文字</option>
          </CommerceSelect>
        </label>
        <CreativeTextField multiline field="exactText" productContext={p.productContext} context={`${module}模块短文案`}
          aria-label={`${module}模块文案`}
          rows={3}
          maxLength={1000}
          placeholder={textMode === 'auto' ? '由商品资料生成；输入内容将切换为指定文案' : textMode === 'none' ? '此模块不显示文字' : '填写此模块要呈现的准确文案'}
          disabled={textMode === 'none'}
          value={textMode === 'exact' ? copy ?? previousSlot?.exactText ?? '' : ''}
          onChange={(text) =>
            p.patch({
              moduleCopy: {
                ...p.brief.moduleCopy,
                [module]: text,
              },
              moduleTextModes: { ...p.brief.moduleTextModes, [module]: 'exact' },
            })
          }
        />
      </article>
      );
  };
  const strategy = (
    <Section title="模块策略与设计规范">
      <p>{p.brief.description || p.brief.name}</p>
      {p.textFee}
      <button type="button" onClick={p.generateStrategy} disabled={p.busy} aria-busy={p.busy}>
        {p.busy && !p.busyText ? "正在生成…" : "AI 生成视觉策略与模块文案"}
      </button>
      <label>
        视觉策略
        <CreativeTextField multiline field="instruction" productContext={p.productContext} context="详情页视觉策略"
          aria-label="视觉策略"
          value={p.brief.visualStrategy ?? ""}
          maxLength={2000}
          rows={4}
          onChange={(text) =>
            p.patch({ visualStrategy: text })
          }
        />
      </label>
    </Section>
  );
  if (p.studio) return <>
    {p.stage === "review" && strategy}
    <StudioModules p={p} edit={editModule} />
  </>;
  if (p.stage === "review") return <>
    {strategy}
    <Section title="模块内容" extra={<small>可编辑、排序</small>}>
      {p.modules.map(editModule)}
    </Section>
  </>;
  return <>
    <Uploader p={p} role="product" title="商品原图" />
    <Uploader p={p} role="style" title="风格参考图" optional />
    {p.analysisPanel}
    <GenerationSettings p={p} />
    <Description p={p} />
    <ModuleChoices p={p} />
  </>;
}

function ImportSource({ p }: { p: CommerceEditorProps }) {
  return (
    <label>
      公开商品链接
      <input
        aria-label="公开商品链接"
        type="url"
        value={p.brief.sourceUrl ?? ""}
        placeholder="https://"
        onChange={(event) => p.patch({ sourceUrl: event.target.value })}
      />
      <button
        type="button"
        onClick={p.importUrl}
        disabled={!p.brief.sourceUrl}
      >
        从链接导入参考图
      </button>
      <small>仅导入公开图片，无法读取时可切换为手动上传。</small>
    </label>
  );
}

export function CloneFlow({ p }: { p: CommerceEditorProps }) {
  const stylesOnly = p.references.filter(ref => p.roleOf(ref) === "style");
  const faithful = p.brief.cloneMode === "faithful";
  return (
    <>
      {!p.studio && <>
        <Section title="参考内容">
          <div className={styles.segments}>
            <button type="button" aria-pressed={p.referenceSource === "files"} onClick={() => p.setReferenceSource("files")}>上传参考图</button>
            <button type="button" aria-pressed={p.referenceSource === "url"} onClick={() => p.setReferenceSource("url")}>导入链接</button>
          </div>
          {p.referenceSource === "files" ? <Uploader p={p} role="style" title="复刻参考图" /> : <ImportSource p={p} />}
        </Section>
        <Uploader p={p} role="product" optional title="产品原图" />
      </>}
      {p.studio && <div className={css.heading}><h2>复刻方案</h2><span className={css.tag}>{stylesOnly.length} 张成图</span></div>}
      <Section title="复刻程度">
        <div className={p.studio ? css.switcher : styles.cloneModes}>
          {(["style", "faithful"] as const).map((value) => (
            <button type="button" key={value} aria-pressed={p.brief.cloneMode === value}
              onClick={() => p.patch({ cloneMode: value })}>
              <strong>{value === "style" ? "参考风格" : "高度复刻"}</strong>
              {!p.studio && <small>{value === "style"
                ? "参考整体风格与结构，重新演绎场景。"
                : "参照构图和版式，替换商品与文案。"}</small>}
            </button>
          ))}
        </div>
        {p.studio && <p>{faithful ? "参照原图的构图和版式，替换商品与文案。" : "沿用原图的用光、色调和氛围，允许重新布置商品。"}</p>}
      </Section>
      <div className={p.studio ? css.requirement : undefined}>
      {p.studio && <div className={css.heading}>
        <h3>替换要求</h3>
        <DraftTextEditor title="替换要求" label="需要修改的内容" value={p.instruction}
          placeholder="说明要替换的商品、配色或文案" disabled={p.busy || p.recovering} onApply={p.setInstruction} />
      </div>}
      <CreativeTextField field="instruction" label={p.studio ? undefined : "统一复刻要求（选填）"}
        aria-label={p.studio ? "替换要求" : undefined}
        placeholder="说明要替换的商品、配色或文案" chatModel={p.chatModel}
        multiline rows={3} maxLength={2000} value={p.instruction} onChange={p.setInstruction} productContext={p.productContext} />
      </div>
      {stylesOnly.map((ref, index) => (
        <div key={`${ref.name}:${index}`} className={p.studio ? undefined : styles.section}>
          <div className={css.row}>
            <strong>第 {String(index + 1).padStart(2, "0")} 张</strong>
            <small>{p.studio ? faithful ? "高度复刻" : "参考风格" : ref.name}</small>
          </div>
          <div className={p.studio ? css.imageNote : undefined}>
            {p.studio && <ReferenceThumbnail reference={ref} gateway={p.gateway} className={css.photo} />}
            <CreativeTextField multiline field="instruction" productContext={p.productContext} focusImage={ref}
              context={`第 ${index + 1} 张风格参考图的复刻要求`} aria-label={`参考图 ${index + 1} 要求`}
              value={p.referenceInstruction(ref)} maxLength={2000} rows={2}
              placeholder="补充这张图的替换内容、排版或颜色要求"
              onChange={(text) => p.setReferenceInstruction(ref, text)} />
          </div>
        </div>
      ))}
      <GenerationSettings p={p} />
      {!p.studio && <Description p={p} />}
    </>
  );
}

const productSceneDescriptions: Record<string, string> = { "white-main": "干净背景，突出商品轮廓", "soft-studio": "柔和光影，呈现质感细节", "daily-scene": "自然氛围，让商品融入场景" };

export function ProductImageFlow({ p }: { p: CommerceEditorProps }) {
  const mode = p.sceneTab;
  const setMode = p.setSceneTab;
  return (
    <>
      {!p.studio && <Uploader p={p} role="product" title="商品原图" />}
      <Section title="选择场景">
        <div className={styles.segments}>
          {[
            ["templates", "推荐场景"],
            ["custom", "自定义"],
            ["reference", "参考图"],
          ].map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={mode === id}
              onClick={() => setMode(id as CommerceEditorProps["sceneTab"])}
            >
              {label}
            </button>
          ))}
        </div>
        {mode === "templates" && (
          <div className={styles.sceneGrid}>
            {templatesForScene(p.scene).map((template) => (
              <button
                key={template.id}
                type="button"
                aria-pressed={p.templateId === template.id}
                onClick={() => p.setTemplate(template.id)}
              >
                {["white-main", "soft-studio", "daily-scene"].includes(
                  template.id,
                ) && (
                  <Image
                    src={publicAssetUrl(`/commerce/meitu-v1/shoot-${template.id === "white-main" ? "product" : template.id === "daily-scene" ? "botanical" : "studio"}.webp`)}
                    width={240}
                    height={240}
                    alt={`${template.name}场景示意`}
                  />
                )}
                <strong>{template.name}</strong>
                <small>{productSceneDescriptions[template.id] ?? template.name}</small>
              </button>
            ))}
          </div>
        )}
        {mode === "custom" && (
          <CreativeTextField
            field="instruction"
            label="场景描述"
            chatModel={p.chatModel}
            value={p.instruction}
            onChange={p.setInstruction}
            multiline
            maxLength={2000}
            productContext={p.productContext}
          />
        )}
        {mode === "reference" && (
          p.studio ? <StudioPhotos p={p} role="style" title="背景参考图" hint="上传需要参考的背景" /> : <Uploader p={p} role="style" title="背景参考图" />
        )}
      </Section>
      <GenerationSettings p={p} />
      <label>
        生成数量
        <CommerceSelect
          aria-label="方案图片数量"
          value={p.count}
          onChange={(value) => p.setCount(Number(value))}
        >
          {[1, 2, 3, 4].map((n) => (
            <option key={n}>{n}</option>
          ))}
        </CommerceSelect>
      </label>
      {!p.studio && <Description p={p} />}
    </>
  );
}

export function CommerceEditor(p: CommerceEditorProps) {
  const budget = useRef<HTMLDivElement>(null);
  const isDetail = p.scene === "detail";
  const title =
    p.scene === "product-set"
      ? "商品套图"
      : isDetail
        ? "A+ 详情页"
        : p.scene === "clone"
          ? "爆款图复刻"
          : "AI 商品图";
  const product = p.references.find((ref) => p.roleOf(ref) === "product");
  const hasInput = p.references.some(
    (ref) => p.roleOf(ref) === (p.scene === "clone" ? "style" : "product"),
  );
  const blocked =
    p.busy ||
    (!p.capabilities.length && !p.recovering) ||
    (p.unavailableModel && !p.recovering) ||
    !p.active ||
    !hasInput ||
    p.total < 1 ||
    p.total > (isDetail ? 32 : p.scene === "product-main" ? 4 : 20);
  const firstUpload = p.scene === "product-main" && !product;
  const actions = (
    <footer className={p.studio ? css.actions : styles.actionBar}>
      {p.error && (
        <p role="alert" className={p.studio ? css.error : styles.error}>
          {p.error}
        </p>
      )}
      {p.recovering && !p.busy && <small>方案已保存，可以继续同一任务。</small>}
      <div className={p.studio ? css.fee : styles.fee}>
        <span>{p.total} 张图片 · {p.settings.resolution}</span>
        {p.studio && p.packageFlow
          ? <button type="button" className={css.budget} onClick={() => {
              budget.current?.scrollIntoView({ block: "nearest" });
              budget.current?.focus({ preventScroll: true });
            }}>{p.fee}</button>
          : p.fee}
      </div>
      <div className={p.studio ? css.submit : styles.footerPrimary}>
        {isDetail && p.stage === "review" && (
          <button
            type="button"
            disabled={p.busy}
            onClick={() => p.setStage("configure")}
          >
            上一步
          </button>
        )}
        <button
          className={p.studio ? css.primary : styles.primary}
          aria-live="polite"
          disabled={blocked}
          onClick={() =>
            isDetail && p.stage === "configure"
              ? p.setStage("review")
              : p.save(true)
          }
        >
          {p.busy
            ? p.busyText ?? "正在准备…"
            : !hasInput
              ? p.scene === "clone"
                ? "请上传复刻参考图"
                : "请上传产品图"
              : isDetail && p.stage === "configure"
                ? p.studio ? "核对模块内容" : `下一步：确认模块内容（${p.modules.length}项）`
                : p.studio ? `确认生成 ${p.total} 张` : `一键生成 ${p.total} 张`}
        </button>
      </div>
      <div className={p.studio ? css.secondary : styles.secondaryActions}>
        <button
          disabled={p.busy || !p.active || (!p.capabilities.length && !p.recovering) || (p.unavailableModel && !p.recovering)}
          onClick={() => p.save(false)}
        >
          保存草稿
        </button>
        <button disabled={p.busy} onClick={p.close}>
          取消方案
        </button>
      </div>
    </footer>
  );
  if (p.studio) {
    const clone = p.scene === "clone";
    const name = p.brief.name.trim() || productNameFromFile(product?.name) || "商品原图";
    return <section className={css.editor} data-scene={p.scene} aria-label={`${title}向导`}>
      <fieldset className={css.source} disabled={p.busy || p.recovering}>
        {clone ? <>
          <StudioPhotos p={p} role="style" title="复刻参考图" />
          <details className={css.more} open={p.referenceSource === "url"}
            onToggle={event => p.setReferenceSource(event.currentTarget.open ? "url" : "files")}>
            <summary>导入链接</summary>
            <ImportSource p={p} />
          </details>
          <StudioPhotos p={p} role="product" title="产品原图（选填）" hint="只换配色时，可直接说明颜色。" />
          <details className={css.more}>
            <summary>补充商品资料</summary>
            <Description p={p} />
          </details>
        </> : <>
          <StudioPhotos p={p} role="product" title={name}
            tag={isDetail ? <span className={css.tag}>{p.advanced ? "高级" : "普通"} A+</span> : undefined} />
          <Description p={p} />
          {isDetail && <>
            <GenerationSettings p={p} />
            <details className={css.more}><summary>自选模块 · 已选 {p.modules.length} 项</summary><ModuleChoices p={p} /></details>
            <details className={css.more}><summary>风格参考图（选填）</summary>
              <StudioPhotos p={p} role="style" title="风格参考图" hint="添加风格参考图" />
            </details>
            {p.packageFlow ? <div ref={budget} tabIndex={-1} className={css.analysis}>{p.analysisPanel}</div>
              : <details className={css.more}><summary>图片分析与资料确认</summary><div className={css.analysis}>{p.analysisPanel}</div></details>}
            <p className={css.tip}>完成后可导出整张详情长图</p>
          </>}
        </>}
      </fieldset>
      <div className={css.plan}>
        <fieldset className={css.content} disabled={p.busy || p.recovering}>
          {isDetail ? <DetailFlow p={p} /> : clone ? <CloneFlow p={p} /> : <ProductImageFlow p={p} />}
        </fieldset>
        {actions}
      </div>
    </section>;
  }
  return (
    <div className={`${styles.v18Root} ${styles.editorOutlet}`}>
    <div className={styles.editorPage}>
      <nav className={styles.editorNav} aria-label="工具导航">
        <Link className={styles.back} href="/create">工具目录</Link>
        <span className={styles.navDivider}>/</span><h1>{title}</h1>
      </nav>
    <section
      className={`${styles.editor} ${isDetail ? styles.detailEditor : ""} ${firstUpload ? styles.firstUpload : ""}`}
      aria-label={`${p.scene === "product-set" ? "商品套图" : p.scene === "product-main" ? "AI 商品图" : title}向导`}
    >
      <div className={styles.config}>
        <div className={styles.configScroll}>
          <fieldset disabled={p.busy || p.recovering}>
            {p.scene === "product-set" ? (
              <ProductSetFlow p={p} />
            ) : isDetail ? (
              <DetailFlow p={p} />
            ) : p.scene === "clone" ? (
              <CloneFlow p={p} />
            ) : (
              <ProductImageFlow p={p} />
            )}
          </fieldset>
        </div>
        {actions}
      </div>
      <aside className={styles.preview} aria-label="电商方案预览">
        <div className={styles.previewToolbar}><div>
          <span className={styles.overline}>{isDetail ? 'A+ CONTENT' : 'CREATIVE STUDIO'}</span>
          <h2>{title}</h2>
        </div></div>
        {firstUpload ? (
          <div className={styles.emptyProductPreview}>
            <CommerceExample scene="product-main" />
            <p className={styles.uploadHint}>在左侧上传或拖放商品图片，开始创作。</p>
          </div>
        ) : (
          <>
            {p.scene === "product-main" && product?.previewUrl ? (
              <>
                <div className={styles.canvasToolbar}>
                  <span>画面比例 {p.settings.aspectRatio}</span>
                  <span>原图预览 · {p.count} 张候选</span>
                </div>
                <div className={styles.productCanvas}>
                  <PreviewImage src={product.previewUrl} alt="商品原图" />
                </div>
              </>
            ) : (
              <>
                <div className={styles.previewIntro} hidden>
                  <h1>{title}</h1>
                  <p>
                    {p.scene === "clone" ? (
                      "上传参考图，保留喜欢的视觉风格，创作你的商品图。"
                    ) : (
                      <>
                        上传商品图，AI 即刻生成{" "}
                        <em>
                          {isDetail
                            ? "适合不同平台的专业详情页"
                            : "风格统一的电商商品套图"}
                        </em>
                      </>
                    )}
                  </p>
                </div>
                <CommerceExample scene={p.scene} />
                <p className={styles.exampleCaption}>
                  原创 AI 示例 · 用于展示构图与风格，以实际生成效果为准
                </p>
              </>
            )}
          </>
        )}
      </aside>
    </section>
    </div></div>
  );
}
