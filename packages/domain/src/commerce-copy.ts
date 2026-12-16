import type { CommerceBrief, CommerceSlot } from './commerce';
import type { CommerceVisual } from './commerce-visuals';
import { hasStaging } from './commerce-photography';

// Match standalone directions, not product facts such as “包装无文字”.
const onlyPhoto = /^(?:(?:整张图|整套|成片|全图|图上|画面[上中]?|这张图)\s*)?(?:(?:无|不加|不要|不添加|不要添加|不显示|不需要)(?:任何)?(?:文字|文案|字|标题)|纯图片?|只要图片|no text|photo only|text[- ]free)$/iu;

export function commerceTextMode(brief: CommerceBrief, slot: CommerceSlot): NonNullable<CommerceSlot['textMode']> {
  if (brief.language === 'none') return 'none';
  const mode = slot.textMode ?? (slot.exactText ? 'exact' : 'none');
  if (mode !== 'auto' || brief.contentMode === 'content') return mode;
  return [slot.instruction, brief.description].some(value =>
    value?.split(/[。！？；，,;!.\n]/u).some(clause => onlyPhoto.test(clause.trim()))
  ) ? 'none' : 'auto';
}

export function copyDirection(
  mode: NonNullable<CommerceSlot['textMode']>, slot: CommerceSlot,
  brief: CommerceBrief, visual: CommerceVisual,
) {
  if (mode === 'none' || (mode === 'exact' && !slot.exactText.trim())) {
    return '文字：不添加营销文字。只保留实物本身已有的标识，不加标题、说明、边框或占位符。';
  }
  const explicitLayout = slot.layout && slot.layout !== '自动分配';
  const styled = slot.referenceIds.some(id => brief.styleReferenceIds.includes(id));
  const text = mode === 'exact'
    ? `仅绘制以下确认文案：${slot.exactText}`
    : '从已确认的资料提炼适合本张角色的一句具体短标题，至多补一条有依据的细节。信息不足就只写真实品名。排除拍摄指令、空泛口号、价格、虚构体验或承诺。';
  return [
    `文字排版：${explicitLayout ? '按指定版式组织字级。' : styled ? '沿用参考图的排字节奏，不抄其文字。' : visual.typography}`,
    slot.module && !explicitLayout && !styled && !slot.instruction && !hasStaging(brief) &&
      '横幅把商品完整放在右侧，文案在左侧中段，主标题占左侧大部分宽度，文字直接印在干净的背景上。',
    slot.role === '内容卡片' && '正文是本页的主角，原段落顺序不变，不补封面标题。',
    slot.exactText.length > 55 && mode === 'exact' &&
      '文案较长，扩大连续的排字区域，缩小配图，逐段清晰排下全文，不删节不重复。',
    `目标语言（${brief.language || 'zh-CN'}）。${mode === 'exact' ? '指定文案原样排印一次，保持大小写与段落，不翻译、不补字。' : ''}保证明暗对比，手机缩略图仍清晰。不增加字段名、装饰英文、日期、标签贴纸或占位文字。`,
    `文字：${text}`,
  ].filter(Boolean).join('\n');
}
