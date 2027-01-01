import type { CommerceApparel, GarmentPresentation } from './commerce-apparel';

type Kind = GarmentPresentation['garment'];

// Product names identify the item to extract. A stylist's instructions may
// mention other clothes, so don't classify by every noun in the whole brief.
function classify(kind: Kind, name: string, current = false): Kind {
  if (kind !== 'auto') return kind;
  if (/套装|两件套|三件套|成套|co-ord|matching set|two[- ]piece/iu.test(name)) return 'set';
  if (current && /\bdress[- ]shirt\b/iu.test(name)) return 'top';
  if (
    current &&
    /吊带裙|衬衫裙|背心裙|背带裙|针织连衣裙|抹胸裙|旗袍裙|背带裤|连身裙|连衣裤|晚礼裙|长外套/iu.test(name)
  )
    return 'dress';
  if (/连衣|连身|连体|长款大衣|风衣|旗袍|礼服|dress\b|gown|jumpsuit|trench coat/iu.test(name)) return 'dress';
  if (/裤|裙|jeans|pant[s]?\b|trousers|shorts|skirt/iu.test(name)) return 'bottom';
  if (
    /衫|上衣|短袖|T恤|毛衣|外套|夹克|马甲|背心|卫衣|shirt|blouse|sweater|hoodie|jacket|\btop\b/iu.test(name)
  )
    return 'top';
  return 'auto';
}

export const affirmative = (text: string) =>
  text
    .normalize('NFKC')
    .split(/[。；，、,;!！\n]/u)
    .filter(
      (c) =>
        !/(?:不要|不必|不想|不用|避免|禁止|拒绝|不准|不能|不允许|无需|请勿|不得|不可|不做|不拍|不生成|不使用|不出现|不需要|没有|缺少|无(?:需|人|模特|法)|\b(?:no|without|avoid|not|never)\b)/iu.test(
          c,
        ),
    )
    .join('。');

export function garmentKind(apparel: CommerceApparel, description?: string): Kind {
  const p = apparel.presentation!;
  const name = apparel.productName?.trim() ?? '';
  const current = p.version >= 2;
  if (p.version >= 9 && p.garment === 'auto' && /\bdress[- ](?:pants?|trousers|shorts)\b/iu.test(name))
    return 'bottom';
  const explicit = classify(p.garment, name, current);
  if (p.version >= 8 && p.garment === 'auto' && explicit === 'auto') {
    if (
      /\b(?:cardigan|sweatshirt|jumper|blazer|parka|tee|turtleneck|pullover|camisole|knitwear)\b|棉服|羽绒服|皮衣|冲锋衣|西装|吊带背心|针织短款/iu.test(
        name,
      )
    )
      return 'top';
    if (/\b(?:overcoat|trench|raincoat|romper)\b|长大衣|长袍/iu.test(name)) return 'dress';
  }
  if (!current || explicit !== 'auto' || name) return explicit;
  // A bare request for a backdrop doesn't identify an item in a street photo.
  const subject = affirmative(description ?? '').split(
    /搭配|配搭|配以|配上|背景|造型|配饰|配合|styled with/iu,
  )[0]!;
  return classify('auto', subject, true);
}
