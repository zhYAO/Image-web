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

function decision(text: string, term: RegExp) {
  const clauses = text.normalize('NFKC').split(/[。！!；;，,.\n]|但是|不过|\bbut\b/iu);
  for (const clause of clauses) {
    const item = clause.match(term);
    if (!item) continue;
    if (protect.test(clause) || /除外|以外|之外/u.test(clause)) return false;
    const prefix = clause.slice(0, item.index);
    if (remove.test(prefix)) return true;
    if (keep.test(prefix)) return false;
    const suffix = clause.slice(item.index! + item[0].length);
    if (/^(?:也|都|请|全部|一起|统统|一并|\s)*(?:去掉|移除|拿掉|不要|去除|删除)/u.test(suffix)) return true;
    if (keep.test(suffix)) return false;
  }
}

export function separateLayers(name: string, brief: string, edit: string) {
  const excluded = layers.filter(
    ({ term }) => !term.test(name) && (decision(edit, term) ?? decision(brief, term)),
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
