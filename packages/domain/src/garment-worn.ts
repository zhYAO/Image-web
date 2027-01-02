import {
  frontPanelNotes,
  hasFrontMarks,
  hiddenCuff,
  type GarmentPresentation,
  type WornDetails,
} from './commerce-apparel';
import { affirmative } from './garment-kind';

type Photo = GarmentPresentation['inputs'][number];

// An attached crop can refine a seam, never change which way the wearer stood.
export function onlyWhole(p: GarmentPresentation) {
  const views =
    p.version >= 24 ? p.inputs.filter((photo) => !photo.extract && photo.view !== 'detail') : p.inputs;
  return views.length === 1 ? views[0] : undefined;
}

type Wear = {
  version: GarmentPresentation['version'];
  kind: GarmentPresentation['garment'];
  support?: string;
  motion?: boolean;
  held?: boolean;
  trousers?: boolean;
  short?: boolean;
  sole?: boolean;
  pose?: string;
  explicitArms?: boolean;
  requests: string;
};

// A snap on a pocket or an inner layer is not the front fastening.
export function specialFastening(text: string) {
  return affirmative(text)
    .split('。')
    .some(
      (clause) =>
        (/前襟|门襟|主襟|\b(?:front|placket)\b/iu.test(clause) ||
          !/内搭|打底|叠穿|里面穿|口袋|袋盖|袖袢|袖扣|袖口|衣领|领口|腰带|\b(?:underlayer|underneath|pockets?|collar|belt|cuffs?)\b/iu.test(
            clause,
          )) &&
        /暗扣|暗纽|暗摁扣|暗门襟|隐[形藏]扣|按扣|摁扣|盘扣|搭扣|魔术贴|粘扣|四合扣|磁吸扣|牛角扣|\b(?:snaps?|toggles?|velcro|frog closures?|hook[- ]and[- ]loop|(?:hidden|concealed)\s+(?:buttons?|fastenings?|fasteners?))\b/iu.test(
          clause,
        ),
    );
}

// Only an explicit split across the two ends is evidence of partial closure.
// Test any other clauses separately so a later “全部扣好” still conflicts.
function splitFastening(text: string) {
  const local =
    /^(?:(?:前襟|门襟)\s*)?([上下])(?:面|部|端|半部(?:分)?)?(?:[一二两三四五六七八九\d]+颗(?:扣子|纽扣)?)?\s*(扣上|扣好|合上|敞开|不扣|不要扣)$/u;
  let upper = 0,
    lower = 0;
  const other = text.split('。').filter((part) => {
    const match = local.exec(part.trim());
    if (!match) return true;
    const state = /^(?:扣上|扣好|合上)$/u.test(match[2]!) ? 1 : 2;
    if (match[1] === '上') upper |= state;
    else lower |= state;
    return false;
  });
  if (!upper || !lower || upper === lower || upper === 3 || lower === 3) return;
  return other.join('。');
}

function fasteningConflicts(placket: WornDetails['placket'], text: string, version: number) {
  if (!placket) return false;
  if (version >= 25) {
    const remaining = splitFastening(text);
    if (remaining !== undefined) {
      if (placket !== 'partial') return true;
      text = remaining;
    }
  }
  const yes = affirmative(text);
  const partly =
    /半(?:开|扣|拉)|只(?:系|扣|拉)|部分(?:扣|合|开)|\b(?:partly|partially|half)[ -](?:open|buttoned|fastened|zipped)\b/iu;
  const open =
    /(?:敞开|全开|解开全部|拉链拉到底部|不扣(?:扣子)?(?:穿|[。，,]|$))|\b(?:fully open|open (?:the |a )?(?:coat|jacket|front)|unbutton(?:ed)?|unzip(?:ped)?)\b/iu;
  const shut =
    /(?:合上|合拢|闭合|扣(?:好|上|紧|合)|拉上拉链|拉链拉上)|\b(?:closed|close (?:the |a )?(?:coat|jacket|front)|fasten(?:ed)?|buttoned|zip(?:ped)? up)\b/iu;
  if (version >= 25) {
    // “全部扣子保留” describes the hardware, not a request to fasten it.
    const fullyShut =
      /(?:全(?:部|都)?|都|完全)(?:扣(?:好|紧|上|合|起来|(?=[。，,]|$))|拉上|合上|合拢|闭合)|\bfully (?:buttoned|closed|fastened|zipped)\b/iu;
    const fullyOpen =
      /全开|解开全部|(?:全部|完全)(?:敞开|解开|拉开)|\bfully (?:open|unbuttoned|unzipped)\b/iu;
    if ((placket !== 'closed' && fullyShut.test(yes)) || (placket !== 'open' && fullyOpen.test(yes)))
      return true;
  }
  if (partly.test(yes)) return placket !== 'partial';
  const forbidOpen =
    /(?:不要|禁止|不可|避免|不能|不许|不).{0,5}(?:敞开|全开|拉开|解开)|\b(?:do not|never|don't) (?:open|unfasten|unzip|unbutton)\b/iu;
  const forbidShut =
    /(?:不要|禁止|不可|避免|不能|不许|不).{0,5}(?:闭合|合拢|扣好|扣上|拉上)|\b(?:do not|never|don't) (?:close|fasten|button|zip)\b/iu;
  return (
    (placket !== 'open' && open.test(yes)) ||
    (placket !== 'closed' && shut.test(yes)) ||
    (placket === 'open' && forbidOpen.test(text)) ||
    (placket === 'closed' && forbidShut.test(text))
  );
}

// Match only explicit statements about the same feature. In particular,
// light direction and the buttons on a cuff or pocket do not count.
const rowNumbers = '零 一 二 三 四 五 六 七 八 九 十 十一 十二 十三 十四 十五 十六'.split(' ');
const rowCount =
  /([一二两三四五六七八九十]{1,3}|\d{1,3})\s*(?:颗|粒|枚)?\s*(?:门襟|前襟)(?:明扣|纽扣|扣子|扣)|(?:门襟|前襟|[左右]襟)(?:有|为|共|单排|上|改成|换成){0,3}\s*([一二两三四五六七八九十]{1,3}|\d{1,3})\s*(?:颗|粒|枚|纽扣|明扣)|\b(\d{1,3})[- ](?:front |placket )buttons?\b/giu;
const rowSide =
  /([左右])(?:侧)?(?:门襟|襟)(?:有|上|为|单排|一列|共|\d|[一二三四五六七八九十两]){0,6}(?:颗|粒|明扣|纽扣|扣子)|(?:明扣|纽扣|扣子)在(?:画面)?([左右])(?:侧)?(?:门襟|襟)|\bbuttons? on (?:the )?(left|right)\b/giu;
const sideName = (name: string) => (/^(左|left)$/iu.test(name) ? 'left' : 'right');

function frontMarkConflict(d: WornDetails, front: string, target: string) {
  const row = d.buttonRow;
  if (row) {
    const yes = affirmative(front);
    if (
      /双排(?:纽扣|扣|明扣)|\bdouble[- ]breasted\b/iu.test(yes) ||
      /(?:没有|无|去掉)(?:门襟)?(?:明扣|纽扣|扣子)|\b(?:no|without) (?:front )?buttons?\b/iu.test(front)
    )
      return '单排明扣与拍摄要求不同';
    for (const [, a, b, c] of yes.matchAll(rowSide)) {
      if (sideName(a || b || c!) !== row.side) return '门襟明扣所在侧与拍摄要求不同';
    }
    for (const [, a, b, c] of yes.matchAll(rowCount)) {
      const token = (a || b || c!).replace('两', '二');
      const count = /^\d+$/u.test(token) ? Number(token) : rowNumbers.indexOf(token);
      if (count !== row.count) return '门襟明扣数量与拍摄要求不同';
    }
  }
  if (!d.chestFlaps && !d.waistFlaps) return;
  if (
    /(?:无|没有|去掉|不要)(?:任何)?(?:口袋|袋盖)(?!扣)|\b(?:no|without) (?:flap )?pockets?\b/iu.test(
      target
        .split('。')
        .filter((c) => !/胸|腰/u.test(c))
        .join('。'),
    ) ||
    (d.chestFlaps &&
      /(?:没有|无|不要|去掉)胸袋(?!扣)|胸前(?:没有|无|不要|去掉)(?:口袋|袋盖)(?!扣)/u.test(target)) ||
    (d.waistFlaps &&
      /(?:没有|无|不要|去掉)腰袋(?!扣)|腰间(?:没有|无|不要|去掉)(?:口袋|袋盖)(?!扣)/u.test(target))
  )
    return '袋盖位置与拍摄要求不同';
  const visible = /([左右])(?:侧)?(胸前|胸|腰间|腰)(?:的)?袋盖|(胸前|腰间)袋盖(?:只)?在(?:画面)?([左右])侧/gu;
  for (const [, a, b, c, e] of affirmative(target).matchAll(visible)) {
    const flaps = (b || c!).startsWith('胸') ? d.chestFlaps : d.waistFlaps;
    if (flaps && flaps !== 'both' && flaps !== sideName(a || e!)) return '袋盖所在侧与拍摄要求不同';
  }
}

function conflict(d: WornDetails, w: Wear) {
  const text = w.requests.normalize('NFKC');
  const clauses = text.split(/[。；，、,;!！\n]/u);
  // Do not confuse a fastened pocket, an open collar, a sleeveless
  // underlayer or a light from camera right with the selected details.
  const target = clauses
    .filter((c) => !/内搭|打底|叠穿|里面穿|\b(?:underneath|underlayer|layered)\b/iu.test(c))
    .join('。');
  const front = target
    .split('。')
    .filter(
      (c) =>
        /前襟|门襟|主襟|\b(?:front|placket)\b/iu.test(c) ||
        !/口袋|袋盖|袖袢|袖扣|领口|腰带|\b(?:pockets?|collar|belt|cuffs?)\b/iu.test(c),
    )
    .join('。');
  const yes = affirmative(target);
  const cuffs = [d.leftCuff, d.rightCuff];
  if (w.kind === 'bottom' && (d.placket || cuffs.some(Boolean))) return '下装不使用上衣的门襟和袖口';
  if (hasFrontMarks(d)) {
    if (w.version < 30 || w.kind === 'bottom') return '请清除不适用于本图的前片标注';
    const problem = frontMarkConflict(d, front, target);
    if (problem) return problem;
  }
  if (fasteningConflicts(d.placket, front, w.version)) return '门襟开合与拍摄要求不同';
  if (hiddenCuff(d)) {
    if (w.support !== 'volume' && w.support !== 'model')
      return '平铺或挂拍会露出实拍中藏起的袖口，请换立体展示或补图';
    if (
      w.short ||
      /(?:手臂|双臂|袖子|袖口|两袖|双袖).{0,6}(?:伸直|下垂|垂放|展开|放下)|露出.{0,4}(?:手腕|袖口)|背手|举手|\b(?:arms? (?:down|straight)|show (?:both )?cuffs?)\b/iu.test(
        yes,
      )
    )
      return '袖长或手臂动作会露出不可见的部分';
  }
  if (cuffs.some(Boolean) && /无袖|背心|吊带|抹胸|sleeveless|\btank top\b/iu.test(yes))
    return '无袖款与袖缘标记不符';
  if (
    cuffs.some((c) => c === 'inner' || c === 'outer') &&
    /(?:放下|展开|拉直).{0,4}(?:袖口|两袖|袖子)|(?:袖口|两袖|袖子).{0,3}(?:放下|展开|拉直)|\bunroll (?:the )?sleeves?\b/iu.test(
      yes,
    )
  )
    return '袖口翻边与拍摄要求不符';
  if (
    cuffs.some((c) => c === 'inner' || c === 'outer') &&
    /(?:不|不要|禁止|避免|不能)(?:把|将)?(?:袖口|袖子)?(?:卷|挽|翻)(?:边|起|袖)|\b(?:no|avoid) (?:rolled|folded) cuffs?\b/iu.test(
      target,
    )
  )
    return '袖口翻边与拍摄要求不符';
  if (d.hemLifted && (w.kind === 'top' || w.trousers)) return '目标单品与裙摆标注不符';
  if (d.hemLifted && (w.motion || w.held)) return '放下裙摆与指定动作冲突';
  if (d.facing) {
    const opposite =
      d.facing === 'left'
        ? /(?:朝|面向|向)(?:画面)?右|\bfacing (?:the )?right\b/iu
        : /(?:朝|面向|向)(?:画面)?左|\bfacing (?:the )?left\b/iu;
    const subject = yes
      .split('。')
      .filter(
        (c) => !/光线|照明|打光|侧光|光源|背景|阴影|投影|光照|\b(?:lights?|lighting|shadows?)\b/iu.test(c),
      );
    if (subject.some((c) => opposite.test(c))) return '衣身方向与指定朝向不同';
  }
}

const edge = {
  outer: '袖翻边露出正面原有面料，纹样和色差照实保留',
  inner: '袖翻边露出反面，保持该处里色、宽度和厚度',
  straight: '袖平放至可见袖缘，保留原长和原有收边',
  tucked: '侧只见上臂和弯肘，前臂折向胸前，肘下是背景',
};
function cuffs(d: WornDetails) {
  if (d.leftCuff === 'tucked' && d.rightCuff === 'tucked')
    return '两边都只见上臂和弯肘。两前臂横收在胸腹一面，背片完全挡住手和腕。两肘下方直接露出背景，衣身单独向下延伸到腰边。';
  return (
    (d.leftCuff ? '画面左' + edge[d.leftCuff] + '。' : '') +
    (d.rightCuff ? '画面右' + edge[d.rightCuff] + '。' : '')
  );
}

const opening = {
  open: '两片前襟从领口到下摆完全分开。两条独立的边各按原弧线垂下，空隙从上贯通到下。',
  closed: '前襟按原扣位闭合，保持原有重叠宽度和盖合方向。',
  partial: '只有实拍相接的那一段扣合。其余部分保留原开口、宽窄和落点。',
};
export const frontButtons =
  '按画面左右分别核对门襟。明扣按实拍原侧、原数、原间距保留。单侧一列就只留这一列，对边照实留扣眼或空白，不镜像。确有双排才保留双排。袋扣、暗扣、拉链和反光都不算门襟明扣。';

export const frontCuffs =
  '按画面左右逐侧核对卷边。沿每只袖子找到各自的折线，先看接缝和布边，再看折线外实际露出的色纹。若露出反面，原袖面花纹止于折线。仍露正面就保留那里的实拍纹样。按本侧宽度、层数与露面还原，不照搬另一侧。阴影、拼接和内搭不当作翻边。未翻折的袖缘保持原样。';

// Wrist height and the visible side of a fold are independent of sleeve
// length. The product and wearer need different ways to preserve a bend.
export function wornFront(model: boolean, placket?: WornDetails['placket']) {
  return (
    (model ? '穿搭正面，以第1张穿搭实拍定位。' : '正面空衣。') +
    (placket
      ? opening[placket]
      : '先沿画面左右两条前襟从领口看到下摆。对照前中线，连续露出内搭处按原宽留空，部分扣合处只在原扣位相接。闭合段不打开。') +
    (placket === 'closed'
      ? ''
      : model
        ? '有内搭时留在原开口后方。'
        : '移走内搭后仍按原开口宽度露出衣内暗面。') +
    '逐侧找到手腕与袖缘的交界，固定该袖端相对腰线的高度、肘部弯向和卷边宽度。' +
    (model ? '弯臂的手腕仍在原位，不新增遮挡。' : '弯曲的空袖用隐形内撑定形，不垂直拉长。') +
    '两袖沿各自的折线分开看。先还原画面左端翻出的布面，再独立还原右端。露出反面的地方按本侧里色和底纹收边，正面的花纹停在折线。仍露正面的一侧保留原花纹。未翻折、原本伸直或看不到袖缘的部分照实保留。' +
    '沿每条襟边从上到下一一对准原扣位，原间距不变。单侧一列就只留这一列，另一边照实留扣眼。确有双排才保留双排。' +
    '在前片外侧分两处核对胸口和腰间。可见的袋盖、袋扣留在各自接缝，不并入门襟。遮住的位置不补对称。'
  );
}

// A visible fabric face and an arm position are independent observations.
// A confirmed cuff changes only its own line, never the other arm or pockets.
export function frontLandmarks(model: boolean, details?: WornDetails, version = 29) {
  const sleeve = (side: '左' | '右', mark: WornDetails['leftCuff']) => {
    const start = '画面' + side + '袖';
    if (mark === 'straight') return start + '未翻起，照原长保留可见收边。';
    if (mark === 'inner' && version >= 31) return '画面' + side + edge.inner + '，正面花纹止于折线。';
    if (mark === 'outer' || mark === 'inner') return '画面' + side + edge[mark] + '。';
    if (version >= 31) return start + '单独按实拍可见边缘的布色和纹理还原。';
    return start + '单独按实拍袖缘最外一小段的颜色和纹理还原。';
  };
  const marked = details?.leftCuff && details.rightCuff;
  if (version >= 32 && !model) {
    // Removing the wearer must not turn the observed outline into a stock pose.
    // A confirmed fold specifies the visible surface, never the height of an arm.
    const state = details?.placket;
    return (
      (state ? opening[state] : '从领口沿前中线向下，原扣位相接处照旧。连续露出内搭处保持贯通。') +
      (state === 'closed'
        ? ''
        : '把两襟之间露出的内搭轮廓当作开口。移走内搭，原位露出衣内暗面。胸、腰、下摆逐处保持开口占同处衣身宽度的比例。') +
      '用隐形内撑固定原姿。左右独立对齐肩、肘、袖端，保留弯向和腰侧空隙。按手腕与袖缘交界保持袖端相对下摆和腰线的高度，不拉直或拉齐。袖缘被挡时保持原遮挡。' +
      (details?.leftCuff || details?.rightCuff
        ? sleeve('左', details.leftCuff) + sleeve('右', details.rightCuff)
        : '') +
      (marked ? '' : '逐侧沿卷边各自的折线认清布面，露反面处正面花纹止于折线，未翻折处照旧。') +
      (details?.buttonRow ? '' : '逐边按原间距保留可见明扣与扣眼，单侧一列就只留这一列。') +
      '分左右胸口和腰间四个区域核对袋盖，袋扣不并入门襟，遮挡处不补对称。'
    );
  }
  if (version >= 31) {
    // Measure on the clothing, not on the frame. A new crop must not change
    // the opening or turn the two forearms into equal, vertical sleeves.
    const state = details?.placket;
    const placket = state
      ? opening[state]
      : '先沿画面左右两条前襟从领口向下。闭合或部分扣合处按原扣位重叠，只在连续露出内搭处保留开口。';
    return (
      (model
        ? '穿搭正面。新模特照第1张穿着，原来可见的手腕仍在原位。'
        : '正面空衣。人离开后用隐形内撑定住第1张的衣形。') +
      (state ? '沿领根至下摆等高对照。' : '以前中线为轴，沿领根至下摆等高对照。') +
      placket +
      (state === 'closed'
        ? ''
        : '若有开口，分别比对胸、腰、下摆处两襟间隔占同处衣身宽度的比例，照原宽分开。' +
          (model ? '内搭只露原来可见的部分。' : '移走内搭，原间隔内只露衣里暗面。')) +
      '分画面左右，逐侧对准可见的肩、肘、袖端，保持原弯向。按手腕与袖缘交界保留两袖端相对下摆和腰线的高度、高低次序及腰侧空隙。直袖仍伸直，袖缘被挡时按原轮廓遮住，不补手腕和收边。' +
      (marked ? '' : '卷边沿各自的折线辨认，露反面处正面印花止于折线，未翻折处照旧。') +
      sleeve('左', details?.leftCuff) +
      sleeve('右', details?.rightCuff) +
      (details?.buttonRow
        ? ''
        : '逐颗核对明扣和扣眼，沿襟边按原间距排列。单侧一列就只留这一列，对边有扣眼才留。实拍双排才留双排。') +
      '左右胸口和腰间分四个区域，单独核对袋盖，袋扣不并入门襟，遮挡处不补对称。'
    );
  }
  if (version >= 30) {
    // Preserve the silhouette left behind by the wearer before straightening
    // fabric. A fastening count does not tell us which buttons are done up.
    const gap = details?.placket
      ? opening[details.placket]
      : '先沿画面左右两条前襟从领口向下，沿前中线描出两条独立襟边。连续露出内搭处保留同宽开口，部分扣合处只按实拍扣位重叠。';
    const sleevePose = model
      ? '穿搭动作以第1张为准，手腕仍在原位。'
      : '人离开后，双袖仍由内撑固定在原来的屈伸位置。';
    const cuffs = marked ? '' : '沿卷边各自的折线辨认露出的布面，反面处停止正面印花，未翻折处照旧。';
    return (
      (model ? '穿搭正面。' : '正面空衣。') +
      gap +
      (!model && details?.placket !== 'closed' ? '空隙里只露真实衣内暗面，两片襟边留在原位。' : '') +
      sleevePose +
      '逐侧将手腕与袖缘交界单独对齐实拍，保留相对腰线的高度、肘弯和褶量。' +
      cuffs +
      sleeve('左', details?.leftCuff) +
      sleeve('右', details?.rightCuff) +
      (details?.buttonRow
        ? ''
        : '沿襟边按原数、原间距保留明扣。单侧一列就只留这一列，对襟保留扣眼。实拍双排才留双排。') +
      '把左右胸口和腰间分为四个区域，照实保留各处的袋盖、袋扣与接缝。靠近下摆的袋盖仍独立，遮挡处不补对称。'
    );
  }
  return (
    (model ? '穿搭正面，以第1张穿搭实拍确定结构和动作。' : '正面空衣，先固定原片的开口与衣片外缘。') +
    (details?.placket
      ? opening[details.placket]
      : '先沿画面左右两条前襟从领口看到下摆。在前中线连续露出内搭的区段，两片前襟按实拍宽度分开，保持各自弧度。部分扣合或闭合处保持原扣位和重叠。') +
    (details?.placket === 'closed'
      ? ''
      : model
        ? '内搭只从实拍中的空隙露出。'
        : '移走内搭，空隙露出衣内暗面，保持两条边的间距。') +
    '逐侧对准实拍手腕与袖缘的交界，固定肘部弯向、卷边宽度及袖端相对腰线的高度。' +
    (model ? '弯臂的手腕仍在原位，直臂仍按原姿态。' : '用内撑保留原有的屈肘和褶量，直袖按原长。') +
    (marked ? '' : '核对两袖各自的折线，折线外若露反面里色，外侧印花止于该处。未翻折的边留在原位。') +
    sleeve('左', details?.leftCuff) +
    sleeve('右', details?.rightCuff) +
    (details?.buttonRow
      ? ''
      : '按原间距逐个对准门襟扣。单侧一列就只留这一列，对边照实留扣眼或空白。确有双排才保留双排。') +
    '把两侧前片的胸口和腰间分成四个区域。从肩线查到胸线，再查到下摆。每片实拍袋盖都按原位置和宽度保留，腰间的也要单独核对。袋扣只留原位，不算门襟扣。没有实拍依据不加口袋，遮挡处不补对称。'
  );
}

function front(d: WornDetails | undefined, w: Wear, alternative: boolean) {
  if (!d?.placket && w.pose !== 'front') return;
  const intro = d?.placket
    ? opening[d.placket]
    : '先沿画面左右两条前襟看原有间隙。连续露出内搭处保留通到底的开口，部分扣合处只在原扣位接触。相叠处照实保留。';
  return (
    intro +
    (d?.placket === 'closed'
      ? ''
      : w.support === 'model'
        ? '内搭仍在原有空隙后。'
        : '取走内搭，开口处露出原有内衬和自然暗面。') +
    // A placket annotation alone can also belong to a dress or a shirt.
    (d?.buttonRow || alternative
      ? ''
      : w.version >= 26 && w.pose === 'front'
        ? frontButtons
        : '逐侧数明扣与扣眼，按原间距对准各自襟边。')
  );
}

// A confirmed bend on one side says nothing about the other arm. A second
// complete view can change the pose, even when the marked side is tucked.
function rearOutline(d: WornDetails | undefined, w: Wear) {
  if (
    w.version < 27 ||
    w.pose !== 'rear' ||
    !w.sole ||
    w.short ||
    w.explicitArms ||
    (d?.leftCuff && d.rightCuff)
  )
    return;
  const single = d?.leftCuff || d?.rightCuff;
  if (w.version >= 29) {
    const trace = single
      ? (d?.leftCuff ? '画面右袖' : '画面左袖') + '单独按实拍判断，只看这一侧的外缘。'
      : '背面朝镜头，沿肩缝逐侧向下描出实拍轮廓。';
    return (
      trace +
      '以背片总长为尺，固定可见最低点相对后摆的高度。袖口不可见、外缘止于弯肘且肘下是背景时，保持这块留白。' +
      (w.support === 'model'
        ? '该侧前臂收在身前，背片挡住手腕。'
        : '该侧用内撑把前臂段弯向背片后方，外轮廓在肘部结束。') +
      '实拍中直袖或已经露出的收边按本侧原长保留。肩袖条带独立核对，不借用领口或下摆的条纹。'
    );
  }
  return (
    (single
      ? (d?.leftCuff ? '画面右袖' : '画面左袖') + '单独按实拍判断，只看这一侧从肩缝到袖身的外轮廓。'
      : '背面朝镜头。沿肩缝逐侧找到袖身轮廓的最低点。') +
    '袖口不可见且轮廓止于弯肘时，肘下是背景。' +
    (w.support === 'model'
      ? '该侧前臂收在身前，由背片挡住。'
      : '该侧用内撑保持原弯向，袖子的前臂段和袖端收在背片后，支撑物不入镜。') +
    '衣身旁不再伸出这一侧的袖端。' +
    (single ? '' : '两臂都向前收时，两侧同样保留遮挡。') +
    '直袖和看得见的袖缘照本侧原长和翻边还原。肩袖条带止于可见处，不沿用领口或下摆的色序。'
  );
}

// Describe what the lens can see. These statements are local to the actual
// uploaded wearer, even when a different photo supplies the construction.
export function visibleWear(input: Photo, w: Wear) {
  const d = input.wornDetails;
  const issue = d && conflict(d, w);
  const model = w.support === 'model';
  const side = input.view === 'side' && (model || w.support === 'volume') && !w.motion;
  const hasCuffs = !!(d?.leftCuff || d?.rightCuff);
  const rear = rearOutline(d, w);
  const alternative =
    w.version >= 31 && w.kind === 'top' && input.view === 'front' && specialFastening(w.requests);
  const traceCuffs = w.version >= 27 && w.pose === 'front' && !hasCuffs && !w.explicitArms && !w.short;
  const directions = [
    side &&
      (d?.facing ? '衣身朝画面' + (d.facing === 'left' ? '左' : '右') + '方。' : '保留实拍的侧向。') +
        (w.kind === 'bottom'
          ? '以腰胯线和近侧缝为准，保留实拍中的侧转角度和前后遮挡。'
          : '相机对着原来的近肩和侧缝。肩、胸、腰保持同一个侧转角度和原有宽度比，远肩在近肩后面，保留前后片原来的可见比例。') +
        (w.kind !== 'bottom' && model && !w.explicitArms
          ? '近臂按原轨迹遮住同一处衣片，远臂仍按实拍藏在衣身后，只有原本露出的部分可见。'
          : ''),
    d && cuffs(d),
    rear,
    !rear &&
      w.version >= 25 &&
      hasCuffs &&
      !hiddenCuff(d) &&
      !w.short &&
      !w.explicitArms &&
      !(d?.leftCuff && d.rightCuff) &&
      (d?.leftCuff ? '画面右袖' : '画面左袖') +
        '单独按实拍可见范围保留袖缘、卷边方向和露出的面料，不照搬另一侧。',
    !rear &&
      w.pose === 'rear' &&
      !hasCuffs &&
      '背面朝镜头。沿两侧肩线逐侧看轮廓。袖口不可见且止在弯肘的一侧，肘下是背景，前臂折向胸前并由衣身遮住。另一侧按它自己的轮廓摆放。原片中直袖和已露出的袖缘保留原长。肩袖条带到可见边缘为止，不沿用领口或下摆的色序。',
    alternative && '按实拍保留开合件及原有遮挡，不补明扣或扣眼。',
    front(d, w, alternative),
    (w.pose === 'front' || d?.placket) &&
      !hasCuffs &&
      !w.explicitArms &&
      (traceCuffs
        ? frontCuffs
        : '逐侧独立判断卷边。翻折仍露出正面纹样就保留纹样，露出反面才显里色。宽窄与层数照实，未卷处自然垂放。'),
    hiddenCuff(d) &&
      (model ? '藏起的手留在身前。' : '用内撑固定原来弯向，隐藏支撑物。') +
        (w.version >= 29 && d?.leftCuff === 'tucked' && d.rightCuff === 'tucked'
          ? '双肘相对后摆的高度、两侧空隙和肩袖条带均对照原片。'
          : '肩袖条带停在原来可见的肩袖上，背面未露的袖端不入镜。'),
    d?.hemLifted && '放下原片被提起的裙边。支点回到腰线，保留真实的层次与长短差。',
    w.pose === 'settle' &&
      '无风静止。两侧最外层都落到裙脚。沿腰褶向下，让侧边顺重力贴着同侧裙片落下，衣料余量收进竖褶，末端与下缘相接形成连续的落边。' +
        (model && !side && !w.explicitArms ? '双手松开裙边。' : '') +
        '按实物保留裙量、交叠、层差与真实开口。侧边没有横向受力，薄纱透光处仍是面料。',
  ]
    .filter(Boolean)
    .join('');
  return {
    directions,
    alternative,
    panel: w.version >= 30 && input.view === 'front' && hasFrontMarks(d) ? frontPanelNotes(d) : undefined,
    side,
    hasCuffs,
    traceCuffs,
    problem: issue ? '请核对穿搭细节。' + issue + '。' : undefined,
  };
}
