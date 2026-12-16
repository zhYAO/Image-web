import type { CommerceBrief } from './commerce';

type Shot = 'studio' | 'still' | 'life';

// Lighting and staging suggestions, never additional product facts. No extra
// recognition request: the image model sees the original even without a name.
interface Treatment {
  match: RegExp;
  accent: string;
  light: string;
  still: string;
  life: string;
}
const treatments: Treatment[] = [
  {
    match: /鞋(?!盒|柜|架|刷|油|垫|带)|靴|\b(?:shoes?|boots?|sneakers?|loafers?|trainers?)\b/iu,
    accent: '岩灰与一抹橙色',
    light: '侧光显出鞋面颗粒和磨痕。逐一对齐可见的鞋带穿法、孔位、侧面拼片与鞋底齿形，不从邻鞋借细节。',
    still: '把鞋置于户外浅石踏步，低视点沿台阶切入，远处只剩一小片天光和冷色阴影。',
    life: '从脚踝高度抓拍成年人迈上石阶、单脚刚落地的一瞬，侧面鞋型清晰，裤脚不盖鞋面，另一脚在画外。',
  },
  {
    match: /[tＴ]\s*恤|白\s*[tＴ]|短袖|衬[衣衫]|卫衣|服装|连衣裙|外套|夹克|毛衣|针织衫|裤子|半裙|背心|\b(?:t[ -]?)?shirts?\b|\b(?:dress|jackets?|sweaters?|hoodie|jeans)\b/iu,
    accent: '干净的钴蓝色面与日光白',
    light: '掠光显出纤维和细缝，褶谷有柔和灰阶，衣料与背景明度分离。按原样保留领形、衣标、衣长比例和走线，不改版型。',
    still: '窗旁的单件衣服挂在一根细横杆上，吊挂处有清楚的支撑关系，下摆被风轻轻吹动，斜光穿过墙面。',
    life: '成年穿着者在日照墙边转身，步伐轻轻带起衣料。搭配简净中性色单品。镜头退半步，双臂离开衣身，两侧袖口和下摆完整可见，外侧留一掌空隙。',
  },
  {
    match: /护肤|精华|面霜|口红|唇膏|香水|香氛|乳液|洗发|彩妆|喷雾|\b(?:serum|lipstick|perfume|skincare|fragrance)\b/iu,
    accent: '雾白与透亮的浅青绿',
    light: '用窄亮带描出包装弧度，正面柔光读清原标签，仅在实物透光处保留折射，消除杂乱倒影。',
    still: '靠窗洗漱台的一角，晨光在墙面反射形成光斑，台面只留一条细亮边。',
    life: '从镜侧拍到成年人的手刚取起商品，包装朝镜头，焦点落在指尖与包装交界，不展示虚构使用效果。',
  },
  {
    match: /耳机|音箱|音响|相机|充电|键盘|鼠标|数码|手机(?!壳|包|支架)|电脑|\b(?:earbuds?|headphones?|speaker|camera|keyboard|laptop|phone)\b/iu,
    accent: '石墨灰与冰蓝',
    light: '以长条渐变反光勾出转角，哑面保留细微颗粒，接缝清晰，黑色层次分明，不凭空点亮屏幕或指示灯。',
    still: '在靠窗工作台取景，只露出桌边和墙面两块几何色面，一道细长光带经过机身边缘。',
    life: '从使用者身侧近距离抓取一次真实操作，露出指尖与机身的接触点，焦点沿机身边线展开。',
  },
  {
    match: /项链|戒指|耳环|耳钉|手链|手镯|腕表|手表|首饰|\b(?:jewelry|jewellery|watch|bracelet|necklace|earrings?)\b/iu,
    accent: '深酒红与象牙白',
    light: '用明暗相间的长反射带塑造弧度，只在真实棱面保留极小高光，不渲染星芒。',
    still: '镜边一小块深哑台面，细长日照掠过，靠影子和微光说明尺度。',
    life: '贴近成年佩戴者，借一个自然转身让侧光掠过饰物，保持皮肤肌理与佩戴比例。',
  },
  {
    match: /饮料|咖啡豆|果汁|汽水|茶饮|零食|饼干|巧克力|食品|\b(?:juice|soda|chocolate|snacks?|biscuits?)\b/iu,
    accent: '日照黄与清透的天空蓝',
    light: '侧逆光沿包装轮廓形成通透亮边，正面漫反射保留印刷质感和原标签，不增添配料、水珠或飞溅。',
    still: '斜阳穿过餐桌，边缘有一小段餐巾肌理，长投影呼应包装色块。',
    life: '从桌沿高度抓拍成年人把商品轻放在桌上的一刻，包装正面自然朝外，明亮日光衬出鲜活色块。',
  },
  {
    match: /杯|茶壶|陶瓷|玻璃瓶|餐具|花瓶|\b(?:mug|cup|vase|teapot|bottle)\b/iu,
    accent: '深海蓝与砂岩白',
    light: '用柔亮长反光交代弧面和边缘厚度，只有原本透明的部分才透光，保留真实釉色或表面肌理。',
    still: '台面与窗沿形成两条错落水平线，日光穿过薄帘，反光落在物体旁边。',
    life: '在真实使用位置贴近物体取景，镜头略高于口沿，窗边的光映到弧面上，让邻近环境只露出一个角。',
  },
];

function treatment(brief: CommerceBrief) {
  for (const value of [brief.name, brief.description, brief.facts]) {
    if (!value) continue;
    const matches = treatments.filter(item => item.match.test(value));
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) break;
  }
}

export function seriesPalette(brief: CommerceBrief) {
  const neutral = treatment(brief)?.accent ?? '与商品明度分离的单一环境色';
  return `系列用色：彩色商品取原物一色作小面积呼应，黑白灰商品搭配${neutral}。保持商品原色，亮部干净，暗部微冷。`;
}

// A concrete setting in the form takes precedence over our suggested moment.
export function hasStaging(brief: CommerceBrief) {
  return Boolean(brief.visualStrategy?.trim()) ||
    /(?:置于|放在|摆在|摆放|悬挂|平铺|俯拍|仰拍|静物|无人|(?:不要?|禁止|无|不加|不用)(?:出现|添加|安排|使用)?(?:人物?|模特|真人|上身)|\b(?:flat lay|overhead|still life|no (?:people|models?))\b)/iu.test(brief.description ?? '');
}

export function photography(brief: CommerceBrief, shot: Shot) {
  const subject = treatment(brief);
  const light = subject?.light ?? '按原图可见材质布光：织物用掠光显纹理，亮面用连续反射带，哑面用宽柔光塑形。只选适用的一种。';
  if (shot === 'studio' || hasStaging(brief)) return light;
  const scene = subject?.[shot] ?? (shot === 'life'
    ? '按真实用途捕捉商品刚被使用的一瞬。可穿戴品呈现自然穿戴，其他物品拍实际接触点或就位状态。'
    : '根据商品用途选一个真实地点，借环境中的一条边线引向商品，保留一处生活痕迹。');
  return `${light}符合原物和取景要求时：${scene}`;
}
