import {
  garmentExtractKey,
  type GarmentPresentation,
  type GarmentShot,
  type GarmentView,
} from './commerce-apparel';

type Kind = GarmentPresentation['garment'];
type Support = Exclude<GarmentPresentation['heroStyle'], 'auto'> | 'model';
type Construction = {
  check: string;
  photo: string;
  flatCover?: boolean;
  hangingDress?: boolean;
  hem?: 'natural' | 'designed' | 'conditional';
  motion?: boolean;
  held?: boolean;
  caution?: string;
  rearPants?: boolean;
  trousers?: boolean;
  unrolled?: boolean;
  strapless?: boolean;
  openNeck?: boolean;
  coat?: boolean;
  belt?: boolean;
};

// Only the target noun selects a construction. A styling brief may mention
// many unrelated articles. A named feature is a cue to check, not proof.
export function garmentConstruction(
  kind: Kind,
  name: string,
  view: GarmentView,
  request: string,
  intent?: {
    positive: string;
    onBody?: boolean;
    release?: boolean;
    version?: GarmentPresentation['version'];
  },
): Construction | undefined {
  if (kind === 'set') return;
  const knit =
    /针织|毛衣|镂空|钩花|钩织|蕾丝|羊绒|罗纹|编织|\b(?:knit(?:ted|wear)?|crochet|lace|sweater)\b/iu.test(
      name,
    );
  const placket = /开衫|衬[衣衫]|扣衫|门襟|cardigan|\b(?:blouse|shirt)\b/iu.test(name);
  const coat =
    /风衣|外套|夹克|茄克|大衣|棉服|羽绒|西装|皮衣|冲锋衣|\b(?:coat|jacket|parka|blazer|trench)\b/iu.test(
      name,
    );
  const belt = /腰带|系带|束带|绑带|系结|束腰|belted|tie[- ]waist/iu.test(name);
  const skirt = intent
    ? !/\bdress[- ](?:shirts?|pants?|trousers|shorts)\b/iu.test(name) &&
      /裙|旗袍|\b(?:skirt|(?:sun|maxi|mini|midi)?dress|gown)\b/iu.test(name)
    : /裙|skirt|dress\b|gown/iu.test(name);
  const uncertain = view === 'worn' || view === 'auto';
  if (kind === 'bottom' && !skirt && /裤|牛仔|jeans|trousers|pants|shorts|denim/iu.test(name)) {
    const unrolled =
      /(?:无|没有|不要|不做|取消|不带|放下|放开|禁止)(?:再|将|把)?(?:裤脚|裤口)?(?:卷边|翻边|卷裤脚|卷起|翻折)|\b(?:unrolled|uncuffed|no cuffs?)\b/iu.test(
        request,
      );
    return {
      rearPants: !!intent && view === 'back',
      trousers: true,
      unrolled,
      check: '比较两只裤脚的翻折宽度、洗水及口袋位置，区分外翻层和一道缝线。',
      photo:
        (unrolled
          ? '保持原始长度与未翻起的裤脚收边，不增折层。'
          : '先逐只核对裤口。实拍有翻折时，裤长量到折线，照实保留翻起的整条布层、内外色差、上沿和下折线的间隔，不能熨成一道车线或放长裤管。没有翻折则沿用原边。') +
        (view === 'back' ? '按后腰、育克线与后袋的相对位置还原，口袋不随着人体弯曲，洗水不左右复制。' : ''),
    };
  }
  if ((kind === 'dress' || kind === 'bottom') && skirt && !coat) {
    const observed = uncertain || !!intent?.onBody;
    const strapless = !!intent && /抹胸|无肩带|无吊带|strapless|bandeau/iu.test(name);
    const motion =
      !!intent &&
      (((intent.version ?? 0) >= 25 &&
        /\b(?:keep|show|retain|capture|preserve) (?:an? |the |her |its |this )?wind[- ]?blown\b/iu.test(
          intent.positive,
        )) ||
        /(?:保留|保持|表现|拍出|需要|希望|让|要有|呈现|展示|带有).{0,10}(?:风吹|飘动|飞扬|扬起|飘起|飘逸感|动态|动感)|(?:裙摆|裙角)(?:随风|飘动|飞扬|扬起)|\b(?:windswept|blowing in the wind|keep (?:the )?motion)\b/iu.test(
          intent.positive,
        ));
    // A description of the input or a request to let go is not a new
    // posing instruction. Retain explicit requests to repeat that pose.
    const lifting = intent?.release
      ? intent.positive
          .split('。')
          .filter(
            (part) =>
              !/(?:放下|松开|放开|松手|放低|解除).{0,12}(?:裙|摆|衣角|提拉)|(?:裙角|裙边|裙摆).{0,8}(?:放下|松开|放开)|\b(?:release|let go of|lower) (?:the |her )?(?:hem|skirt|dress)\b/iu.test(
                part,
              ) &&
              !/^(?:在)?(?:原图|原片|实拍|照片|参考图)(?!.*(?:保留|保持|继续|还原|照旧))/u.test(part.trim()),
          )
          .join('。')
      : intent?.positive;
    // Keep deliberate skirt lifting distinct from a temporary pull in a worn photo.
    const held =
      intent?.onBody &&
      /(?:保留|保持|展示|呈现|需要|模特|双手|一手|手指).{0,10}(?:手提|提裙|拎裙|提起|拎起|提着|拉起|捏住)|(?:提起|提着|拎起|拎着|拉起|捏住|手提|掀起|扬起).{0,5}(?:裙角|裙边|裙摆)|\b(?:hold(?:ing)?|lift(?:ing)?|gather(?:ing)?) (?:up )?(?:the |her )?(?:hem|skirt|dress)\b/iu.test(
        lifting ?? '',
      );
    const designed =
      !!intent &&
      /开[叉衩]|拖尾|高低[摆边]|前短后长|不等长|非对称|不对称|燕尾|包臀|鱼尾|裹身|公主蓬|蓬蓬|撑裙|撑开|展开裙摆|摆开|\b(?:slit|train|asymmetri\w*|high.low|mermaid|wrap dress)\b/iu.test(
        name + '。' + intent.positive,
      );
    return {
      flatCover: kind === 'dress' && !motion && (view === 'worn' || (!!intent && view === 'auto')),
      hangingDress: kind === 'dress' && !motion && !strapless,
      strapless,
      motion,
      held,
      hem: intent && !motion && observed ? (designed || held ? 'designed' : 'natural') : undefined,
      caution:
        intent && observed
          ? '手提、走动或风吹可能遮住真实裙边。核对开衩、拖尾时，请补一张静止全貌。'
          : undefined,
      check: '沿腰线检查裙片的交叠和收边，确认开衩、透光和拖尾有实拍依据。',
      photo:
        '保留可追踪到缝边的真实开衩、裹片及不等长设计。亮暗交界、风吹或手提露出的空隙无法证明剪裁，沿已有褶向让裙片自然相叠。若有肩带或落肩袖带，分别追踪连接点，不合并或补带。',
    };
  }
  if ((kind === 'top' || kind === 'dress') && coat) {
    return {
      coat: true,
      belt,
      check: '核对领口、拉链、暗门襟、袋口与袖袢。' + (belt ? '检查腰带的两端和穿绕顺序。' : ''),
      photo:
        '分开核对领部扣袢、衣身开合、袋口和袖口。按实拍保留拉链止点、露出的扣位和原有拼缝，暗门襟不增明扣，不把反光当成新接缝。' +
        (belt ? '按原穿绕方式追踪带尾至各自端点，保持结的位置、宽度和长短差，不加环扣。' : '') +
        (intent ? '斜看时新露出的袖口或门襟窄边只延续可见材质，未见的暗扣、明扣、袋口与标签不露出。' : ''),
    };
  }
  if (intent && !name && (kind === 'dress' || kind === 'auto' || kind === 'bottom')) {
    return {
      hem: uncertain ? 'conditional' : undefined,
      check: '先对照可见面和实际品类，再检查收边、开合与层次。',
      photo:
        '若为裙装，区分已缝制的裙片边缘和姿态造成的临时褶缝。若为裤装，保留裤脚原有的翻折状态。其他款式按实拍的下摆和开合处理。',
    };
  }
  if (kind !== 'top' || (!knit && !placket)) return;
  const openNeck =
    !!intent &&
    uncertain &&
    /开衫|cardigan/iu.test(name) &&
    !/假两件|连缀|拼接内搭|一体(?:式|成型)|两件套|mock.layer|built.in/iu.test(name) &&
    !/(?:保留|带上|包括|搭配|留下|连同).{0,8}(?:内搭|内衬|背心|打底)|\bkeep (?:the )?(?:camisole|inner layer|lining)\b/iu.test(
      intent.positive,
    );
  return {
    openNeck,
    caution: openNeck ? '对照领口区分内搭与连缀花边。遮住的扣件、袖口和印花建议补近照。' : undefined,
    flatCover: knit && view === 'worn',
    check:
      (placket ? '对照每组扣件的位置、组间空白和门襟方向。' : '') +
      (knit ? '核对透空、花边宽度和纹样重复位置。' : '核对口袋和袋盖的原始轮廓。'),
    photo:
      (placket
        ? '把可见扣位当作固定点，沿门襟逐段核对数量、组内小间距和组间留空，不重排成等距，不增加下摆末扣。'
        : '') +
      (knit
        ? '保留原针路与透空，分清缝在衣物上的花边和领口后方的独立内搭。沿实物保持花型疏密、层数、袖口与下摆的宽度。'
        : '沿可见缝线核对袋盖、口袋和衣摆，不补第二套对称结构。'),
  };
}

type Capture = {
  subject?: Construction;
  sideCover?: boolean;
  preserveLegs?: boolean;
  support?: Support;
  locked: boolean;
  version: GarmentPresentation['version'];
  instructions: string;
  id: GarmentShot;
  view: GarmentView;
  kind: Kind;
};
// An unverified outer seam can stay out of view without inventing a plain or matching sleeve.
function positionSleeves(text: string) {
  if (
    /无袖|背心|马甲|吊带|抹胸|双袖|左右袖|两(?:边|侧|只)?袖|(?:禁止|不要|不能|不可|不许|避免|保持|保留|不转|不动).{0,6}袖|袖.{0,5}(?:不动|不要|不得|保持|朝外)|\b(?:sleeveless|strapless|vest|tank top|both sleeves|keep the sleeves|(?:not|never|avoid).{0,16}sleeves?)\b/iu.test(
      text,
    )
  )
    return '';
  return '如果一侧外袖的装饰能看清、另一侧被遮挡或转向背后，把未核实的外袖面轻轻转向衣身后侧，只露可见的内袖面，完整保留袖长和真实袖口。两袖的外沿不要为构图对称而同时翻向镜头。两侧装饰都确有依据时照实保留。';
}
export function keepLegOverlap(text: string) {
  return /(?:保持|保留|维持|按原图|折叠|沿用|贴合).{0,7}(?:重合|重叠|交叠|并拢|合拢|遮挡|叠放)|(?:只|仅).{0,4}一(?:边|侧|条|只|个)?裤(?:脚|腿|管|口)|(?:不|禁止|避免|请勿).{0,6}(?:分开|展开|错开|分离|摊开|露出远)|\b(?:keep .{0,24}(?:overlap\w*|together|folded)|only one (?:leg|cuff)|(?:never|not|avoid) separat\w*)\b/iu.test(
    text,
  );
}
// A single visible leg or a footed garment is not evidence of two open hems.
// This also applies when a flat lay or a hanger has explicitly been selected.
export function preserveLegLayout(text: string) {
  return (
    keepLegOverlap(text) ||
    /(?:只|仅).{0,5}(?:左|右|近|远)(?:侧|边)?裤(?:脚|管|腿|口)|(?:保持|保留|维持|沿用).{0,8}交叉|(?:单腿|独腿|单裤腿|单裤管|连脚|包脚|踩脚|连袜).{0,8}裤|裤.{0,6}(?:连脚|包脚|连袜)|\b(?:single[- ]leg|one[- ]legged|footed|stirrup|only (?:the )?(?:left|right) (?:leg|cuff)|keep .{0,20}crossed)\b/iu.test(
      text,
    )
  );
}
function sideCuffs(text: string, support: Support, version: GarmentPresentation['version']) {
  const staggered =
    (version >= 15 &&
      /(?:单边|一边|左(?:边|侧)?|右(?:边|侧)?).{0,4}(?:卷起|卷边|翻起|翻边|折起)|\bone (?:leg|cuff) (?:rolled|turned) up\b/iu.test(
        text,
      )) ||
    /不(?:等长|齐|对称)|高低|前短后长|前长后短|一长一短|一高一低|长短腿|裤(?:脚|口).{0,8}(?:高于|低于|错落|错层|长短|高差|斜切)|单(?:腿|侧).{0,6}(?:卷|翻|折)|只(?:卷|翻|折).{0,4}一|\b(?:uneven|asymmetr\w*|high.low|staggered)\b/iu.test(
      text,
    );
  if (version >= 14) {
    const flat = support === 'flat';
    const length = staggered
      ? '按实拍各自的长短和翻折摆放，不拉齐。'
      : '同长款两只裤脚最低点落在同一高度。高低差或单边卷起依实物保留。';
    if (version >= 15 && flat)
      return (
        '裤装侧展平铺，先确定外轮廓。一条裤腰连着两条完整的空裤腿，呈窄人字展开。两道裤脚各自保留原宽，之间留出约半个裤口宽的空白。' +
        '两条裤腿之间是看得见的三角形台面，尖端朝上，底边在裤脚。近侧外缝朝上，远侧裤管沿台面向旁边摊开，不折叠。' +
        '腰头保留实拍的侧向，按侧缝两边袋形露出的面积保持前后片原有遮挡，不露出未证实的袋口或五金。' +
        length
      );
    return (
      (flat ? '裤装侧展平铺，腰头按原侧向叠放，近侧外缝朝上。' : '裤装侧挂，横杆水平。') +
      '按照侧缝两边袋形露出的面积保留实拍前后片方向，腰头与被遮住的袋口不转向镜头。' +
      (flat ? '远侧裤管沿台面向旁边摊开。' : '远侧裤管从分裆处向旁边错开，顺重力单独垂下。') +
      '下段呈窄倒V形，两个空裤口之间露出一条向上逐渐收窄的背景缝隙。两道裤脚原宽展开，两处独立接缝清楚可见。' +
      length
    );
  }
  return (
    '裤装侧挂，横杆与腰夹左右水平。以侧缝两边袋形露出的面积确定前后片朝向，保持原来的遮挡。' +
    '在同一竖直平面内整理空裤管，远侧裤管只横向移开约半个裤口，两道原有裤脚收边都清楚可见，两处独立接缝不互相覆盖。' +
    (staggered
      ? '按原有高低差和各自的翻折状态悬垂，不拉齐。'
      : '同长款两只裤脚最低点严格落在同一水平线上，离地留白相等。原有不等长或单边卷起时照实保留。')
  );
}
export function constructionNotes({
  subject,
  sideCover,
  preserveLegs,
  support,
  locked,
  id,
  view,
  kind,
  version,
  instructions,
}: Capture) {
  if (id === 'fabric') return;
  const staticShot = id !== 'outfit' && !locked && !subject?.motion;
  const precise = version >= 9;
  const hangingProfile =
    !preserveLegs && staticShot && subject?.trousers && view === 'side' && support === 'hanger';
  const anchorCuffs =
    version >= 13 &&
    (id === 'angles' || (id === 'hero' && sideCover)) &&
    staticShot &&
    subject?.trousers &&
    view === 'side' &&
    (support === 'hanger' || (version >= 14 && support === 'flat'));
  return [
    staticShot &&
      precise &&
      kind === 'top' &&
      (view === 'worn' || view === 'auto') &&
      '若有衣袖，独立核对两袖。仅一侧可见的条带、贴饰和开口只在有依据的一侧出现，不向另一袖镜像。' +
        (id === 'angles'
          ? '若有单侧装饰，优先让已证实的条带所在侧靠近镜头，未看清的一侧自然收在远处。'
          : version >= 10 && support === 'volume'
            ? positionSleeves(instructions)
            : ''),
    staticShot &&
      preserveLegs &&
      '按原片保留可见裤管的数量、位置与遮挡，只整理原有外侧缝和下缘，不增加或分开被遮住的结构。',
    anchorCuffs &&
      !preserveLegs &&
      (version >= 14 && keepLegOverlap(instructions)
        ? '裤管按实拍指定的遮挡关系叠放，原外侧缝和可见收边保持原长。'
        : sideCuffs(instructions, support, version)),
    !anchorCuffs &&
      precise &&
      hangingProfile &&
      '以近侧裤管的外缝定位，远侧裤脚平行错开，不能只露细线。同长款两道下沿在同一高度，各见一段完整收边，两处独立接缝都清楚可辨，裤脚离地。',
    !anchorCuffs &&
      version >= 11 &&
      hangingProfile &&
      (version >= 12
        ? '固定侧缝两边前后片的可见比例，先看腰部哪一面的袋形露得更多，另一面仍由近侧裤管遮挡，不显露未拍到的袋口和门襟。保持腰头朝向，让远腿从近腿后面向旁边露出约半条裤管，两只空裤脚分别露出独立的边角和收边，不相互包裹。'
        : '以原片的腰头和侧袋附近为准，固定侧缝两边前后片各自露出的宽度。保留原来能看到的局部袋形和遮挡，另一裤脚的错开只在膝下完成，腰头不随之转到另一面。'),
    staticShot &&
      version >= 11 &&
      subject?.belt &&
      '以系结、衣摆和袖口为定位点，核对每条带尾相对下摆的落点和超出量。偏转只缩短横向投影，不能一同加长垂下的带尾。',
    staticShot &&
      version >= 11 &&
      subject?.hem === 'natural' &&
      support === 'hanger' &&
      '顺着前片原有的交叠连续到下缘，按实拍对应层的透光和叠色布光。不能把扬起时单层的透光铺到叠合处，也不增加衬里。',
    staticShot && subject?.hem && restingHem(subject.hem, support),
    staticShot &&
      subject?.rearPants &&
      !preserveLegs &&
      support === 'flat' &&
      '整条裤子脱下平放。后腰到大腿铺成一张薄而宽的平整布片，可见的后袋与育克线共面。两条裤腿同样平顺，后膝处不留屈腿堆褶。只保留实拍的磨白和永久压纹。',
    staticShot &&
      !subject?.hem &&
      subject?.hangingDress &&
      '按无风、无人提拉的静止状态陈列，裙身从腰线顺中轴收落，两侧不飘起，最低边缘收在衣身下方。',
    staticShot &&
      support === 'flat' &&
      kind === 'bottom' &&
      '移除蹬地、屈膝和步态压出的褶串，衣内无填充，接缝与折叠层保留本来的厚度。',
    staticShot &&
      subject?.strapless &&
      support === 'hanger' &&
      '无肩带款用两只软夹从上缘稳定承托，不补吊带、不刺穿衣片。',
    staticShot &&
      subject?.openNeck &&
      '开衫单独陈列。沿两条前襟连续追踪到交接处，领口内的空隙只见本件内侧。不要把另一件衣服画成横跨开口的衬片，缝接在边缘的花边照实保留。对照可见裁片，不左右复制印花，遮挡处借自然垂褶收住。',
    subject?.photo,
    id !== 'outfit' &&
      kind !== 'set' &&
      (view === 'worn' || view === 'auto') &&
      '如有人穿着，沿肩缝、袖窿和实际收边分离目标单品。独立内搭、挂包、手臂和饰品不并入领口或衣片。成衣自带的贴边和连缀设计保留。遮挡处沿已知轮廓自然过渡，不补猜花样。',
  ]
    .filter(Boolean)
    .join('');
}

function restingHem(hem: NonNullable<Construction['hem']>, support?: Support) {
  if (hem === 'conditional')
    return '若为裙装且有手提或风吹痕迹，仅理顺临时褶缝，按可见的结构陈列，保留有依据的开衩与长短差。';
  const settle =
    hem === 'designed'
      ? '静止展示真实剪裁。让整件不受外力，按实拍保留真实开衩、裹片或长短差，原有裙量按结构展开，不人为收口或拉平。'
      : '按静止的实物整理。如有手提或风吹，把扬起的布片放回。沿原腰褶排出连续纵褶，裙量收在褶里。无褶款按原有裁片线理顺，不添加褶裥。两侧顺势向下，裙片自然重叠，即使有真实开口也只露相叠的窄缝。除有明确缝边的设计外，下缘接近同一高度形成松缓浅弧，无飞起的尾角。';
  const placement =
    support === 'hanger'
      ? '下摆离地，下方保留约一成画幅的干净留白。'
      : support === 'flat' && hem !== 'designed'
        ? '顺着中轴轻柔贴底，保持原宽，不向两侧拉开。'
        : '';
  return settle + placement;
}

export function extractNotes(
  p: GarmentPresentation,
  shot: GarmentShot,
  source: number,
  allowed?: (photo: GarmentPresentation['inputs'][number]) => boolean,
) {
  const focus = shot === 'fabric' ? p.fabricFocus : undefined;
  const photos = p.inputs;
  const lines = photos.flatMap(({ extract }, i) => {
    if (!extract) return [];
    const parent = photos.findIndex((v) => v.id === extract.id);
    if (parent < 0 || (allowed && !allowed(photos[parent]!))) return [];
    const { x, y, w, h } = extract.box;
    const pct = (a: number) => Math.round(1000 * a) / 10 + '%';
    const primary =
      shot === 'fabric' && (focus ? garmentExtractKey(focus) === garmentExtractKey(extract) : source === i);
    return [
      '第' +
        (i + 1) +
        '张是第' +
        (parent + 1) +
        '张的实拍裁片，左上角(' +
        pct(x) +
        ',' +
        pct(y) +
        ')，宽' +
        pct(w) +
        '、高' +
        pct(h) +
        '。' +
        (primary
          ? '以这张实拍裁片限定取景和纹理，参照全图辨别朝向，不扩大到选区外。'
          : shot === 'fabric'
            ? '仅供定位，不能覆盖已选取景。'
            : p.version >= 9
              ? '裁片只说明该处的材质、边界与构造，不复制穿着姿态、折痕或光斑。整件比例仍按全图，保持真实的褶裥与工艺。'
              : '只核对此处的结构与相对位置，完整廓形按全图。'),
    ];
  });
  if (focus)
    lines.push(
      '选区外的人体、头发、领口或其他结构不进画面。仅用已有布面填满四边，保留中央工艺原有的宽度、方向和终止点，不延长、增织或补花。',
    );
  return lines.join('');
}
