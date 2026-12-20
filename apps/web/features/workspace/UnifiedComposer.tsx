import { TextArea, Hint, ActionButton } from '@/features/controls/NativeControls';
import { PreviewImage } from '@/features/controls/PreviewImage';
import { CreditFee,useCredits } from "@/features/credits/CreditsProvider";
import { formatCredits,imageCreditItem, MAX_DIRECT_REFERENCES, REFERENCE_MIME_TYPES } from "@zimage/domain";
import type {
  AspectRatio,
  ImageResolution,
  Quota,
  UploadReference,
} from "@zimage/domain";

import {
  ArrowUp,
  ChevronDown,
  Images,
  Square,
  Image as ImageIcon,
  ImagePlus,
  Settings2,
  X,
} from "lucide-react";
import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent, type ReactNode } from "react";
import { Glass } from "@/features/brand/Glass";
import { ComposerOrbs } from "./ComposerOrbs";

import { zhCN } from "@/i18n";

import {
  GenerationParameterPopover,
  type ModelCapability,
} from "./GenerationConfig";
import {Choices} from '@/features/commerce/workbench/Fields';
import {quote,shortage} from '@/features/commerce/workbench/billing';
import s from '@/features/commerce/workbench/workbench.module.css';
import styles from "./workspace.module.css";

interface UnifiedComposerProps {
  inline?: boolean;
  workbench?:boolean;
  toolbar?: ReactNode;
  chatModel?: string;
  activePopover?: "image-settings" | "skill";
  aspectRatio: AspectRatio;
  busy: boolean;
  count?: number;
  disabled?: boolean;
  submitDisabled?: boolean;
  draft: string;
  imageCreationEnabled: boolean;
  quota?: Quota;
  references: UploadReference[];
  referenceLimit?: number;
  resolution: ImageResolution;
  selectedModel?: ModelCapability;
  selectedProvider?: string;
  onAspectRatioChange: (ratio: AspectRatio) => void;
  onCountChange?: (count: number) => void;
  onDraftChange: (value: string) => void;
  onImageCreationChange: (enabled: boolean) => void;
  onOpenConfig: () => void;
  onPopoverChange: (popover?: UnifiedComposerProps["activePopover"]) => void;
  onOpenReferences?: () => void;
  onReferenceAdd: (files: FileList) => void;
  onReferenceRemove: (index: number) => void;
  onResolutionChange: (resolution: ImageResolution) => void;
  onSubmit: () => void;
}

export function UnifiedComposer({
  inline = false,
  workbench=false,
  toolbar,
  chatModel,
  activePopover,
  aspectRatio,
  busy,
  count = 1,
  onCountChange,
  disabled = false,
  submitDisabled = false,
  draft,
  imageCreationEnabled,
  quota,
  references,
  referenceLimit = MAX_DIRECT_REFERENCES,
  resolution,
  selectedModel,
  selectedProvider,
  onAspectRatioChange,
  onDraftChange,
  onImageCreationChange,
  onOpenConfig,
  onPopoverChange,
  onReferenceAdd,
  onOpenReferences,
  onReferenceRemove,
  onResolutionChange,
  onSubmit,
}: UnifiedComposerProps) {
  const credits=useCredits();
  const studio = inline || Boolean(toolbar);
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing &&
      event.keyCode !== 229
    ) {
      event.preventDefault();
      if (!disabled && !submitDisabled && !busy && draft.trim()) onSubmit();
    }
  };

  const onReferenceFiles = (event: ChangeEvent<HTMLInputElement>) => {
    if (event.target.files) onReferenceAdd(event.target.files);
    event.target.value = "";
  };

  const fileInput = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  const composer = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const dock = composer.current?.parentElement;
    const shell = dock?.closest<HTMLElement>('[data-workspace-shell]');
    if (inline || !dock || !shell) return;
    const measure = () => shell.style.setProperty('--composer-obstruction', `${dock.offsetHeight + 80}px`);
    const observer = new ResizeObserver(measure);
    observer.observe(dock);
    measure();
    return () => { observer.disconnect(); shell.style.removeProperty('--composer-obstruction'); };
  }, [inline]);
  if (workbench) {
    const image = imageCreationEnabled;
    const model = chatModel ?? 'gpt-6.1-sol';
    const price = quote(credits.catalog, [
      image
        ? imageCreditItem({ provider: selectedProvider, model: selectedModel?.id, resolution, count })
        : { operation: 'chat', provider: model, model, resolution: '', count: 1 },
    ]);
    const insufficient = credits.wallet && price && credits.wallet.availableMinor < price.totalMinor;
    const blocked =
      disabled ||
      busy ||
      submitDisabled ||
      !draft.trim() ||
      !!insufficient ||
      (credits.present && credits.catalog?.enabled === true && !price);
    return (
      <section
        aria-label="创作输入区"
        className={s.composer}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          if (image && !disabled) onReferenceAdd(event.dataTransfer.files);
        }}
      >
        <div className={s.between}>
          <Choices
            name="创作方式"
            value={image ? 'image' : 'chat'}
            options={[
              ['image', '自由生图'],
              ['chat', '对话'],
            ]}
            onSelect={(mode) => {
              if (!busy && !disabled) onImageCreationChange(mode === 'image');
            }}
          />
          {image && (
            <small className={s.inline}>
              <ImagePlus size={15} />
              支持拖放或粘贴图片
            </small>
          )}
        </div>
        {image && !!references.length && (
          <div className={s.row}>
            {references.map((ref, i) => (
              <div className={s.homeRef} key={ref.name + i}>
                {ref.previewUrl ? (
                  <PreviewImage
                    alt={'参考图 ' + ref.name}
                    className={s.thumb}
                    rootClassName={s.thumb}
                    src={ref.previewUrl}
                  />
                ) : (
                  <ImageIcon size={22} />
                )}
                <button
                  type="button"
                  aria-label={'移除 ' + ref.name}
                  className={s.icon}
                  onClick={() => onReferenceRemove(i)}
                >
                  <X size={13} />
                </button>
              </div>
            ))}
          </div>
        )}
        <textarea
          id="creation-prompt"
          aria-label="创作输入"
          rows={3}
          value={draft}
          disabled={disabled}
          maxLength={6000}
          placeholder={
            image ? '描述你想要的画面，或添加一张参考图…' : '说说你的想法，聊聊产品、文案或创作方向…'
          }
          onPaste={(e) => {
            if (image && e.clipboardData.files.length && !disabled) {
              e.preventDefault();
              onReferenceAdd(e.clipboardData.files);
            }
          }}
          onChange={(e) => onDraftChange(e.target.value)}
          onKeyDown={(e) => {
            if (!blocked) onKeyDown(e);
          }}
        />
        <div className={s.composeBar}>
          {image && (
            <>
              <input
                aria-label="上传参考图"
                hidden
                type="file"
                ref={fileInput}
                accept={REFERENCE_MIME_TYPES.join(',')}
                multiple
                onChange={onReferenceFiles}
              />
              <button
                type="button"
                className={s.secondary}
                disabled={disabled || references.length >= referenceLimit}
                onClick={() => fileInput.current?.click()}
              >
                <ImagePlus size={16} />
                添加参考图
              </button>
              <label className={s.selectControl}>
                <Square size={15} aria-hidden />
                <select
                  aria-label="画面比例"
                  disabled={disabled}
                  value={aspectRatio}
                  onChange={(e) => onAspectRatioChange(e.target.value as AspectRatio)}
                >
                  {(selectedModel?.aspectRatios ?? [aspectRatio]).map((r) => (
                    <option key={r}>{r}</option>
                  ))}
                </select>
                <ChevronDown size={15} aria-hidden />
              </label>
              <label className={s.selectControl}>
                <Images size={15} aria-hidden />
                <select
                  aria-label="生成张数"
                  disabled={disabled}
                  value={count}
                  onChange={(e) => onCountChange?.(Number(e.target.value))}
                >
                  {Array.from({ length: Math.min(4, selectedModel?.maxImages ?? 1) }, (_, i) => (
                    <option key={i} value={i + 1}>
                      {i + 1} 张
                    </option>
                  ))}
                </select>
                <ChevronDown size={15} aria-hidden />
              </label>
            </>
          )}
          <div className={s.composeSend}>
            <span aria-live="polite" className={s.muted}>
              {price
                ? (image ? count + ' 张 · 共 ' : '最高冻结 ') + formatCredits(price.totalMinor) + ' 积分'
                : credits.present
                  ? '正在获取报价…'
                  : ''}
            </span>
            <button type="button" className={s.primary} onClick={onSubmit} disabled={blocked}>
              <ArrowUp size={17} />
              {busy ? '提交中…' : image ? '生成' : '发送'}
            </button>
          </div>
        </div>
        {!image && <small>对话按实际用量结算，未使用的冻结积分将退回。</small>}
        {insufficient && price && credits.wallet && (
          <div className={s.notice} role="alert">
            {shortage(price.totalMinor, credits.wallet.availableMinor)}{' '}
            <a className={s.link} href="/account">
              积分明细
            </a>
          </div>
        )}
      </section>
    );
  }
  return (
    <Glass ref={composer} className={`${styles.composer} ${studio ? styles.inlineComposer : ""}`}>
      {toolbar}
      {!studio && <ComposerOrbs focused={focused} />}
      <div className={styles.composerBody}>
        {imageCreationEnabled && (
          <div
            aria-label={zhCN.composer.reference}
            className={styles.inlineReferences}
            data-many={references.length >= MAX_DIRECT_REFERENCES && referenceLimit > MAX_DIRECT_REFERENCES}
          >
            {references.map((reference, index) => (
              <div
                className={styles.referenceCard}
                key={`${reference.name}-${index}`}
              >
                <div className={styles.referencePreview}>
                  {reference.previewUrl ? (
                    <PreviewImage
                      alt={`参考图 ${reference.name}`}
                      className={styles.referencePreviewImage}

                      rootClassName={styles.referencePreviewImage}
                      src={reference.previewUrl}
                    />
                  ) : (
                    <ImageIcon aria-hidden size={22} />
                  )}
                </div>
                <button
                  aria-label={`移除 ${reference.name}`}
                  className={styles.referenceRemove}
                  onClick={() => onReferenceRemove(index)}
                  type="button"
                >
                  <X aria-hidden size={12} />
                </button>
                <span className={styles.srOnly}>{reference.name}</span>
              </div>
            ))}
            {references.length < referenceLimit && <>
              <input ref={fileInput} accept={REFERENCE_MIME_TYPES.join(',')} aria-label="上传参考图"
                hidden multiple onChange={onReferenceFiles} type="file" />
              <button type="button" aria-label={zhCN.composer.addReference}
                className={styles.referenceAddCard} aria-haspopup={onOpenReferences ? "dialog" : undefined}
                onClick={onOpenReferences ?? (() => fileInput.current?.click())}>
                <ImagePlus aria-hidden size={21} />
                <span>{zhCN.composer.reference}</span>
              </button>
            </>}
          </div>
        )}
        <TextArea
          aria-describedby="composer-help"
          aria-label="创作输入"
          id="creation-prompt"
          autoResize={{ maxRows: 5, minRows: inline ? 1 : 3 }}
          className={styles.composerInput}
          disabled={disabled}
          onChange={(event) => onDraftChange(event.target.value)}
          onKeyDown={onKeyDown}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholder={
            imageCreationEnabled
              ? inline ? "描述想要的画面，或上传商品图…" : zhCN.composer.imagePlaceholder
              : zhCN.composer.chatPlaceholder
          }
          value={draft}
          borderless
        />
      </div>
      <div className={styles.composerActions}>
        <div className={styles.composerTools}>
          {imageCreationEnabled && (
            <GenerationParameterPopover
                studio={studio}
                provider={selectedProvider}
                count={count}
                onCountChange={onCountChange}
                aspectRatio={aspectRatio}
                model={selectedModel}
                onAspectRatioChange={onAspectRatioChange}
                onOpenChange={(open) =>
                  onPopoverChange(open ? "image-settings" : undefined)
                }
                onResolutionChange={onResolutionChange}
                open={activePopover === "image-settings"}
                resolution={resolution}
              />
          )}
          {!studio && <Hint title="开启后，描述你想生成的图片">
            <ActionButton
              aria-label="创建图片"
              aria-pressed={imageCreationEnabled}
              className={`${styles.toolbarButton} ${imageCreationEnabled ? styles.toolbarButtonActive : ""}`}
              disabled={disabled}
              icon={<ImageIcon size={15} />}
              onClick={() => onImageCreationChange(!imageCreationEnabled)}
            >
              创建图片
            </ActionButton>
          </Hint>}
          {imageCreationEnabled && !studio && <ActionButton
            aria-label={zhCN.composer.openMobileConfig}
            className={styles.mobileConfigButton}
            icon={<Settings2 size={15} />}
            onClick={onOpenConfig}
          />}
        </div>
        <div className={styles.submitGroup}>
          {imageCreationEnabled && (
            <CreditFee items={[imageCreditItem({
              provider: selectedProvider, model: selectedModel?.id, resolution, count,
            })]} />
          )}
          {!imageCreationEnabled && chatModel && <CreditFee compact items={[{
            operation: "chat", provider: chatModel, model: chatModel, resolution: "", count: 1,
          }]} />}
          {imageCreationEnabled && quota && (
            <span className={styles.quotaText}>
              ✦ {Math.max(0, quota.limit - quota.used)} 张
            </span>
          )}
          <ActionButton
            aria-label={zhCN.composer.submit}
            className={styles.submitButton}
            disabled={disabled || submitDisabled || !draft.trim()}
            icon={<ArrowUp size={18} strokeWidth={2.5} />}
            busy={busy}
            onClick={onSubmit}
            shape={studio ? undefined : "circle"}
            variant="primary"
          >{studio ? imageCreationEnabled ? "生成图片" : "发送" : undefined}</ActionButton>
        </div>
      </div>
      <span className={styles.srOnly} id="composer-help">
        Enter 发送，Shift + Enter 换行。
        {imageCreationEnabled && `最多上传 ${referenceLimit} 张参考图，本次生成 ${count} 张图片。`}
      </span>
    </Glass>
  );
}
