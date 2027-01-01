import {
  garmentPrintSource,
  hiddenCuff,
  garmentStructureConfirmed,
  wornPhoto,
  type GarmentPresentation,
  type GarmentShot,
} from './commerce-apparel';
import type { RetouchEdition } from './commerce-retouch';
import { accessories, design } from './garment-retouch';
import { affirmative } from './garment-kind';
import { onlyWhole, specialFastening } from './garment-worn';

type Photo = GarmentPresentation['inputs'][number];
type WornPose = 'front' | 'rear' | 'settle' | undefined;
type Support = Exclude<GarmentPresentation['heroStyle'], 'auto'>;
type Subject = {
  hem?: 'natural' | 'designed' | 'conditional';
  trousers?: boolean;
  coat?: boolean;
  belt?: boolean;
  motion?: boolean;
  strapless?: boolean;
};

const frontInstructions = [
  /腰带|束带|系带|束腰|绑带|打结|系结|披肩|斗篷|围巾|套装|叠穿|不(?:要|展示|保留|显示)内搭|\b(?:belts?|belted|tie[- ]waist|scarf|shawl|cape|sash|suit set|layered)\b/iu,
  /敞开|敞着|开襟|展开衣|合拢|合上|闭合|前襟|门襟|拉链|扣[上下合好住紧着子眼]|解开|半开|全开|开着穿|\b(?:open(?:ed)?|closed|fasten(?:ed)?|(?:un)?button(?:ed|s)?|(?:un)?zip(?:ped|per)?|placket)\b/iu,
  /袖口|[卷挽翻左右]袖|袖子|袖管|卷起|卷边|放袖|翻折|斜侧|侧拍|微距|挂架|\b(?:sleeves?|cuffs?|rolled|folded|pose|macro|hanging)\b/iu,
];

// A conditional silhouette is a direction for the photographer, never
// confirmation that a hidden part was observed. Additional views can show
// a different sleeve position, so leave the multi-view reconciliation alone.
export function wornPose(
  p: GarmentPresentation,
  index: number,
  kind: GarmentPresentation['garment'],
  subject: Subject | undefined,
  facts: string,
  shot: GarmentShot,
  sleeve?: ReturnType<typeof sleeveDirection>,
): WornPose {
  const input = p.inputs[index]!;
  if (p.version < 21 || !input.onBody || subject?.motion) return;
  if (p.version >= 24 && hiddenCuff(input.wornDetails)) return 'rear';
  if (subject?.hem === 'natural' && (kind === 'dress' || kind === 'bottom')) return 'settle';
  // Knowing the face is not the same as knowing whether the garment was
  // fastened. A manual request (including a prohibition) owns that decision.
  if (
    p.version >= 23 &&
    (shot === 'hero' || shot === 'outfit') &&
    input.view === 'front' &&
    onlyWhole(p) === input &&
    kind === 'top' &&
    subject?.coat &&
    !subject.belt &&
    !sleeve &&
    (p.heroStyle === 'auto' || p.heroStyle === 'volume') &&
    !(p.version >= 31 && (specialFastening(facts) || directedMovement(facts))) &&
    !frontInstructions.some((request) => request.test(facts.normalize('NFKC')))
  )
    return 'front';
  if (
    input.view !== 'back' ||
    onlyWhole(p) !== input ||
    !(kind === 'top' || subject?.coat) ||
    garmentStructureConfirmed(input) ||
    (p.version >= 22 ? !!sleeve : shortSleeve.test(facts)) ||
    /直袖|双臂|双手|手腕|手肘|前臂|摆臂|插[袋兜]|抱臂|叉腰|袖口|袖长|伸直|举起|挥手|抬手|背手|插腰|姿态|姿势|动作|叠穿|配饰|披肩|围巾|\b(?:arms?|hands?|elbows?|wrists?|cuffs?|pose|pockets?|layered|scarf)\b/iu.test(
      facts,
    )
  )
    return;
  return 'rear';
}

export const shortSleeve =
  /短袖|半袖|[三四五六七八九3-9]分袖|中袖|无袖|吊带|背心|马甲|抹胸|背带|披风|斗篷|袖子很短|[tＴ][ -]?恤|\b(?:short[- ]sleeve[d]?|sleeveless|tank top|vest|strapless|tee|t[- ]?shirts?|cape|poncho)\b/iu;

// An arm label can also locate a print. Require a gesture before or
// after it, including a negated gesture. A general pose is separate.
const armAction =
  /(?:[左右单](?:边|侧)?臂|(?:左|右|单)?胳膊)(?:[要不请勿需能可再用别许准仍略微轻稍慢地向往朝上下前后外内方侧]|自然|保持|继续|水平){0,10}[抬举放垂伸弯屈曲摆展压收扶撑夹拢]|[抬举放垂伸弯屈摆展压收扶撑夹拢](?:高|起|低|下|开|直|曲|好|回|平|拢|着|一点|一下)?(?:模特的?|她的?|他的?)?(?:[左右单](?:边|侧)?臂|[左右单]?胳膊)|\bforearms?\b/iu;
export function directedMovement(text: string) {
  return /动态|动感|走动|行走|奔跑|跑动|坐着|坐下|坐姿|转身|侧身|抓拍|跳跃|挥动|\b(?:walking|running|sitting|seated|jumping|in motion|turning)\b/iu.test(
    affirmative(text).replace(
      /(?:适合|适用于|便于|方便)(?:日常|户外|长时间)?(?:走动|行走|奔跑|跑动|跳跃)/gu,
      '',
    ),
  );
}

// A shirt under a jacket is not evidence that the jacket has short sleeves.
// A negative arm instruction still controls the pose, unlike a negated cut.
export function sleeveDirection(name: string, facts: string, requests: string, worn = false) {
  const stated = (text: string) =>
    affirmative(
      text
        .normalize('NFKC')
        .replace(
          /(?:并非|并不是|不是|非(?=短袖|无袖|吊带|背心))(?=.{0,6}(?:袖|T恤|背心|吊带|抹胸))/giu,
          '不要',
        ),
    );
  if (shortSleeve.test(stated(name))) return 'short';
  const cut = stated(facts + '。' + requests)
    .split('。')
    .filter((part) => !/内搭|打底|搭配|叠穿|里面穿|\b(?:underneath|layered|under the)\b/iu.test(part))
    .join('。');
  if (
    /短袖|半袖|[三四五六七八九3-9]分袖|中袖|无袖|袖子很短|\b(?:short[- ]sleeves?|short[- ]sleeved|sleeveless)\b/iu.test(
      cut,
    )
  )
    return 'short';
  if (
    (worn && [name, facts, requests].some((v) => armAction.test(v.normalize('NFKC')))) ||
    /直袖|垂袖|伸直|举起|挥手|抬手|背手|插腰|袖(?:子|管)?.{0,5}(?:自然垂|垂下|垂放|下垂)|手臂|双臂|前臂|上臂|双手|左手|右手|手腕|手肘|肘部|手插|[弯屈抬抱伸摆]肘|[伸抬举垂抱展摆曲屈]臂|插[袋兜]|叉腰|背手|姿势|姿态|动作|\b(?:arms?|hands?|elbows?|wrists?|pose|pockets?)\b/iu.test(
      facts + '。' + requests,
    )
  )
    return 'pose';
}

// State the silhouette before descriptions of embellishment. Omitted
// sleeve ends are not a measurement of sleeve length.
export function visibleOutline(pose: WornPose, model: boolean, directedArms: boolean, version: number) {
  if (pose === 'front')
    return (
      '先沿画面左右两条前襟，从领口逐段追到下摆。若中间连续露出内搭，前片从上到下分开，保留每段间距与两端落点。实际相叠处保持闭合，部分扣合只在原扣位相接。' +
      (model ? '内搭只在原有间隙中可见。' : '移走内搭，原有开口仍留空，露出衣内真实暗面。') +
      '按画面左右分别核实明扣与扣眼，数清可见的扣位，袋盖另算，隐藏的一侧不补扣。' +
      '逐侧从肘部追到可见袖缘。看到翻出的反面才保留该侧卷边，按原高度、层数、宽窄和里外色差整理。单纯堆褶仍是褶，垂放的袖子保持原长。未露出的收边维持遮挡，不把两袖整理成对称。'
    );
  if (pose === 'rear')
    return (
      '背面正对镜头，先锁定双肩和后腰中线。逐侧看上臂。原照中收向身前、袖口不可见的那一侧，轮廓止于圆润的弯肘，肘下露出背景，前臂在衣身前面。两侧都收起时，前臂在身前横叠，背后只见两侧肘弯。' +
      '保持实拍上臂到后摆的高度差，原本可见的直袖、短袖及袖缘则逐侧照实保留。' +
      (model ? '原先收在身前的手腕与指尖留在远侧。' : '只托住背片和可见上臂，隐藏承托物。') +
      '肩袖条带逐段对照色序和宽度，不照搬领口或下摆的罗纹。'
    );
  if (version >= 23 && pose === 'settle')
    return (
      '无风静止展示。腰褶逐道顺重力垂下，外层沿同侧内层自然贴落。沿每片侧缝向下，直到布边在自身重量下形成连续的落边，末端平顺衔接到下缘。' +
      (model && !directedArms ? '双手放松离开裙边。' : '') +
      '保留原裙量、腰线、交叠、各层长度差和真实开口。开衩、拖尾与不等长只按实物收边和缝线确认。'
    );
  if (pose === 'settle')
    return (
      '无风静止展示，解除提拉。腰褶逐道顺重力落下，外层沿同侧内层贴落，原先向外飞起的薄片回到裙身旁，侧边与下缘柔和相接。' +
      (model && !directedArms ? '双手放松离开裙边。' : '') +
      '保留腰线、缝边、交叠、真实开口和各层长度差。仅在有实物缝线或收边支持时保留拖尾和不等长，透光或提起的空隙不作开衩。'
    );
}

export function poseDirections(pose: WornPose, model: boolean) {
  if (pose === 'rear')
    return (
      '后片朝镜头，保持实拍肩线和衣摆位置。逐侧沿肩缝向下追踪。直袖、短袖和露出的袖缘按实拍保留，不让两侧互相复制。' +
      '仅当该侧原本向身前屈曲且袖口不可见时，让上臂落至弯肘，前臂向前收在胸腹一面，背面视线止于圆润的肘弯，肘下留空。若两侧都如此，前臂在身前横叠，双肘与原衣摆之间的高度差照实保留。' +
      (model ? '这时手腕及指尖在身前自然隐去。' : '用隐形内撑保持弧度，不留手或支架。') +
      '若有条带，按领口、肩袖、下摆分别核对色序、数量和间距，不把领口或下摆的条纹延伸到别处。'
    );
  if (pose === 'settle')
    return (
      '按无风静止状态展示。' +
      (model ? '手臂放松，手指离开裙边。' : '') +
      '解除提拉和风力，沿实际腰褶让外层自然向下贴顺同侧裙片，末端以自身重量垂落，侧缘不留向上翘起的悬空尖角。' +
      '保留缝线证实的交叠、开口、裙量、拖尾与不等长设计。透光和手提时的空隙不作为开衩依据。'
    );
}

// Choose one physical setup before the compiler elaborates the silhouette.
// The camera sees a projection of the garment, not two interchangeable halves.
export function wornSetup(
  p: GarmentPresentation,
  index: number,
  id: GarmentShot,
  kind: GarmentPresentation['garment'],
  subject: Subject | undefined,
  edition: RetouchEdition | undefined,
  specified: Support | undefined,
  blocked: Support[],
  name: string,
) {
  if (p.version < 18 || (id !== 'hero' && id !== 'angles') || subject?.motion) return;
  const source = p.inputs[index]!;
  const printed = garmentPrintSource(p, index) >= 0;
  const ambiguous = wornPhoto(source) || source.view === 'auto';
  const wrap = (kind === 'dress' || kind === 'auto') && /纱丽|纱莉|\b(?:sari|saree)\b/iu.test(name);
  const trousers = subject?.trousers && (!edition || edition >= 9);
  const top = edition === 10 && !subject?.belt && (kind === 'top' || subject?.coat);
  // Do not overwrite a real second camera just because a clean product
  // photo has no face label. An explicit worn side takes precedence.
  if (
    !printed &&
    !source.onBody &&
    !(ambiguous && (trousers || (wrap && wornPhoto(source)) || (top && id === 'hero')))
  )
    return;
  const requested = specified ?? (id === 'hero' && p.heroStyle !== 'auto' ? p.heroStyle : undefined);
  const support = requested ?? (['volume', 'hanger', 'flat'] as const).find((s) => !blocked.includes(s));
  if (!support || blocked.includes(support)) return;
  return {
    source,
    support,
    printed,
    wrap,
    kind,
    trousers: !!subject?.trousers,
    coat: !!subject?.coat,
    belt: !!subject?.belt,
    strapless: subject?.strapless,
  };
}

type Setup = NonNullable<ReturnType<typeof wornSetup>>;
export function sourceCamera(
  { source, support, kind, trousers, strapless }: Setup,
  angle: boolean,
  pose?: WornPose,
  version = 0,
) {
  const bottom = kind === 'bottom';
  const side = source.view === 'side';
  const unlabeled = source.view === 'worn' || source.view === 'auto';
  const hanging = bottom
    ? '腰头用无标识裤裙夹衣架承托。'
    : strapless
      ? '用带软夹的无标识衣架夹稳原有上缘，不加肩带。'
      : kind === 'set'
        ? '按各件实际受力位置分别挂好，清楚呈现每件边界。'
        : '用无标识衣架挂稳。';
  const photo =
    support === 'flat'
      ? (trousers ? '腰头朝上，裤脚向下。' : bottom ? '腰头朝上，下摆朝下。' : '') +
        '只把可见衣片朝上平铺，垂直俯拍。' +
        (side ? '沿实拍侧向侧叠，远侧留在下面。' : unlabeled ? '斜侧照片沿原方向侧叠，不把远面摊开。' : '')
      : support === 'hanger'
        ? hanging + '挂钩与横杆真实连接，衣架和衣物一起按原图所见方向悬垂。'
        : version >= 22 && pose === 'rear'
          ? version >= 29
            ? '按原肩宽支撑背片，两侧各保留实拍露出的轮廓。只拍服装，保留衣内自然暗部。'
            : '沿实际肩宽支撑背片，在原有遮挡处收住两侧外轮廓。只拍服装，保留衣内自然暗部。'
          : version >= 23 && pose === 'settle'
            ? '用隐形内撑保持上部原有松量、机位与裁片的前后顺序。裙片按真实重量垂下。取走人物与支架。'
            : pose === 'settle'
              ? '用隐形内撑保持上部原有松量、机位与裁片的前后顺序。裙片按真实重量下垂，不保留提起时的外扩宽度。取走人物与支架。'
              : '用隐形人台从衣物内侧轻撑，保持实拍的机位高度、近侧与远侧的宽度比和遮挡顺序。取走人物与支架，留下真实衣内暗部。';
  return {
    support,
    title:
      (support === 'flat' ? '平铺' : support === 'hanger' ? '挂拍' : '立体棚拍') +
      (angle ? ' · 侧光看裁片' : ' · 按实拍可见面整理'),
    photo:
      photo +
      (angle
        ? '以侧后掠光照出已见接缝、折边的厚度与面料起伏，在可见面内展现松量。'
        : '光线柔和均匀。校正画面滚转，按原物松量整理外轮廓，消除临时拉扯。'),
  };
}

function motif(source: Photo, inputs: Photo[], sleeves: boolean) {
  const details = inputs.flatMap((p, i) => (p.extract?.id === source.id ? ['第' + (i + 1) + '张'] : []));
  return [
    '有印花、绣字或织带时，把图案当作原衣片上的固定纹理。以接缝、领边或下摆为基准，整体搬移每块衣片上的纹理。逐块保留外轮廓、内部负形、分色边缘、字形、行距和条纹色序。对照每行首尾与相邻留空，不改字、不镜像。',
    sleeves && '若有单侧袖花，图案只随原袖，另一只袖看不到的面仍向内。',
    details.length &&
      details.join('、') + '只核对本件对应位置的实拍细节，尺度与方向依全图，不把特写当成新花样。',
    '遮住的笔画和看不清的文字仍不可见，不按意思续写或补成对称图案。',
  ]
    .filter(Boolean)
    .join('');
}

function trouserPanels(source: Photo, preserveLegs?: boolean, unrolled?: boolean) {
  const front = source.view === 'front' || source.sideFacing === 'front';
  const rear = source.view === 'back' || source.sideFacing === 'back';
  const side = source.view === 'side';
  const evidence = front
    ? '按前片保留门襟、袋口与腰头的实际可见部分，后片仍在背后。'
    : (rear
        ? side
          ? '保持侧后方拍到的近侧后片宽度与遮挡，不摊成全背。'
          : '保持背向与原有后腰宽度。'
        : '后袋与育克面向镜头时保留背面朝向，侧缝前后宽度不对称时维持原斜度，不能展开全背或露出前门襟。只见前袋时按前片，仅见侧缝时维持侧向。') +
      '若露出后腰标、育克或贴袋，保留原有贴标的色块、大小和位置，后袋在原侧缝之后。';
  return (
    '以腰头、袋口和侧缝的相对位置确定这一面。沿近侧外缝从腰到脚排好原有衣片。' +
    evidence +
    '腰扣、铆钉和小袋只留实际露出的部分，不补被遮住的五金。理顺屈膝挤出的短褶，洗色、破洞和宽窄变化逐腿保留。' +
    (preserveLegs
      ? '裤管按原图重叠，不增加可见裤脚。'
      : '不挪动腰胯，能确认为两只的裤脚各自露出收边，远腿略后，不交叉。') +
    (unrolled ? '裤口沿原长收边，不卷起。' : '翻折的裤口保留整层折边与色差，没翻折的仍按原长。')
  );
}

export function dressNeck(name: string, knownBack: boolean) {
  if (/无肩带|抹胸|无吊带|\b(?:strapless|bandeau)\b/iu.test(name)) return '沿实拍上缘保留无肩带剪裁。';
  return [
    '按静止时的自然垂坠，只沿可见的领缘整理。遮住的领口仍由原有折层自然挡住，未露出的弧度或尖角不补画。',
    !knownBack && '若有垂领，保留弧形垂褶和内层折边，不把暗部当作后领。',
    /吊带|肩带|\b(?:straps?|slip dress|camisole)\b/iu.test(name) &&
      '逐条保留原肩带的宽度和实际接点，不添加未见的调节扣、环或其他五金。',
  ]
    .filter(Boolean)
    .join('');
}

function upperPanels(
  { source, coat, belt, kind, strapless, printed, wrap }: Setup,
  facts: string,
  version: number,
  pose?: WornPose,
) {
  const verified = version >= 19;
  if (pose === 'front')
    return '只取外套。保留真实贴边、露出的内衬和各处拼缝。' + accessories(facts, printed, verified);
  if (wrap)
    return '依照实拍的绕披方向，从腰间叠褶追到搭在肩上的布边。逐层保留包边的粗细、色序、走向与相互遮挡。垂下的披布保持开幅，独立的内搭不并入商品，不将折层或包边画成袖筒或袖箍。';
  const rear = source.view === 'back' || source.sideFacing === 'back';
  const side = source.view === 'side';
  const knownSkirt = strapless !== undefined;
  return [
    rear
      ? pose === 'rear'
        ? '以后领、肩缝和后摆定位后片，肩袖装饰和背部图案留在实拍的衣片上。'
        : '按后领、肩缝和后摆的关系定位后片，背部图案和袖口装饰留在原来的面。'
      : side
        ? '按近侧袖窿和侧缝定位已见衣片，远侧继续被遮挡。'
        : version >= 31 && source.view === 'front' && coat
          ? '按实拍正面的领边、肩缝和衣摆辨认近远关系，保持遮挡。'
          : '先按领边、肩缝和衣摆的近远关系辨认实拍面向。背向仍拍背面，斜侧只展示原来露出的衣片。',
    !rear &&
      !side &&
      '沿衣物边界分开目标与内搭。衣内真实贴边和衬里保留，只露原有宽度，分清明暗两面与异色里料。',
    coat
      ? [
          !rear &&
            !side &&
            !(version >= 24 && source.wornDetails?.placket) &&
            !(version >= 31 && source.view === 'front' && specialFastening(facts)) &&
            '仅当看得见前片时，逐边追踪领尖到下摆。原本敞开的保持敞开，闭合段保持闭合。沿主襟逐排数明扣与扣眼，双排分开，以横拼缝为界保持每组间隔和上下次序。',
          version >= 29 && rear && pose === 'rear'
            ? '只保留可见的五金和单侧细节。'
            : '袋盖扣、领扣与袖袢另算，单侧细节不补成一对，远侧看不清的五金保持隐藏。',
          belt && '按原有穿绕方式保留腰带结和带尾的长短与方向。',
        ]
          .filter(Boolean)
          .join('')
      : knownSkirt
        ? version >= 23 && pose === 'settle'
          ? '按腰线和缝口恢复各片垂长，面料松量收在自然落下的褶裥里。'
          : version >= 22 && pose === 'settle'
            ? '按腰线和缝口恢复各片垂长。面料松量收在自然落下的褶裥里，不保留受力外扩的宽度。'
            : '静止陈列，保留原裙量、腰线高度与前后长度。只沿真实收边分开开衩，迈步拉开的褶裥归位。'
        : kind === 'top'
          ? pose === 'rear'
            ? '留住上背的松量与原有收边，衣摆按实拍保留长短和不对称处。'
            : '沿收边追踪领口、袖口、原有口袋、开口与衣摆长短。原本和背景连通的切口留空，不加横向腰片，不补成对称下摆。完整衣片保持完整。'
          : '保持实拍的长短、各片连接、腰线位置与自然垂坠。',
    accessories(facts, printed || (!coat && design.test(facts)), verified),
  ]
    .filter(Boolean)
    .join('');
}

export function restorePanels(
  setup: Setup,
  p: GarmentPresentation,
  facts: string,
  unrolled?: boolean,
  preserveLegs?: boolean,
  pose?: WornPose,
) {
  const { source, trousers, kind, printed } = setup;
  const lower = kind === 'bottom';
  const pieces =
    kind === 'set'
      ? '按实拍逐件核对件数、相接与搭叠位置。保留每件独立的收边与松量，不拼成一件，也不加入原图的独立配饰。'
      : trousers
        ? trouserPanels(source, preserveLegs, unrolled)
        : lower
          ? pose === 'settle'
            ? '沿腰头、侧缝辨认前后片，保持腰胯宽度、褶向及裙长。'
            : '从腰头沿侧缝核对前后片。保持腰胯宽度、褶向和原有下摆展开量。若有裙摆，开衩或拼接仅沿实拍中能追到的缝边分开。'
          : upperPanels(setup, facts, p.version, pose);
  return [
    (source.view === 'auto' || source.view === 'worn') &&
      '穿着时若有近远层次，重叠的那一侧仍在后，保留原有侧向遮挡，不旋成正面。',
    pieces,
    (!lower || printed || design.test(facts)) &&
      motif(source, p.inputs, !lower && !setup.strapless && !setup.wrap),
  ]
    .filter(Boolean)
    .join('\n');
}
