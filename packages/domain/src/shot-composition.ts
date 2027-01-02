import type { CommerceSlot } from './commerce';
import {
  isGuidedNightEdition,
  isNightEdition,
  requiresNightRim,
  isAutoStudy,
  isFramedStudy,
  isCropOnlyStudy,
  usesRoomSeries,
  usesStagedCover,
  type ShotDesign,
  type StudyArea,
} from './commerce-direction';

type Stage = NonNullable<ShotDesign['staging']>;
type Kind = Stage['kind'];
type Module = NonNullable<CommerceSlot['module']>;
type Angle = NonNullable<ShotDesign['camera']>['angle'];

// A+ is a continuous campaign. Keep the light and set fixed, and use
// physical evidence instead of inventing capabilities to fill a module.
const modulePictures: Record<Module, [Kind, string]> = {
  品牌首屏: ['signature', '整体剪影与最有辨识度的外观'],
  核心卖点: ['study', '识别性最强的部件与相连边缘'],
  产品展示: ['balance', '正对已知的识别部位，让它落在清晰焦平面内'],
  使用场景: ['context', '商品与真实承托环境的尺度关系'],
  材质细节: ['study', '一片原有纹理的连续走向和表面反光'],
  功能介绍: ['graphic', '可见部件与主体的位置关系，保持静止'],
  规格参数: ['signature', '真实长宽比例，轮廓不受广角拉伸'],
  尺寸说明: ['graphic', '对齐同一平面的外缘和跨度，不画刻度'],
  结构拆解: ['study', '可见的衔接与转折，保留原有装配状态'],
  使用步骤: ['balance', '原状下便于识别的一侧，不演示动作'],
  适用人群: ['context', '主体在近处与远处背景的层次，不表现具体人群'],
  对比展示: ['graphic', '同一实物上明暗两面的区别，不添加对比品'],
  包装内容: ['signature', '照片证实的物件与排列，不补画包装'],
  品牌故事: ['context', '空间纵深与外观特征的呼应'],
  常见问题: ['study', '外沿与相邻表面的造型过渡'],
  购买提示: ['balance', '完整外观与真实状态，保留原有痕迹'],
};
export function moduleKind(name: Module) {
  return modulePictures[name][0];
}

const controlledView =
  /(?:保持|固定|锁定|沿用|不变|不改|不换|原图|禁止改变)(?:原图|拍摄|的|原有|相机|原)?(?:角度|高度|摆放|朝向|视点|机位|视角|视角方向|姿态|构图)|(?:不可|不能|禁止|不得|不要|不许)(?:变更|改变|变换|更换|改动)(?:原图|原物|原有|原来|原)?(?:摆放|姿态|位置|角度|机位|构图|朝向|方向)|平铺|正面拍|侧面拍|侧拍|平拍|正视|水平机位|same (?:view|perspective|angle)|keep (?:the )?(?:original )?(?:view|pose|angle|orientation)|no (?:rotation|tilt)/iu;
const framingLock =
  /(?:原图|原来|固定|锁定|保留|保持|沿用|不改|一样的)(?:原图|参考图|的|原|原有)?(?:构图|取景|位置|画面比例|占比|景别)|(?:构图|景别|取景)不变|原图位置|same (?:framing|composition)|keep (?:the )?(?:framing|composition)/iu;
const placementLock =
  /居中|居左|居右|偏左|偏右|左置|右置|画面中心|三分线|留白|主体(?:在|靠|置于)|置于.{0,12}[左右]|靠[左右]|放在.{0,12}[左右]|cent(?:er|re)(?:ed|d)?\b|(?:on|at) (?:the )?(?:left|right)/iu;
const sizeLock =
  /画幅|占比|占画面|近景|远景|全景|中景|景别|拍摄距离|主体距离|占.{0,5}[一二三四五六七八九十]成|(?:占|填满|铺满|fills?|occup(?:y|ies))[^，。,]{0,12}[0-9]+\s*[%％]|[%％]\s*(?:的?画面|of (?:the )?frame)|wide shot|full frame|medium shot/iu;
const topDown = /正上方|顶拍|垂直俯拍|垂直向下|overhead|top[- ]down/iu;
const plainBackground =
  /白底|黑底|(?:纯|单)色背景|透明背景|[黑白红蓝绿黄灰紫粉]色?(?:无缝)?背景|(?:white|black|transparent|solid[- ]colou?r) background/iu;
const closeUp = /特写|极近景|微距|局部近拍|放大|macro|close[- ]?up/iu;
const proofOfPosition =
  /保持原图位置|居中|居左|居右|正上方|俯视|俯拍|仰拍|低机位|机位|平视|侧拍|视角|特写|近景|远景|全景|中景|构图|正面|背面|拍摄角度|macro|close[- ]?up|overhead|eye[- ]level|low[- ]angle/iu;

const stationary =
  /(?:机位|相机位置|镜头位置|相机角度)(?:保持)?(?:不动|不变|固定|锁定)|(?:不要|不得|不可|禁止|不能|不许|不)(?:挪动|移动|调整)(?:相机|镜头|机位)|固定相机位置|keep (?:the )?camera (?:still|fixed)|(?:do not|don't) move (?:the )?camera|fixed camera/iu;

export function cameraConstraints(text: string) {
  return {
    angle: controlledView.test(text) || framingLock.test(text) || stationary.test(text),
    frame: framingLock.test(text),
    position: placementLock.test(text),
    size: sizeLock.test(text),
  };
}

export function explicitAngle(angle: Angle, positive: string) {
  switch (angle) {
    case 'low':
      return '相机贴近实物底缘向上拍，画面以前立面为主，上缘压成一条窄线，顶面几乎不可见，背景水平线贴近下沿。';
    case 'high':
      return topDown.test(positive)
        ? '视轴垂直向下，承托面铺满背景。'
        : '镜头从斜上方向下，已知上缘清楚可见，向近处展开。';
    case 'level':
      return '镜头与实物中段等高，水平拍摄。';
    default:
      return '';
  }
}

const closeTargets = [
  '上段可见外缘与相连部位，轮廓横贯画面，主体下端出框',
  '中段最清晰的纹路或色泽分界，一侧带出真实外沿，上下端均出框',
  '下段邻近承托处的表面和已知底边，保留接触阴影，上段出框',
  '侧边的材质交界与相邻纹路，一侧轮廓纵贯画面，另一侧出框',
  '实物最宽处的弧线或转角与附近表面，边线伸出画外',
  '上段接入主体处的纹路或色泽变化，保留相连轮廓，下段出框',
  '实物中部清楚的部件关系或色彩过渡，前后两端出框',
  '下部靠近外沿的可见纹路与明暗交界，远端出框',
];
// Shape is a cue for visual rhythm, never evidence about a category.
// Keep the four camera alternatives independent of the environment.
// In particular a dark long flatlay and a bright vertical still life
// must not collapse to the same composition at a manually tied location.
function approach(shot: ShotDesign) {
  const axis = shot.staging?.axis;
  if (axis === 'diagonal') return 3;
  if (axis === 'horizontal') return 2;
  if (axis === 'balanced') return 4;
  const subject = shot.staging?.subject ?? shot.photo;
  if (subject?.tone === 'cool' || subject?.tone === 'green' || subject?.contrast === 'flat') return 1;
  return 0;
}

// A reference can contain a different product. Its color has no say in
// which part of this subject separates best from the surrounding scene.
function subjectEdge(subject: Stage['subject']) {
  if (!subject) return '';
  if (subject.contrast === 'flat') return '用清晰剪影分开实物与同亮度的背景';
  if (subject.tone === 'cool') return '沿实物外侧保留细窄亮缘，明暗渐变贴合原有表面';
  if (subject.tone === 'warm') return '对焦高光与固有色的交界，受光面保留细微层次';
  if (subject.contrast === 'high') return '让原有深浅分界清晰可辨，不遮住轮廓';
  return '以柔和的明暗过渡表现原物的轮廓变化';
}
// Only use a clear, measured accent to direct the photograph. Neutral
// packaging and warm room light alone are not proof of an accent color.
// A supplied style or background may contain somebody else's product.
function accent(shot: ShotDesign) {
  if (shot.source !== 'sample' || shot.limited || !shot.photo || shot.mood === 'night') return;
  for (const rgb of shot.palette ?? []) {
    const r = parseInt(rgb.slice(0, 2), 16),
      g = parseInt(rgb.slice(2, 4), 16),
      b = parseInt(rgb.slice(4), 16);
    if (Math.max(r, g, b) - Math.min(r, g, b) < 64) continue;
    if (shot.photo.tone === 'warm' && r > g && r > b)
      return g - b >= 40
        ? { shift: 5, light: '保留琥珀暖调的浅亮层次，细微过渡从亮部逐渐显现' }
        : { shift: 0, light: '保护红色层次，亮处避免过曝，用克制的中性暗面衬托浓色' };
    if (shot.photo.tone === 'cool' && b > r && b >= g)
      return g - r >= 40
        ? { shift: 5, light: '用通透的浅色反光分开冷色层次，减少浓重阴影' }
        : { shift: 0, light: '高光干净，冷色暗部保留密度，以窄亮边分离轮廓' };
    if (shot.photo.tone === 'green' && g > r && g > b)
      return { shift: 9, light: '以轻盈的明度过渡衬托自然色泽，阴影通透' };
    if (shot.photo.tone === 'violet' && r > g && b > g)
      return { shift: 3, light: '保持冷暖相交的色彩层次，避免破坏原有色相' };
  }
}

const lightingProfiles = [
  '光区与暗区分成干净的两块，实物和背景之间保留明度差',
  '柔和的亮带顺着长轴衰减，原有光泽连续可读',
  '让光线擦过横向的起伏，凹处保持材质层次',
  '以一条有方向的窄高光突出两端与中段的衔接',
  '控制周围杂光，中心受光向外逐渐过渡',
];
// Only describe what reaches the surface. An eye-level horizon and
// distant bokeh counteract an explicit plan to shoot downwards.
const projections = [
  '两片相交的多边形色块',
  '通透的弧形折射纹',
  '狭长的银灰光缝',
  '岩石纹理一般不规则的暗边',
  '斑驳的城市线形灯影',
  '一角精细的金色反光',
  '平行的半透明格栅影',
  '边缘疏密交错的叶影',
  '一道宽阔的运动场弧线',
  '水面反射产生的柔亮波纹',
  '互相垂直的建筑阴影',
  '从画面边缘切入的窗影',
  '帘幕般的深浅褶影',
  '渐变的半透明色带',
  '几道墨色的细影',
  '拱形的明暗分界',
];
export function projectedScene(shot: ShotDesign) {
  return (
    (shot.mood === 'night' ? '暗调' : '') + '承托面铺满整个背景，表面映出' + projections[shot.environment]
  );
}

export function adaptLighting(shot: ShotDesign, light: string, overhead: boolean) {
  const base =
    overhead && /远景|光斑|无影/u.test(light)
      ? '侧上方照明，保留投影的形状与实物的接触阴影'
      : /无影/u.test(light)
        ? '宽柔光照亮表面，保留渐淡的自然投影'
        : light;
  const measured = accent(shot);
  const edge = shot.photo?.angle;
  const axis = edge === 'left' ? '左' : edge === 'right' ? '右' : '';
  const boost =
    shot.source === 'sample' && shot.mood === 'luminous'
      ? '延续样片明亮的受光层次，压暗背景时仍让实物清楚透亮'
      : '';
  return [
    axis && shot.source === 'sample' ? base.replace(/[左右]侧包裹/u, axis + '侧包裹') : base,
    shot.staging?.axis && lightingProfiles[approach(shot)],
    measured?.light,
    boost,
  ]
    .filter(Boolean)
    .join('。');
}

const locationGroups = [
  /海边|海岸|海面|海景|沙滩|海滩|沙岸|beach|seaside|coast/iu,
  /球场|运动场|跑道|体育场|stadium|running track/iu,
  /城市|街道|街角|街景|马路|city|street|urban/iu,
  /树林|树影|叶影|丛林|森林|林间|林地|forest|woods/iu,
  /展厅|展台|陈列室|收藏室|showroom/iu,
  /室内|室内一角|画室|客厅|设计室|档案室|收藏室|展厅|摄影棚|indoor/iu,
  /室外|户外|庭院|海岸|运动场|露台|街道|林间|连桥|地形|outdoor/iu,
  /摄影棚|摄影室|影棚|studio/iu,
  /幕布|褶皱|剧场|帷幕|curtain/iu,
];
// Drop an incompatible automatic set from both preview and request.
// Never rewrite the user's own location or a locked reference.
export function excludesLocation(text: string, scene: string) {
  return text
    .split(/[，,。；;！!\n]/u)
    .some(
      (clause) =>
        /不要|禁止|禁用|不许|不在|不用|不使用|不出现|避免|拒绝|请勿|不得|不可|不能|\b(?:avoid|without|no|not)\b/iu.test(
          clause,
        ) && locationGroups.some((group) => group.test(clause) && group.test(scene)),
    );
}

export function requestedBackdrop(positive: string) {
  return (
    plainBackground.test(positive) ||
    /(?:在|于|选择|使用)[^，。；,\n]{1,28}(?:拍摄|取景|布景|实拍)|(?:摆|放|置)(?:在|于)[^，。；,\n]{0,16}(?:台面|窗边|桌上|桌面|地板上|室内|草地上|水面上)|(?:photographed|shot|shoot|photograph) (?:in|at|on|against) (?:a |an |the )?(?!portrait|landscape|profile)/iu.test(
      positive,
    ) ||
    /(?:锁定|指定|固定)(?:原图)?(?:场景|背景|布景)|(?:背景为|背景是|以.+为背景)/iu.test(positive)
  );
}

// New set suggestions are opt-in. Check both facts and instructions, even
// for exclusions. A product name can contain what looks like a command.
export function freeLocation(text: string) {
  const words = text.replace(
    /不锈钢|不[沾粘]锅|[一单1]只|(?:台灯|吊灯|壁灯|落地灯|阅读灯)(?=[，,。；;\s]|$)/gu,
    '',
  );
  if (requestedBackdrop(words) || locationGroups.some((place) => place.test(words))) return false;
  const direction =
    /不|无须|禁|避免|只|保持|保留|锁|指定|角度|机位|正面|背面|朝向|平视|[俯仰]|居中|[横竖]放|方向|[上下左右]方|摆拍|[放摆置]在|取景|拍摄|[靠朝]向?|配色|色调|风格|复古|海报|留白|构图|极简|纯色|[白黑灰]底|[逆顶柔侧]光|光影|投影|[窗墙幕景灯]|摄影/u;
  const place =
    /台面|地面|厨房|浴室|卧室|阳台|咖啡[馆店]|户外|桌|日落|黄昏|晨曦|雪地|草地|水面|在.{1,24}[中上里下]/u;
  const specified =
    /\b(?:no|without|not|keep|avoid|only|angle|view|cen(?:ter|tre)\w*|above|below|on|in|at|against|table|surface|floor|wall|windows?|lighting|light|flat|horizontal|vertical|position|style|background|sunset|kitchen|countertop|vintage|sepia|backdrop|pastel|monochrome|minimalist)\b/iu;
  return !direction.test(words) && !place.test(words) && !specified.test(words);
}

export function compositionProblem(positive: string, shot: ShotDesign) {
  if (closeUp.test(positive)) {
    if (shot.limited) return '样品细节不够清楚，请补充清晰照片或取消局部特写。';
    if ((shot.pieces ?? 1) > 1 || shot.views.some((v) => v.role === 'member'))
      return '多件套装需一起入镜，请拆分商品后再指定局部特写。';
  }
  const left = /(?:居左|左置|主体靠左|商品靠左|主体位于左侧|place on the left)/iu.test(positive);
  const right = /(?:居右|右置|主体靠右|商品靠右|主体位于右侧|place on the right)/iu.test(positive);
  if ((left && right) || ((left || right) && /居中|主体在画面中心|cent(?:er|re)ed/iu.test(positive)))
    return '同一画面指定了不同的主体位置，请确认居左、居中或居右。';
}

function studyIndex(stage: Stage, n: number, detail?: number) {
  const start =
    stage.emphasis && stage.emphasis !== 'even' ? { upper: 0, middle: 1, lower: 2 }[stage.emphasis] : 0;
  // For new automatic studies, use the measured emphasis and advance
  // the visible area when the same palette comes around again.
  if (detail !== undefined) {
    const band = Math.floor(detail / 4);
    return ((start + detail + band) % 4) + (band % 2) * 4;
  }
  return ((start + n) % 4) + (n & 8 ? 4 : 0);
}

// The second set of close-ups starts on the widest edge. Indices 0 and 5
// both aim at the upper end, even though their lighting and prose differ.
const studyAreas = ['upper', 'middle', 'lower', 'edge', 'edge', 'upper', 'middle', 'lower'] as const;
function compositionNumber(shot: ShotDesign) {
  return (
    (shot.composition +
      approach(shot) +
      (accent(shot)?.shift ?? 0) +
      Math.floor((shot.referencePosition ?? 0) / 16)) %
    16
  );
}

export function studyArea(shot?: ShotDesign): StudyArea | undefined {
  if (
    !shot ||
    !isAutoStudy(shot.styling?.version) ||
    shot.staging?.revision !== 4 ||
    shot.staging.kind !== 'study' ||
    shot.source !== 'sample' ||
    shot.limited ||
    shot.camera?.whole ||
    (shot.pieces ?? 1) !== 1 ||
    shot.views.length !== 1 ||
    shot.views[0]?.role !== 'primary' ||
    shot.views[0].region ||
    shot.views[0].view
  )
    return;
  return studyAreas[studyIndex(shot.staging, compositionNumber(shot))];
}

// These ends refer to the photograph, never the supposed use of the object.
function studyFrame(area: StudyArea, axis: Stage['axis'], version?: number) {
  if (version === 20 && area === 'edge')
    return {
      focus: '一侧外轮廓和贴边的一小段表面',
      crop: '实物占约七成，背景占约三成。仅一条轮廓线穿过画面中部，随真实弧度延伸，不展现商品中心和端点',
    };
  if (area === 'middle')
    return {
      focus: '中段的连续纹理或接缝',
      crop: isCropOnlyStudy(version)
        ? '放大到中段充满画面，实物沿原走向从两处画框边缘穿出，两端都在画外。沿一侧外缘只留窄条背景'
        : '主体占约八成，沿一侧实物外缘留出窄条背景，两端都出框',
    };
  if (area === 'edge')
    return {
      focus: '一侧外轮廓和贴边的一小段表面',
      crop: '外轮廓穿过画面中心，背景占约一半，实物中心和两端都出框',
    };
  const upper = area === 'upper';
  const end =
    axis === 'horizontal'
      ? upper
        ? '画面左端'
        : '画面右端'
      : axis === 'diagonal'
        ? upper
          ? '斜向较高的一端'
          : '斜向较低的一端'
        : upper
          ? '最上端'
          : '最下端';
  return {
    focus: end + '，完整露出端部轮廓和紧邻结构',
    crop: '从端部往内只取约三分之一长度，端外留约四分之一画幅，中段和另一端出框',
  };
}

export function studyShift(shot: ShotDesign, history?: readonly StudyArea[]) {
  if (!history?.length) return;
  const area = studyArea(shot);
  if (!area || !history.includes(area)) return;
  // Crossing a phase boundary can keep the same area even after +1.
  for (const shift of [1, 2, 3] as const) {
    const next = studyArea({ ...shot, composition: (shot.composition + shift) % 16 });
    if (next && !history.includes(next)) return shift;
  }
}

// The primary detail comes from the photograph. Vary focus and scale
// without specifying a second, potentially incompatible part of the item.
const detailFrames = [
  '清晰区集中在画面三分处，交接位置清晰，未对焦处渐隐',
  '沿可见交界贴近，焦点落在前端，后段逐渐虚化，前后位置不互换',
  '紧靠表面，表现光线掠过时的细微变化，沿真实走向保持深焦',
  '以相邻部位怎样相接为中心，清晰区向内延伸，保留一小块背景',
] as const;

const closeFrames = [
  '极近取景，放大真实外沿，画面只在一角留出少量背景，焦点贴着边缘',
  '实物占画面约三分之二，轮廓外留出一侧背景，清晰处沿真实表面延伸',
  '沿可见表面斜向贴近，近处清晰，向远处逐渐虚化，保留实际朝向',
  '正对相接处，交界在画面三分处，相邻的实物区域都清楚，背景落在外侧',
] as const;

// Lighting instructions can contain “unchanged” or “original” without
// locking the pose. Remove the light phrase only when testing the frame.
export function automaticDetailFrame(text: string) {
  if (closeUp.test(text) || /(?:不要|不能|不许|禁止|别)动(?:原图|原有)?(?:构图|机位|取景)/u.test(text))
    return;
  return detailFrameText(text);
}

function detailFrameText(text: string) {
  return text.replace(
    /(?:(?:保持|沿用|固定|保留)?(?:原图|原有|原始|原)的?)?(?:自然光|光比|光位|光向|光型|光线|光照|侧逆光|逆光|顺光|侧光|顶光|采光|柔光|背光|灯位|灯光|照明)(?:不变)?|\b(?:(?:keep (?:the )?)?(?:original|fixed|natural|side) )?(?:light(?:ing)?|backlit)\b/giu,
    '',
  );
}

const lightControl =
  /光向|光位|光比|光型|指定光|原(?:图|有|始)?光(?:线|影|照)|(?:保持|沿用|固定|保留)(?:原图|原有|原始|的)?(?:灯光|光线|自然光|照明)|光线不变|照明不变|fixed lighting|keep (?:the )?(?:original )?light/iu;

const shots: Record<Kind, string[]> = {
  signature: [
    '轴对称的正面肖像，背景化为一整片柔焦色面',
    '长焦压缩空间，远处只剩一道横向明暗分界，轮廓清晰突出',
    '轮廓剪影式布景，受光边缘从大面积暗部中分离，实物正面有细节',
    '保留脚下清晰的接触关系，以近处质感和远处虚焦形成反差',
    '原物与接触影成一体，背景收成垂直线条，线条避开商品边缘',
    '对焦最前缘，近处承托面占据下沿，远处完全化成散景',
    '紧凑静物肖像，保留实物边缘清晰细节，背后留出大块没有纹理的亮面',
    '将实物与背景相隔一段距离，用一明一暗两个层次勾画完整剪影',
  ],
  context: [
    '用场景已有的边界在近处形成大幅虚焦框景，透过它看向远处实物',
    '拉开纵深，近处铺开大面积地面纹理，两侧线条向远端收束',
    '环境纪实全景，远处的空间层次清晰可读，近处只留一角虚影',
    '长焦远眺，近中远景压成三条不同亮度的横带，实物独占中层',
    '沿现有空间向远处眺望，前景整片柔焦遮到画面边缘，主体周围保持通透',
    '空间从近到远延展，侧边有一道清晰的亮区将视线从近处引到商品',
    '从场景内部隔着大片留白远看，小幅实物与远处环境形成强烈尺度反差',
    '场景外缘在镜头前形成偏心框景，突出纵深和清晰的中景主体',
  ],
  graphic: [
    '几何化俯视，投影沿对角线穿过空处',
    '俯视平面静物，整幅主要呈现承托面原有质感与实物上沿的区别',
    '俯视画面由受光面和背光面分成两块，以轮廓分界',
    '压平透视，利用承托面上有方向的纹理组织俯视画面',
    '俯视取景，以实物的投影为叙事重点，完整拍入影子的末端',
    '画面俯视展开，以投在表面的光为图形主线，实物位于明暗交接处',
    '俯视静物，清晰的边缘与大面积单纯的受光面组成疏密对比',
    '以接触处为支点取俯视画面，前后距离压缩，轮廓与斜向明暗走势交叉',
  ],
  study: [
    '景深极浅，焦点只落在一处真实交界，外侧渐隐',
    '清晰纹路从一端连续延伸至另一端，保留立体层次',
    '聚焦最清楚的一段亮暗过渡，背景化成均匀的光斑',
    '让实物边线从近到远穿过焦平面，沿线由锐利过渡到柔焦',
    '轮廓极锐利，虚化轮廓以外的所有线条，形体边缘成为分界线',
    '保持深焦，细小纹路和相邻材质同时清晰，以真实肌理铺陈细节',
    '一条清晰细节带横跨取景中心，前后逐渐散焦',
    '将最细的明暗交界放在焦点处，保留清晰表面与无纹理背景的反差',
  ],
  balance: [
    '视觉平衡。一侧保留大片负空间，背景只剩弧形光斑',
    '视觉平衡。用横向延伸的环境线条回应实物边缘，线条不穿过主体',
    '视觉平衡。保留一整块安静色面，用清晰侧缘隔开明暗',
    '视觉平衡。让斜向光影占据大半画面，以实物轮廓收住视线',
    '视觉平衡。用一条远处的垂直亮带与实物相互呼应',
    '视觉平衡。让接触面逐渐过渡为空旷背景，用一段长影连接虚实两面',
    '视觉平衡。由近处的投影引向实物，画面边沿留出大片安静的虚焦过渡',
    '视觉平衡。利用表面上的光线走势，实物仅占一端，另一端把空间完全展开',
  ],
};
function layout(kind: Kind, n: number) {
  return shots[kind][(n % 4) + (n & 8 ? 4 : 0)]!;
}

// At a fixed location there is no second set to make two takes distinct.
// Change camera height and subject scale independently of the quadrant.
// Every option keeps the near / distant / overhead roles distinct.
const uprightHeights = [
  '镜头略低于商品中段，校正立面透视',
  '相机放在实物下段，以长焦校正透视',
  '镜头平视商品中段，校正立面透视',
  '相机与实物上段等高，水平取景校正透视',
];
const locationViews = [
  {
    near: '从实物底缘附近微仰，承托面压成下沿一条窄线',
    nearSize: '八成',
    far: '从承托面边缘贴地望向远处，前景铺满画面下半部',
    farSize: '四分之一',
    high: '五十五度',
    highSize: '六成',
  },
  {
    near: '从实物斜上方约二十五度取景，交代可见上沿和身前的承托面',
    nearSize: '七成',
    far: '站远从侧上方斜向下拍，让承托面斜穿画面',
    farSize: '三成',
    high: '八十五度',
    highSize: '四成',
  },
  {
    near: '镜头与实物中段齐平，正对有依据的一面，外轮廓清晰完整',
    nearSize: '四分之三',
    far: '从实物中段等高的位置平视远景，近处与远处保持层次',
    farSize: '四分之一',
    high: '六十五度',
    highSize: '五成半',
  },
  {
    near: '相机从有依据的一侧斜上方约四十度近拍，强调上沿到接触点的纵深',
    nearSize: '八成半',
    far: '从斜上方约四十五度远观，画面大部交代实物周围的空间',
    farSize: '三成',
    high: '七十五度',
    highSize: '四成半',
  },
] as const;

// This is the single source for the preview, provider and post-generation
// checks. All choices are functions of the paid snapshot, not live history.
export function composeFrame(
  slot: CommerceSlot,
  options: {
    text: string;
    positive: string;
    specific: string;
    preserve: boolean;
    explicit: string;
    cue: string;
    landmark: boolean;
  },
) {
  const shot = slot.shoot!,
    stage = shot.staging!,
    { kind } = stage;
  const { text, positive, specific, preserve, explicit, cue } = options;
  const series = usesRoomSeries(shot.styling?.version);
  const nightSet = isNightEdition(shot.styling?.version);
  const stagedCover = usesStagedCover(shot.styling?.version) && kind === 'signature';
  const lock = cameraConstraints(text);
  // Four roles recur every fourth clone. Advance one camera when the
  // reference list crosses sixteen without renumbering retained slots.
  const n = compositionNumber(shot);
  const side = (nightSet ? shot.environment % 2 : n & 4) ? '右' : '左';
  const cluster = (shot.pieces ?? 1) > 1 || shot.views.some((v) => v.role === 'member');
  const ownFrame = !!specific && (proofOfPosition.test(specific) || lock.position || lock.size || lock.angle);
  const macro =
    !shot.camera?.whole &&
    !cluster &&
    !shot.limited &&
    (closeUp.test(positive) ||
      (!ownFrame && !options.landmark && !lock.frame && !lock.size && !lock.position && kind === 'study'));
  const fixed = lock.frame || ownFrame;
  const keepSlant =
    (shot.styling?.version === 12 || nightSet) && stage.axis === 'diagonal' && !fixed && !macro;
  const exactAngle = preserve || lock.angle || cluster || keepSlant;
  const main = stage.axis === 'diagonal' && !exactAngle && !fixed && !lock.position && !lock.size && !macro;
  const expectedAxis =
    main && kind === 'signature' ? 'vertical' : main && kind === 'graphic' ? 'horizontal' : undefined;
  const whole = shot.limited || cluster || shot.camera?.whole || options.landmark;
  const moduleFocus = slot.module ? modulePictures[slot.module][1] : '';
  const parts: string[] = [];
  const add = (s: string) => {
    if (s) parts.push(s);
  };
  const place = (s: string) => {
    if (!lock.position) add(s);
  };
  const size = (s: string) => {
    if (!lock.size) add(s);
  };
  const view = (s: string) => {
    if (!exactAngle) add(s);
  };
  if (keepSlant)
    add(
      shot.styling?.sceneLight === 2
        ? '只保留实物自身的斜向姿态、承重边与可见面，舍弃原片桌面与环境，校正画面歪斜，不改成俯视平铺'
        : '照实拍可见面和承重处布置商品，保持物体本身的姿态与透视，校正画面歪斜，不凭斜向轮廓把商品改成俯视平铺',
    );
  const chosen = !!explicit || fixed || lock.angle || lock.position || lock.size;
  const overhead = shot.camera?.angle === 'high' && topDown.test(positive);
  const plane = overhead || plainBackground.test(positive);
  const location =
    (shot.source === 'custom' || shot.source === 'background') &&
    !chosen &&
    !exactAngle &&
    !plane &&
    !expectedAxis &&
    !shot.limited
      ? locationViews[n % locationViews.length]
      : undefined;
  let focus = cue || moduleFocus;
  const detail = shot.styling?.version === 6 && macro && kind === 'study';
  const area = isFramedStudy(shot.styling?.version) && macro && !fixed ? studyArea(shot) : undefined;
  if (area) {
    const study = studyFrame(area, stage.axis, shot.styling?.version);
    focus = study.focus;
    add('本张是局部特写。保留实拍朝向与倾角，只拍' + focus);
    add(study.crop);
  } else if (macro) {
    focus ||= closeUp.test(positive)
      ? '指定的真实局部及其连接处'
      : closeTargets[studyIndex(stage, n, detail ? shot.environment : undefined)]!;
    add('本张是局部特写。只拍' + focus + '，主动让其余部分出框，保留相邻结构作定位');
    if (!fixed) {
      if (detail) {
        add(closeFrames[Math.floor(shot.environment / 4)]!);
      } else if ((shot.styling?.version === 5 || shot.styling?.version === 8) && kind === 'study') {
        add(detailFrames[Math.floor(shot.environment / 4)]!);
      } else {
        add(layout('study', n));
        add(n & 4 ? '纹理细节占画面约三分之二' : '纹理细节铺满主体一侧');
      }
    }
  } else if (fixed) {
    add('按指定取景，保持指定的实物比例和位置');
    if (!specific)
      add(
        {
          signature: '以清晰边线呈现完整外形',
          context: plane ? '用背景的疏密衬托实物' : '对焦实物，突出环境前后层次',
          study: '用局部清晰度突出相邻结构',
          graphic: '用投影与原物形成图形关系',
          balance: '突出外围空白与主体的明暗对比',
        }[kind],
      );
  } else {
    switch (kind) {
      case 'signature':
        if (nightSet) {
          if (shot.styling?.version === 23) view('水平长焦平视实物侧面，视平线穿过主体中点');
          else if (!requiresNightRim(shot.styling?.version)) view('中长焦对准实物可见面，保持真实承重面');
          size('完整实物最长边占画幅约' + (shot.environment & 2 ? '三分之二' : '四分之三'));
          place('实物中轴在画面从左数' + (side === '右' ? '六' : '四') + '成处，布景从另一侧入画');
          add('焦点落在实物，接触阴影从底缘生根');
          focus ||= '完整外形与比例';
          break;
        }
        if (expectedAxis === 'vertical') {
          add(
            '相机正上方俯视平铺，长轴在画面正中，两端分居正上和正下，上端和下端横坐标相同，对齐画面垂直中线',
          );
        } else {
          view(
            shot.perspective
              ? (shot.styling?.version ?? 0) >= 2
                ? '长焦镜头与商品上缘等高，水平拍摄立面，消除俯视缩短'
                : uprightHeights[n % 4]!
              : (location?.near ??
                  (n & 8
                    ? n % 2
                      ? '轻微俯向可见上缘，与实物正面成小角度'
                      : '由实物前侧平视，拉开背景距离'
                    : n % 2
                      ? '由实物中段平视'
                      : '镜头放低至实物下段，正对有依据的一面')),
          );
          if (stagedCover && !chosen && !plane && stage.axis === 'vertical')
            place('实物中轴位于画面从左数' + (side === '右' ? '六' : '四') + '成处，另一侧留给布景');
          else if (n % 4 !== 0) place('重心略靠' + side);
          else if (location)
            add(n & 4 ? '近处取景，突出接触点和下段轮廓的透视' : '退后用长焦压缩纵深，突出整体剪影');
        }
        size(
          stagedCover && !chosen && !plane
            ? '完整实物最长边占画幅约' + (n % 2 ? '三分之二' : '四分之三')
            : location
              ? '完整实物占可用画幅约' + location.nearSize
              : n & 8
                ? n & 4
                  ? '完整实物占可用画幅约七成'
                  : '完整实物占可用画幅约八成'
                : n & 4
                  ? '完整实物占可用画幅约八成'
                  : '完整实物占可用画幅约四分之三',
        );
        add(
          plane
            ? '交代外缘与原有色块的关系'
            : expectedAxis === 'vertical'
              ? layout('graphic', n)
              : lock.position && n % 4 === 0
                ? '轮廓与虚化背景清晰分离'
                : shot.styling?.version === 5 || shot.styling?.version === 7 || series
                  ? '焦点落在实物，保留清晰的接触关系与可辨认的背景结构'
                  : layout(kind, n),
        );
        focus ||= '完整外形与比例';
        break;
      case 'context':
        if (nightSet) {
          view(
            shot.styling?.version === 23
              ? '水平长焦沿同一可见面退远取景，保持镜头高度'
              : '沿有实拍依据的一面退远取景，后景结构清楚可辨',
          );
          size('完整商品最长边占画幅约四成');
          place(
            shot.styling?.version === 19 || isGuidedNightEdition(shot.styling?.version)
              ? '实物中心与画面中线等高，在' + side + '侧三分线上，另一侧展开远景'
              : '实物落在' + side + '下方三分交点，另一侧展开远景',
          );
          add('透视统一，实物锐利，近处承托面与远处环境层次分明');
          focus ||= '实物与周围空间的尺度关系';
          break;
        }
        if (shot.styling?.sceneLight === 2) {
          if (shot.perspective) view('保持水平中长焦，以环境的前后层次扩大取景');
          size('完整实物最长边占画幅约四成');
          place('商品中心靠' + side + '侧三分线，略低于中线，另一侧展开环境');
          add('近处承托面和商品同在焦内，后景随距离缩小，主体轮廓独立清楚');
          focus ||= '商品与后景的真实尺度差';
          break;
        }
        if (series && shot.perspective) view('保持水平中长焦，以环境的前后层次扩大取景');
        if (!plane && (shot.source === 'background' || shot.source === 'custom')) {
          view(location?.far ?? (n & 4 ? '从承托面边缘的低视点向前看' : '从侧上方斜向下拍，露出大片承托面'));
        }
        if (!lock.size)
          add(
            plane
              ? '背景留出大片空白'
              : shot.styling
                ? '背景有清楚的空间纵深，实物仍清晰可认'
                : '环境占画面三分之二以上',
          );
        size(
          shot.styling?.version === 7 && !chosen && !exactAngle
            ? '实物最长边占画幅约三分之一'
            : (shot.styling?.version ?? 0) >= 3 && !chosen && !exactAngle
              ? '实物最长边占画幅约五成'
              : shot.styling
                ? n & 4
                  ? '实物最长边占画幅接近一半'
                  : '实物最长边占画幅约四成'
                : exactAngle
                  ? '商品最长边约四成'
                  : '实物仅占画幅约' + (location?.farSize ?? (n & 4 ? '三成' : '四分之一')),
        );
        place('完整实物落在' + side + (n & 8 ? '上方' : '下方') + '的三分交点');
        add(
          plane
            ? '用四周留空表现实物的大小和比例'
            : shot.styling?.version === 5 || shot.styling?.version === 7 || series
              ? '拉开商品与远景的距离，保留承托面和后景的自然尺度差'
              : layout(kind, n),
        );
        add('商品独立、锐利且可辨认');
        focus ||= plane ? '完整轮廓与留白的尺度' : '远处实物与周围空间的关系';
        break;
      case 'graphic':
        if (expectedAxis === 'horizontal') {
          add(
            '正上方垂直俯视平铺，长边与画面下沿平行。两端分别在最左和最右，同一水平线上，中点和两端高度完全相等',
          );
        } else {
          view(
            '大角度俯视，相机移到实物斜上方约' +
              (location?.high ??
                (shot.styling && stage.axis === 'vertical' ? '四十度' : n & 8 ? '七十五度' : '六十度')) +
              (plane ? '，实物轮廓清晰' : '，画面里只有实物和承托面，没有地平线或远处立面'),
          );
          place('重心位于' + side + (n & 8 ? '下方' : '上方'));
        }
        size('完整实物占画幅约' + (location?.highSize ?? (n & 4 ? '五成' : '六成')));
        add(
          plane ? '强调不同部位的外形转折' : exactAngle ? '以几何投影和原物的边界组织形状' : layout(kind, n),
        );
        focus ||= '原有配色分界与投影';
        break;
      case 'study':
        if (shot.styling?.version === 13) {
          place('实物重心在画面' + side + '下方的三分线交点');
          size('完整实物的长边不到一半，约占画幅四成');
          add(
            shot.styling.sceneLight
              ? '实物从头到尾清晰，另一侧留大片连续净空，仅在着地处保留短接触影'
              : '贴地长投影伸向另一侧的大片净空，实物从头到尾清晰，不在画面正中',
          );
          focus ||= shot.styling.sceneLight
            ? '可见部件的色差、边界与着地关系'
            : '可见部件的色差、边界与整体投影';
          break;
        }
        place('主体在' + side + '半幅');
        size('完整轮廓占画幅约六成');
        add(whole ? '保留两端和外缘，使用掠光呈现可见结构' : '全貌清晰，强调相邻部位与外缘');
        add(layout('study', n));
        focus ||= '可见的部件关系';
        break;
      case 'balance':
        if (series && shot.perspective) view('水平正对已见立面，空白侧保持完整');
        else if (shot.source === 'style' && !slot.module)
          view('从有依据的一侧贴近承托面平视，轮廓落在明暗交界');
        else view(n & 8 ? '轻微侧俯，保持有照片依据的面朝向镜头' : '低视点贴近有照片依据的一侧');
        place('主体完整落在' + side + '半幅');
        size(cue ? '放大到能看清指定部位，完整轮廓约占画面七成' : n & 4 ? '约占画面五成' : '约占画面六成');
        add(
          lock.position || plane || shot.styling?.version === 7 || series
            ? '视觉平衡。明暗面分开，利用层次突出实物'
            : layout(kind, n),
        );
        focus ||= '轮廓转折和明暗反差';
        break;
    }
  }
  if (!fixed && !macro && !options.landmark && !lightControl.test(positive)) add(subjectEdge(stage.subject));
  if (moduleFocus && !macro) add(moduleFocus);
  return {
    label: macro
      ? '局部特写'
      : fixed || lock.size
        ? '指定取景'
        : {
            signature: expectedAxis === 'vertical' ? '纵向全貌' : '完整近景',
            context: plane ? '全貌与留白' : '环境远景',
            study: '全貌与细节',
            graphic: expectedAxis === 'horizontal' ? '水平平铺' : exactAngle ? '轮廓与投影' : '俯视光影',
            balance: '光影与留白',
          }[kind],
    frame: parts.join('，'),
    focus,
    expectedAxis,
    macro,
    userFrame: chosen || exactAngle,
    keepLight: lightControl.test(positive) || (detail && detailFrameText(text) !== text),
    fixed,
    lockedGroup: lock.frame,
    graphic:
      overhead || expectedAxis === 'vertical' || (kind === 'graphic' && !macro && !exactAngle && !fixed),
  };
}
