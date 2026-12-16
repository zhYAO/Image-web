export interface CommerceVisual {
  guidance: string;
  image: string;
  typography: string;
  scenes: string[];
  previewRole: string;
  previewAspect: '1:1' | '3:4';
  safeMarginPercent: number;
}
const series = ['product-set', 'detail', 'style-reference'];
function visual(
  image: string, typography: string, scenes: string[], previewRole: string,
  previewAspect: '1:1' | '3:4' = '1:1', safeMarginPercent = 8,
): CommerceVisual {
  // Editorial guidance is also used by the copy editor. The image compiler
  // omits the typography layer entirely for text-free shots.
  const guidance = `${image}${typography}边距${safeMarginPercent}%。`;
  return { guidance, image, typography, scenes, previewRole, previewAspect, safeMarginPercent };
}

export const VISUAL_DIRECTIONS: Record<string, CommerceVisual> = {
  'white-main': visual(
    '纯白无缝背景，完整轮廓居中，柔光棚拍，保留脚下真实接触阴影，背景无装饰。',
    '有指定文字时只在空白处小字排印。', ['product-main', ...series], '商品主图', '1:1', 12),
  'soft-studio': visual(
    '当季品牌画册摄影。大柔光从一侧扫过，暗侧留深浅过渡，实物投影落在低饱和色面上。亮部有细节，黑位干净。',
    '中黑标题和小号常规字共享一条垂直轴，靠字级与间距分层。', ['model', ...series], '核心卖点'),
  'material-detail': visual(
    '工艺画册质感，细节以近乎触手可及的尺度出现。沿表面布一道侧光，把光泽和粗糙度放在一起对照。',
    '标题简短紧凑，说明如展签般纤细规整，避开纹理最密处。', series, '材质细节'),
  'selling-point': visual(
    '单色背景配一处同色系明暗分界，商品轮廓跨越交界，投影与轮廓形成呼应，留一整块安静的负空间。',
    '用一行醒目标题带出要点，辅文与标题首字对齐，用字重区分。', series, '核心卖点'),
  'spec-layout': visual(
    '正视角或小角度俯视，完整外形与可见结构局部按网格对齐，纸白底，保留实物阴影。',
    '深灰无衬线等宽数字，事实逐项对齐，细线只用于分组，有实测数据才标尺寸。', series, '商品说明', '1:1', 10),
  'daily-scene': visual(
    '日光生活摄影，模拟35mm视角。前景只露出一段虚边，中景主体锐利，背景保留真实空间纵深，环境色在暗部自然反射。',
    '小标题落在自然形成的浅色区域，像生活杂志的内页。', ['social', ...series], '使用场景'),
  'handheld': visual(
    '视线贴近使用者，自然侧窗光照出真实肤色与表面质感，成年人的手从画外轻轻托住适合手持的商品，握法可信，不挡关键结构。',
    '在动作反方向的留白排简洁短句，避开手部。', ['model', 'social', ...series], '模特展示'),
  'brand-hero': visual(
    '电影感静物广告。深调背景由原物的主色向炭黑渐变，一道侧逆光勾出轮廓，暗部留层次，前方漫反射保留原色。',
    '浅色大标题疏朗有力，说明小两级，不加装饰线。', series, '详情首屏', '1:1', 10),
  'social-cover': visual(
    '独立生活杂志的实拍内页。用贴近现场的视点和不居中的取景，日照区明快，影子微凉，留一点细腻胶片颗粒。边角允许环境自然出画，主体清楚。',
    '短标题贴着照片里自然形成的边线，字形简洁有力。说明收小，像随手记下的一句图注。', ['social', ...series], '种草封面', '3:4'),
  'lifestyle-collage': visual(
    '摄影编辑的接触印样。一幅使用瞬间占约三分之二，另配一幅不同景别的同款局部，窄纸缝，基线对齐，光向与服饰统一。',
    '标题横跨留白，衬线粗体与克制的小字图注呼应。', ['social', ...series], '种草封面', '3:4'),
  'detail-hero': visual(
    '高端品牌横幅。用商品原色相邻的深浅色构成大块环境，斜切日光把背景分成明暗两面。细窄高光收住边缘，落地阴影有重量。画面有一处强烈的色彩焦点。',
    '主标题用有明显粗细对比的现代宋体或对应语言的衬线体，说明用小号无衬线体。共用一条左对齐线，无分割线。', series, '详情首屏', '3:4'),
  'detail-module': visual(
    '精密产品目录。浅灰白基底，由一幅主照片和确有必要的局部组成，统一光向，靠留白形成秩序。',
    '中黑短标题、常规说明共用基线网格，数字仅来自已确认资料。', series, '商品说明', '3:4'),
  'xhs-fresh': visual(
    '小红书时尚生活刊封面。整幅实景照片出血，低机位微仰或近距离跟拍，主视觉向右偏移。用阳光与阴影切出一道有力斜线，晴朗高光、微凉阴影、一小块鲜明环境色。像抓到的好瞬间，保留生活质感。',
    '在一整块干净背景上靠左直接排字。短主标题用有笔锋的粗宋体，字号大胆，紧凑连贯。余文用约三分之一字号的细黑体与标题左沿对齐，直接落在照片上。', ['xhs-poster'], '海报封面', '3:4'),
  'xhs-collage': visual(
    '独立杂志跨页缩为一页，暖白无涂布纸。一幅占三分之二的现场照片搭一到两幅同主题近景，大小悬殊，细窄纸缝对齐，取景各异，色温统一。',
    '醒目衬线标题与主照片边缘咬合，小号图注与下方照片左缘对齐。', ['xhs-poster'], '海报封面', '3:4'),
  'xhs-minimal': visual(
    '瑞士海报式不对称构图。纸白底，只留一个轮廓鲜明的孤立主体和干净投影，大面积未印刷的空白，点色只取自主题。',
    '巨幅特黑无衬线字紧排，占据留白的主要部分。逐意群断行，细小正文与首字严格左对齐。', ['xhs-poster'], '海报封面', '3:4', 10),
  'xhs-sketch': visual(
    '观察手帐。象牙纸上用深蓝钢笔线描绘一处具体场景，少量水彩渗色，细节小图随内容自然散开，笔触保留手感。',
    '醒目的手写标题，正文用清晰的印刷字。一笔短划线强调重点，不写额外批注。', ['xhs-poster'], '海报封面', '3:4'),
  'xhs-checklist': visual(
    '旅行指南内页。米白纸底，墨黑与柿橙两色，随内容设置简洁线描小图，以一条垂直轴组织留白，行距宽松。',
    '厚黑标题，按原段落逐项排清单。已有序号用点色，无序号用小圆点，不凑条数。', ['xhs-poster'], '海报封面', '3:4', 10),
  'xhs-retro': visual(
    '复古丝网印刷，奶油白、砖红与海军蓝大面积套色，粗网点只落在暗部。以斜向实色块托住单一大轮廓，主体保留实色。',
    '标题用紧凑粗体沿色块边线排印，正文用高对比小字号。', ['xhs-poster'], '海报封面', '3:4'),
};
