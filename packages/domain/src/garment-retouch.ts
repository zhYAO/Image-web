import type { GarmentShot } from './commerce-apparel';
import type { garmentFrame } from './garment-photography';

type Frame = ReturnType<typeof garmentFrame>;

export const ornament =
  /[项項颈頸挂掛][链鏈鍊圈]|胸[针針]|吊[坠墜饰飾]|[坠墜][饰飾]|[挂掛]件|配[饰飾]|首[饰飾]|\b(?:necklaces?|pendants?|jewell?ery|brooch(?:es)?|chokers?|charms?|accessor(?:y|ies))\b/iu;
export const design =
  /卫衣|帽衫|印花|图案|绣花|刺绣|不对称|镂空|挖空|露腰|hoodie|sweatshirt|print|graphic|embroider|asymmetr|cut.?out/iu;

// A shot has its own orientation. Never use the art director's styling
// suggestions to decide which accessories are sold with the product.
export function garmentFinish(frame: Frame, id: GarmentShot, facts: string) {
  if (id === 'outfit' || frame.locked || frame.cutout || frame.macro || frame.problem || frame.motion) return;
  const turn =
    id === 'angles' &&
    frame.support === 'volume' &&
    frame.oblique &&
    frame.kind !== 'bottom' &&
    frame.hem !== 'natural';
  const worn = frame.support !== 'model' && (frame.worn || frame.view === 'auto');
  const decorated = worn && frame.kind === 'top' && !frame.coat && design.test(facts);
  const separate = worn && (frame.coat || frame.kind === 'top');
  if (!turn && !decorated && !(separate && (frame.coat || ornament.test(facts)))) return;
  return { turn, worn, decorated, separate };
}

// A request to keep one accessory and remove another must not be applied
// to both. Preserve the per-item brief when the decision is ambiguous.
function accessoryChoice(text: string) {
  const choices = new Set<'keep' | 'remove' | 'unsure'>();
  for (const part of text.normalize('NFKC').split(/[，,。；;！!\n]|并且?|同时|\band\b/iu)) {
    if (!ornament.test(part)) continue;
    if (
      /(?:不要|禁止|不许|不可|不应|不能|不必|勿|别|无需|不)(?:再|将|把)?.{0,10}?(?:去掉|取下|拿掉|拆下|移除|摘下|摘掉|去除|删除|改动|改变|挪动|调整)|\b(?:do not|don't|never|avoid)\s+(?:alter|change|remove|removing|omit|discard|exclude|take off)\b/iu.test(
        part,
      )
    )
      choices.add('keep');
    else if (
      /不(?:要保留|保留|需要|带|含|包括|附赠)|不要(?=[项項颈頸挂掛胸吊配首])|去掉|取下|拿掉|拆下|移除|摘下|摘掉|去除|删除|\b(?:remove|omit|without|exclude|discard|take off|do not keep|don't keep|no)\b/iu.test(
        part,
      )
    )
      choices.add('remove');
    else if (
      /保留|自带|随附|附带|连同|一起|包含|配套|本款|套装|不可拆|\b(?:keep|retain|include|included|attached|matching|original)\b/iu.test(
        part,
      )
    )
      choices.add('keep');
    else choices.add('unsure');
  }
  if (choices.size > 1) return 'unsure';
  return choices.values().next().value;
}

export function accessories(facts: string, decorated: boolean, verified = false) {
  const choice = accessoryChoice(facts);
  if (choice === 'keep') return '保留指定配饰，按实拍的固定点或悬挂关系呈现，仍与衣片分层。';
  if (choice === 'remove') return '指定移除的独立配饰与相应投影一起去除。缝在衣片上的装饰原样保留。';
  if (choice === 'unsure')
    return '逐件按明确指定的归属区分配饰，归属不清处保持原有层次，不把悬挂物变成衣片标识。';
  if (verified && decorated)
    return '有首饰时，沿链条的末端核对吊坠的连接点。只移除确认独立悬挂的首饰及其投影。固定在衣片的字牌、边框和贴布字照实保留，重叠处不猜测笔画。';
  return decorated
    ? '若有颈部细链，追到链条的末端。随链悬垂的金属字牌、外框和投影属于同一件首饰，整件取下。只保留缝在衣片的贴布字和随布纹折转的印花。'
    : '如有独立吊坠则与链条一起取下，成衣自带的装饰仍在原处。';
}

export function finishFromEvidence(frame: Frame, id: GarmentShot, facts: string, verified = false) {
  const focus = garmentFinish(frame, id, facts);
  if (!focus) return;
  const { turn, worn, decorated, separate } = focus;
  const sleeveless = /无袖|马甲|背心|抹胸|吊带|\b(?:sleeveless|vest|strapless|tank top)\b/iu.test(facts);
  return [
    turn &&
      '立体四分之三视图。用近侧肩线与侧缝的展开、远侧的缩短表现厚度。领缘、中线、下摆同向转折。新角度只到有证据的边缘。',
    turn &&
      !sleeveless &&
      '有袖时只展示实拍可见的袖口，逐侧保持卷向、收边和遮挡。用袖身自身挡住未拍到的内侧。已露出的翻边按实物保留。',
    turn &&
      frame.coat &&
      '以领口接缝为界，里布按原片露出的宽度和内外色差呈现。曝光只调明暗，内领不借用背景色。未拍到的扣件留在遮挡面。',
    worn &&
      !turn &&
      '先看肩点、领边和袖根。穿着时若有近远重叠，重叠的那一侧仍藏在后面，保持原有侧向遮挡，不旋成正面。正背明确时按原面。',
    turn &&
      frame.coat &&
      !separate &&
      '只对照可见的领部扣袢、拉链止点、袖袢及袋口位置。保持原来的开合，反光处不添配件。',
    separate &&
      frame.coat &&
      '先按前片的两条实物边摆衣。原本敞开的保持敞开，扣合处照旧。主襟可见时，逐排沿同一条边，把每枚扣相对拼缝和袋盖的高度原样定位。双排分列核对。扣眼、袋盖及袖袢另算，遮住的间隔留空。拉链止点照实拍，暗门襟不增明扣。左右袖与衣片装饰不作对称补齐。',
    separate && accessories(facts, decorated, verified),
    decorated &&
      '沿收边追踪真实衣片和原有口袋。单侧装饰不复制。挖空或露腰若与背景连通，取下内搭后仍与背景连通，不横跨补布。原本完整的衣片不挖空。',
    frame.belt && '腰带与门襟分开。结点下方的带尾按实拍长度垂落，只遮住实际重叠处，带下仍可见的开合保留。',
    separate && '沿接缝整理肩线与下摆，放松临时拉扯，保持原来宽度和垂长。',
  ]
    .filter(Boolean)
    .join('');
}
