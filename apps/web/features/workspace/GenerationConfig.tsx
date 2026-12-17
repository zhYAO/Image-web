import { ActionButton, ContentDialog, TextArea } from '@/features/controls/NativeControls';
import { CreditFee } from '@/features/credits/CreditsProvider';
import {
  imageCreditItem,
  type AspectRatio,
  type ImageResolution,
  type ProviderCapability,
  type Skill,
} from '@zimage/domain';

import { Check, Images, SlidersHorizontal, Sparkles, X } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';

import styles from './workspace.module.css';
import s from './studio.module.css';

export type ModelCapability = ProviderCapability['models'][number];

export interface GenerationSelection {
  aspectRatio: AspectRatio;
  count: number;
  model?: string;
  provider?: string;
  resolution: ImageResolution;
}

export function findModelCapability(
  capabilities: ProviderCapability[],
  provider?: string,
  modelId?: string,
) {
  const providerCapability = provider ? capabilities.find((item) => item.provider === provider) : capabilities[0];
  const model = modelId ? providerCapability?.models.find((item) => item.id === modelId) : providerCapability?.models[0];
  return providerCapability && model ? { model, provider: providerCapability.provider } : undefined;
}

export function normalizeGenerationSelection(
  capabilities: ProviderCapability[],
  selection: GenerationSelection,
): GenerationSelection {
  const resolved = findModelCapability(capabilities, selection.provider, selection.model);
  if (!resolved) return selection;
  const { model, provider } = resolved;
  const aspectRatio = model.aspectRatios.includes(selection.aspectRatio)
    ? selection.aspectRatio
    : (model.aspectRatios[0] ?? '1:1');
  const resolution = model.resolutions.includes(selection.resolution)
    ? selection.resolution
    : (model.resolutions[0] ?? '1K');
  return {
    aspectRatio,
    count: Math.max(1, Math.min(selection.count, model.maxImages, 4)),
    model: model.id,
    provider,
    resolution,
  };
}

interface PopoverShellProps {
  ariaLabel: string;
  children: ReactNode;
  className?: string;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  trigger: ReactNode;
}

function PopoverShell({ ariaLabel, children, className, onOpenChange, open, trigger }: PopoverShellProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (open) closeRef.current?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const closeOnOutside = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) onOpenChange(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onOpenChange(false);
        rootRef.current?.querySelector('button')?.focus({ preventScroll: true });
      }
    };
    document.addEventListener('mousedown', closeOnOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('mousedown', closeOnOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [onOpenChange, open]);

  return (
    <div className={styles.popoverAnchor} ref={rootRef}>
      {trigger}
      {open && (
        <section
          aria-label={ariaLabel}
          aria-modal="false"
          className={`${styles.popoverSurface} ${className ?? ''}`}
          role="dialog"
        >
          <button aria-label={`关闭${ariaLabel}`} className={styles.popoverClose} ref={closeRef} type="button" onClick={() => {
            onOpenChange(false);
            rootRef.current?.querySelector('button')?.focus({ preventScroll: true });
          }}><X aria-hidden size={16} /></button>
          {children}
        </section>
      )}
    </div>
  );
}

const ratioShape: Record<AspectRatio, { height: number; width: number }> = {
  '1:1': { height: 20, width: 20 },
  '3:4': { height: 22, width: 17 },
  '4:3': { height: 17, width: 22 },
  '9:16': { height: 24, width: 14 },
  '16:9': { height: 14, width: 24 },
};

interface GenerationParameterPopoverProps {
  studio?: boolean;
  provider?: string;
  aspectRatio: AspectRatio;
  count?: number;
  model?: ModelCapability;
  onAspectRatioChange: (ratio: AspectRatio) => void;
  onCountChange?: (count: number) => void;
  onOpenChange: (open: boolean) => void;
  onResolutionChange: (resolution: ImageResolution) => void;
  open: boolean;
  resolution: ImageResolution;
}

export function GenerationParameterPopover({
  studio,
  provider,
  count = 1,
  onCountChange,
  aspectRatio,
  model,
  onAspectRatioChange,
  onOpenChange,
  onResolutionChange,
  open,
  resolution,
}: GenerationParameterPopoverProps) {
  if (studio) {
    const canPair = onCountChange && model && model.maxImages >= 2;
    const close = () => onOpenChange(false);
    return <>
      <ActionButton aria-expanded={open} aria-haspopup="dialog" aria-label={`生成参数 ${aspectRatio} ${resolution} ${count} 张`}
        className={styles.toolbarButton} icon={<SlidersHorizontal size={15} />} onClick={() => onOpenChange(true)}>
        {aspectRatio} · {resolution} · {count} 张
      </ActionButton>
      <ContentDialog title="生图规格" className={s.picker} open={open} onClose={close} footer={null} width={460}>
        <div className={s.specHeading}>
          <strong>单张画幅</strong>
          <span>{resolution}<CreditFee quoteOnly items={[imageCreditItem({ provider, model: model?.id, resolution, count: 1 })]} /></span>
        </div>
        <div className={s.ratios}>
          {model?.aspectRatios.map(ratio => <button type="button" key={ratio} aria-label={`比例 ${ratio}`}
            aria-pressed={aspectRatio === ratio} onClick={() => onAspectRatioChange(ratio)}>
            <span aria-hidden style={ratioShape[ratio]} />
            {ratio}
          </button>)}
        </div>
        {model && model.resolutions.length > 1 && <div className={s.resolutions}>
          {model.resolutions.map(value => <button type="button" key={value} aria-pressed={resolution === value}
            aria-label={`分辨率 ${value}`} onClick={() => onResolutionChange(value)}>{value}</button>)}
        </div>}
        {canPair && <button className={s.pair} type="button" aria-label="一次生成 2 张" aria-pressed={count === 2}
          onClick={() => onCountChange(count === 2 ? 1 : 2)}>
          <Images size={20} />
          <span><strong>一次生成 2 张</strong>
            <small>{aspectRatio} · {resolution}<CreditFee quoteOnly items={[imageCreditItem({ provider, model: model.id, resolution, count: 2 })]} /></small>
          </span>
          {count === 2 && <Check size={17} />}
        </button>}
        <div className={s.specSummary}><strong>{aspectRatio} · {resolution} · {count} 张</strong>
          <button type="button" onClick={close}>返回</button>
        </div>
      </ContentDialog>
    </>;
  }
  return (
    <PopoverShell
      ariaLabel="生成参数"
      className={styles.parameterPopover}
      onOpenChange={onOpenChange}
      open={open}
      trigger={(
        <ActionButton
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-label={`生成参数 ${aspectRatio} ${resolution}`}
          className={`${styles.toolbarButton} ${open ? styles.toolbarButtonActive : ''}`}
          icon={<SlidersHorizontal size={15} />}
          onClick={() => onOpenChange(!open)}
        >
          {aspectRatio} · {resolution} · 1 张
        </ActionButton>
      )}
    >
      <div className={styles.popoverSection}>
        <div className={styles.popoverLabel}>选择比例</div>
        <div className={styles.ratioOptions}>
          {model?.aspectRatios.map((ratio) => (
            <button
              aria-label={`比例 ${ratio}`}
              aria-pressed={aspectRatio === ratio}
              className={`${styles.ratioOption} ${aspectRatio === ratio ? styles.optionActive : ''}`}
              key={ratio}
              onClick={() => onAspectRatioChange(ratio)}
              type="button"
            >
              <span
                aria-hidden
                className={styles.ratioGlyph}
                style={{ height: ratioShape[ratio].height, width: ratioShape[ratio].width }}
              />
              <span>{ratio}</span>
            </button>
          ))}
        </div>
      </div>
      <div className={styles.popoverSection}>
        <div className={styles.popoverLabel}>选择分辨率</div>
        <div className={styles.segmentedOptions}>
          {model?.resolutions.map((item) => (
            <button
              aria-label={`分辨率 ${item}`}
              aria-pressed={resolution === item}
              className={`${styles.segmentedOption} ${resolution === item ? styles.optionActive : ''}`}
              key={item}
              onClick={() => onResolutionChange(item)}
              type="button"
            >
              {item === '1K' ? '标准 1K' : '高清 2K'}
            </button>
          ))}
        </div>
      </div>
    </PopoverShell>
  );
}

interface SkillPopoverProps {
  editablePrompt?: boolean;
  focusFieldKey?: string;
  onClear: () => void;
  onOpenChange: (open: boolean) => void;
  onPromptChange?: (value: string) => void;
  onSelectSkill: (skillId: string) => void;
  onSkillValueChange: (key: string, value: string) => void;
  open: boolean;
  prompt: string;
  selectedSkill?: Skill;
  skills: Skill[];
  skillValues: Record<string, string>;
}

interface SkillListProps {
  onSelectSkill: (skillId: string) => void;
  selectedSkillId?: string;
  skills: Skill[];
}

export function SkillList({ onSelectSkill, selectedSkillId, skills }: SkillListProps) {
  return (
    <div aria-label="可用技能" className={styles.skillList}>
      {skills.map((skill) => (
        <button
          aria-label={`选择技能 ${skill.name}`}
          aria-pressed={selectedSkillId === skill.id}
          className={`${styles.skillOption} ${selectedSkillId === skill.id ? styles.skillOptionActive : ''}`}
          key={skill.id}
          onClick={() => onSelectSkill(skill.id)}
          type="button"
        >
          <span aria-hidden className={styles.skillOptionIcon}>{skill.icon}</span>
          <span className={styles.skillOptionText}>
            <strong>{skill.name}</strong>
            <small>{skill.description}</small>
          </span>
          {selectedSkillId === skill.id && <Check aria-hidden size={16} />}
        </button>
      ))}
    </div>
  );
}

export function SkillPopover({
  editablePrompt = false,
  onClear,
  onOpenChange,
  onPromptChange,
  onSelectSkill,
  open,
  prompt,
  selectedSkill,
  skills,
}: SkillPopoverProps) {
  return (
    <PopoverShell
      ariaLabel="技能配置"
      className={styles.skillPopover}
      onOpenChange={onOpenChange}
      open={open}
      trigger={(
        <ActionButton
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-label={selectedSkill ? `技能配置 ${selectedSkill.name}` : '选择技能'}
          className={`${styles.toolbarButton} ${open ? styles.toolbarButtonActive : ''}`}
          icon={<Sparkles size={15} />}
          onClick={() => onOpenChange(!open)}
        >
          {selectedSkill?.name ?? '技能'}
        </ActionButton>
      )}
    >
      <div className={styles.skillPopoverLayout}>
        <div className={styles.skillCatalog}>
          <div className={styles.popoverTitle}>创作技能</div>
          <div className={styles.popoverHint}>选择一个技能附加到当前任务 · <a href="/skills">了解官方 Skill</a></div>
          <SkillList
            onSelectSkill={onSelectSkill}
            selectedSkillId={selectedSkill?.id}
            skills={skills}
          />
        </div>
        <div className={styles.skillDetail}>
          <div className={styles.popoverHeading}>
            <div>
              <div className={styles.popoverTitle}>{selectedSkill?.name ?? '技能配置'}</div>
              <div className={styles.popoverHint}>{selectedSkill?.description ?? '选择左侧技能后配置生成要求'}</div>
            </div>
            {selectedSkill && <ActionButton aria-label="清除技能" onClick={onClear} size="small" variant="text">清除</ActionButton>}
          </div>
          {selectedSkill ? (
            <>
              <div className={styles.promptPreviewBlock}>
                <span>本次方案（发送前可修改）</span>
                {editablePrompt ? (
                  <TextArea
                    aria-label="本次 Skill 方案"
                    autoResize={{ maxRows: 6, minRows: 3 }}
                    onChange={(event) => onPromptChange?.(event.target.value)}
                    value={prompt}
                  />
                ) : <p>{selectedSkill.defaults}</p>}
              </div>
            </>
          ) : (
            <div className={styles.popoverEmpty}>请选择一个技能开始配置。</div>
          )}
        </div>
      </div>
    </PopoverShell>
  );
}
