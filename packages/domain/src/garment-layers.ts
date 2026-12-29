import type { GarmentPresentation } from './commerce-apparel';

type Version = GarmentPresentation['version'];

// A styling reference can contain two similar fabrics. Only give specific
// removal instructions when the user actually excluded a separate accessory.
// A garment named for that accessory (e.g. a scarf collar) is protected.
const layers = [
  {
    label: '围巾或披肩',
    term: /围巾|围脖|披肩|\b(?:scarf|scarves|shawls?)\b/iu,
    rule: '围巾或披肩从颈肩独立垂落，不是衣片。整条移除，尤其别把它的格纹、细长条、穗子、流苏和毛边移到衣身、门襟或下摆。只沿实拍中连续的袖子与衣片核对目标花型和完整收边。',
  },
  {
    label: '包袋',
    term: /(?:皮包|挎包|背包|手袋|手包|包包|手提包|包(?:袋|带)?(?=[和及与都也要去拿、\s]|$)|\b(?:handbags?|purses?|bags?|backpacks?)\b)/iu,
    rule: '包带、扣环与包身属于独立配饰，不得画成衣物接缝、腰带、印花或额外口袋。',
  },
];

const protect =
  /(?:别|不要|不能|禁止|不许|不用|请勿|不)(?:把|将)?.{0,12}(?:去掉|移除|拿掉|去除|删除|消除)|(?:不要|不应|不能|避免|禁止).{0,10}(?:画成|当作|变成|改成)|\b(?:do not|don['’]t|never)\s+remove\b/iu;
const remove =
  /(?:去掉|拿掉|去除|删除|移除|不带|不要|不保留|禁止出现|不出现|排除|不需要|\b(?:without|remove|exclude|no)\b)/iu;
const keep = /保留|留下|留着|加上|带着|\b(?:keep|retain|include)\b/iu;

// “去掉围巾上的标签” edits the accessory, not the garment beneath it.
const partOfItem =
  /^\s*(?:领|式|上的|里的|的(?!同时)|图案|印花|纹样|['’]s\b|(?:collar|print|pattern|trim|logo|label|tag|fringe|buckle|clasp)\b)/iu;
const onItem = /\b(?:of|from|on)\s+(?:(?:a|the|this|my)\s+)?$/iu;
const nextAccessories = /^(?:(?:和|及|与|、)(?:围巾|围脖|披肩|挎包|手袋|背包|包|帽子|帽|鞋子|鞋))+/u;

// "Remove the bag and keep the scarf" has two verbs, unlike "remove the
// bag and scarf". Preserve the earlier parser for already submitted plans.
function decision(text: string, term: RegExp, version: Version) {
  const checkScope = version >= 13;
  const clauses = text
    .normalize('NFKC')
    .split(
      version >= 14
        ? /[。！!；;，,.\n]|但是|不过|\bbut\b|(?:但|并且|并|同时|和|再|且|而|也|以及|及)(?=请?保留|留下|留着|去掉|移除|去除|拿掉|删除)|\b(?:and|then)\s+(?=keep|retain|include|remove|exclude)/iu
        : /[。！!；;，,.\n]|但是|不过|\bbut\b/iu,
    );
  for (const clause of clauses) {
    const item = clause.match(term);
    if (!item) continue;
    if (protect.test(clause) || /除外|以外|之外/u.test(clause)) return false;
    const prefix = clause.slice(0, item.index);
    const suffix = clause.slice(item.index! + item[0].length);
    if (checkScope && (partOfItem.test(suffix) || onItem.test(prefix))) return false;
    if (version >= 14 && /^\s*(?:扣|上面|边缘|流苏|滚边|印字|接缝|内衬|拉链)/u.test(suffix)) return false;
    if (remove.test(prefix)) return true;
    if (keep.test(prefix)) return false;
    const after = checkScope ? suffix.replace(nextAccessories, '') : suffix;
    if (/^(?:也|都|请|全部|一起|统统|一并|\s)*(?:去掉|移除|拿掉|不要|去除|删除)/u.test(after)) return true;
    if (keep.test(suffix)) return false;
  }
}

export function separateLayers(name: string, brief: string, edit: string, version: Version) {
  const excluded = layers.filter(
    ({ term }) => !term.test(name) && (decision(edit, term, version) ?? decision(brief, term, version)),
  );
  if (!excluded.length) return;
  return {
    labels: excluded.map((l) => l.label),
    instruction:
      '先分清目标衣物和覆盖在它上面的配饰。' +
      excluded.map((l) => l.rule).join('') +
      '只保留能数清的扣件，禁止为对称补扣。无法证实的领型、袋盖和扣位用原有布片自然交叠，保留衣物原有工艺。',
  };
}

// Use two independent, evidenced points to follow a panel behind a loose
// overlay. Do not impose a continuous weave on pieced or sleeveless designs.
export function traceOuterPanel(name: string, request: string) {
  if (
    !/外套|外衣|开衫|夹克|风衣|大衣|西装|衬衫|毛衣|\b(?:coat|jacket|overcoat|trench|blazer|cardigan|shirt|sweater)\b/iu.test(
      name,
    ) ||
    /无袖|背心|露肩|马甲|披风|肩带|斗篷|拼接|拼色|拼布|拼花|撞色|异料|混搭面料|双面|假两件|不同(?:布料|图案|面料|格纹)|\b(?:cape|vest|poncho|sleeveless|patchwork|mixed|contrasting|contrast|two[- ]tone|colour?[- ]?block\w*)\b/iu.test(
      name + '。' + request,
    )
  )
    return;
  return (
    '先把独立垂挂的配饰整件取下。找到实拍主体衣袖和衣边，若有能看清的衣扣，取衣扣旁边的衣料作第二处对照。' +
    '沿袖身追到肩点，在此处核对商品名所指的花型。沿左右衣边分别追到袖窿和下摆，每一片保留已证实的主料、格距或条纹宽度。' +
    '在真实缝合处分清不同裁片，保持实拍本身的拼缝与装饰。'
  );
}

// Only classify the request here. Preserve the user's exact wording in the shot.
// “扣上下的布料” locates the fabric, while “扣上面的纽扣” fastens the coat.
function closureCues(text: string, version: Version) {
  if (version < 17) return text;
  return text
    .normalize('NFKC')
    .replace(
      /扣上(?:下(?!摆)|方(?!形)|侧|部|端|沿|缘|边|面)(?!(?:方|面|边|侧)?的?(?:[一二三四五两1-9](?:颗|枚|个|粒|排)|那|这|第|[纽钮衣明暗搭黑]?扣))/gu,
      '扣位',
    )
    .replace(/([纽钮衣明暗搭按]|[颗枚粒个]|黑|金|银)扣上(?=的|有|带有|印|刻|写|绣|可见)/gu, '$1扣位')
    .replace(/(?:不要|不必|不用|不许|不能|不|别|勿|禁止|避免)(?:把|将)?(?:外套|前襟|门襟|衣服)?扣(?:好|上|紧|起|合)/gu, '');
}

// In a patterned outfit the list of rejected textures can itself become the
// model's strongest visual reference. Describe the target panels instead.
export function outfitSurface(
  name: string,
  labels: string[],
  brief: string,
  edit: string,
  canShowFront: boolean,
  version: Version,
) {
  if (
    !labels.includes('围巾或披肩') ||
    !/格子|格纹|格呢|千鸟格|条纹|\b(?:plaid|tartan|gingham|houndstooth|check(?:er)?ed|check|(?:pin)?stripe[ds]?)\b/iu.test(
      name,
    )
  )
    return;

  // Do not infer an open front from a garment category or a styling accessory.
  const open = /敞开|开襟穿|打开(?:前襟|门襟)|\b(?:worn open|open front|unbuttoned)\b/iu;
  const close =
    /扣(?:好|上|紧|起|合)|系(?:好|上|紧)|拉上|合拢|闭合|不敞|(?:不|别|勿|禁止|避免|拒绝).{0,6}(?:敞开|打开)|\b(?:closed|buttoned|zipped|(?:no|not|never|avoid).{0,12}(?:open|unbuttoned))\b/iu;
  const cues = closureCues(edit, version);
  const request = open.test(cues) || close.test(cues) ? cues : closureCues(brief, version);
  const edges = canShowFront && open.test(request) && !close.test(request);
  return (
    '先还原目标单品。花型只取自未遮挡的同料衣片，沿实拍看得清的袖身与衣身确认颜色、纹样大小与疏密。' +
    (edges
      ? '敞开穿着，两条原有衣边从领下分开，分别连续到下摆。内搭只在中间露出，门襟外沿清楚、完整。'
      : '沿原有开合状态展示，门襟只露出实拍可见的范围。') +
    '同一衣片一直到收边都保留同种纹样。拼接、撞色、异料沿原有分界，不跨缝续花。原片被围巾遮住的领肩沿已知轮廓自然交叠，独立配饰连同流苏全部移出。' +
    (labels.includes('包袋') ? '包带与包身一起移出，不当作服装的一部分。' : '') +
    '所有明扣和实拍中能逐个指出的扣位一一对应。只在对应位置出现，空白处保持原布面。'
  );
}
