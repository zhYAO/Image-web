import { nightSet, roomArt, roomName } from './product-environment';
import { studyArea } from './shot-composition';
import {
  isAutoStudy,
  isFramedStudy,
  isNightEdition,
  usesRoomSeries,
  type SampleProfile,
  type ShotDesign,
} from './commerce-direction';

type Styling = NonNullable<ShotDesign['styling']>;
type Subject = Styling['subject'];

// Positive product facts can qualify a use. Pixel statistics can choose
// a light treatment, never the type of product, a function or material.
const categories: [Exclude<Subject, 'unknown'>, RegExp][] = [
  [
    'footwear',
    /(?:鞋子|鞋头|鞋身|鞋跟|鞋款|皮鞋|跑鞋|运动鞋|板鞋|靴子|徒步鞋|凉鞋|拖鞋|球鞋|\b(?:shoe|boot|sneaker)s?\b)/iu,
  ],
  ['wrist', /(?:手表|腕表|手环|腕带|\b(?:watches|watch|smartwatch|wristwatch|fitness band)\b)/iu],
  ['packaging', /(?:包装盒|外包装|礼盒|纸盒|袋装|包装袋|软管|\b(?:carton|pouch|packaging|gift box)\b)/iu],
  [
    'vessel',
    /(?:杯子|随行杯|水杯|保温杯|马克杯|玻璃杯|咖啡杯|茶杯|水瓶|保温瓶|花瓶|水壶|\b(?:tumbler|thermos|bottle|flask|vase|mug)\b)/iu,
  ],
  [
    'accessory',
    /(?:手链|项链|耳环|耳饰|胸针|戒指|吊坠|首饰|\b(?:bracelet|necklace|earrings?|pendant|brooch)\b)/iu,
  ],
];
function singleSubject(text: string): Subject {
  const positives = text
    .split(/[，,。；;！!\n]/u)
    .filter(
      (t) =>
        !/(?:并?不是|非本品|不含|不带|不要|排除|除去|移除|去掉|忽略|没有|类似|背景|道具|图案|\b(?:except|remove|ignore|without|not|print)\b)/iu.test(
          t,
        ),
    )
    .join('。');
  if (
    /(?:鞋|杯|表|腕带|瓶)(?:形|状|印花|图案|配件|专用|支架|盒|套|袋|垫|刷|架|链|扣)|表带|杯盖单卖|单卖杯盖|鞋带单卖|\b(?:holder|shaped|pattern)\b/iu.test(
      positives.replace(/(?:保留|维持|保持)[^。]*$/u, ''),
    )
  )
    return 'unknown';
  const matched = categories.filter(([, test]) => test.test(positives));
  return matched.length === 1 ? matched[0]![0] : 'unknown';
}
function visualLook(sample: SampleProfile | undefined, night: boolean): Styling['look'] {
  if (night) return 'edge';
  if (!sample || sample.clarity !== 'usable') return 'neutral';
  if (sample.geometry?.busy) return 'natural';
  if (sample.geometry?.axis === 'diagonal') return 'precise';
  if (sample.light === 'bright' && sample.contrast !== 'high') return 'diffuse';
  if (sample.contrast === 'high') return 'contrast';
  if (sample.tone === 'warm') return 'warm';
  return 'neutral';
}
export function studioStyle(
  facts: string,
  sample: SampleProfile | undefined,
  night: boolean,
  group: boolean,
  version: Styling['version'],
  marks?: number,
): Styling {
  return {
    version,
    subject: group ? 'unknown' : singleSubject(facts),
    look: visualLook(sample, night),
    ...(version >= 2 && !group && marks && { marks }),
  };
}

// These alternatives describe the space and the shadow projected into
// an overhead frame. No use, venue, branded prop or extra item is implied.
const spaces = [
  ['偏心圆光', '弧形光斑在远处偏离中轴，前景与后方渐变相接', '一段偏心圆弧的投影', '细腻的无缝纸面'],
  [
    '窄窗纵深',
    '光线从一侧的纵向窄窗穿过，窗壁退向背景深处，前景通透',
    '两条疏密不同的竖向窗影',
    '丝绒哑光平面',
  ],
  ['层叠纱幕', '垂直半透明薄幕在远处形成前后遮叠的柔边色带，台面清楚', '错位半透明宽带', '浅纹磨砂面'],
  ['折面转角', '两面折墙相交形成斜向纵深，近侧截光让远端显亮', '不同明度的折角大色块', '一整块细纹板面'],
  [
    '流线反光',
    '深处有一条舒展的曲线反射，亮面与暗面沿曲线自然过渡',
    '弯曲的反射光带',
    '有短浅反射的抛光台面',
  ],
  [
    '斜切前景',
    '台面的真实前沿斜穿近景，后方视野开阔，留出清晰的侧向空间',
    '倾斜的前沿和下层阴影',
    '细颗粒的实体厚板',
  ],
  [
    '长投影',
    '极简平整空间，一束斜光在实物一侧投下可追踪到接触点的长影',
    '由实物延伸至远处的长影',
    '低光泽的素色承托面',
  ],
  [
    '圆角凹壁',
    '背景为宽阔的圆角内凹空间，侧面柔亮，弧形包围线远离主体',
    '柔和的半环形光带',
    '微弧边的水平面',
  ],
  ['光栅节奏', '一排细密的平行光栅仅出现在远处，靠近实物渐渐变疏', '疏密渐变的短条暗影', '无纹平整表面'],
  [
    '水平层次',
    '宽幅水平低墙后保留大面积虚焦空间，用近远两层的高度差表现尺度',
    '横向的宽窄光带',
    '细纹陶板面',
  ],
  ['浅浮雕', '背景只有斜向浅浮雕纹理，掠光使凹凸从清晰过渡到虚化', '浅浮雕的细密阴影', '浅肌理的哑光承托面'],
  [
    '悬窗框景',
    '近景只有一道失焦的建筑边缘，实物完全在其后的清晰光区',
    '一角宽阔的虚化窗影',
    '带有轻微反射的平面',
  ],
  [
    '漫射天光',
    '背景上方是宽大的散射天光，沿实体墙角形成包裹式渐层',
    '从一角向外散开的宽大柔光',
    '磨砂半透表面',
  ],
  ['光影切面', '两束光斜向交汇，明暗切线停在商品后方，前景干净', '窄光与宽光相切的菱形亮区', '细哑光的纸面'],
  [
    '岩纹展台',
    '低矮岩纹承托面在前，背景干净，横向自然纹路引导视线',
    '由细密砂纹到平滑色块的分界',
    '平整而略带砂质的表面',
  ],
  [
    '弧线地平',
    '远端一条弯曲的接缝将立面和地面分开，侧向漫反射照亮轮廓',
    '两片错位的弧状渐变',
    '柔和缎光台面',
  ],
] as const;
const looks: Record<Styling['look'], [string, string]> = {
  edge: ['暗场彩边', '保持样片的深色基调和边光色相，窄轮廓光与柔和中性正面补光分开，暗部仍有材质'],
  diffuse: ['高调漫射', '以大面积后侧漫射光照亮背景，窄暗边描出轮廓。仅对真实透光处保留透射光和自然折射'],
  contrast: ['明暗切分', '明净底色搭配方向明确的侧光，用宽柔反光拉开色块与曲面的层次，亮部保留细节'],
  warm: ['温润侧光', '沿原有暖调使用偏侧的柔和反射，阴影由实及虚，商品本色不受环境光污染'],
  precise: ['精密掠光', '中性明暗渐变中以细长掠光描出真实边缘，控制反光让深色结构可读'],
  natural: ['自然质感', '用大块干净背景隔离杂物。柔和斜侧光表现真实表面起伏和使用痕迹'],
  neutral: ['素净陈列', '背景明度与主体有自然反差，宽幅主光保持真实色泽和边缘层次'],
};
const purposes: Record<Subject, string> = {
  unknown: '以无道具的商品展陈空间表达尺度和材质，不安排用途演示',
  footwear: '表现鞋身与地面的承重关系，沿鞋底到鞋面展示原有结构与磨损，方向和单双数遵循实拍与选品',
  wrist: '在精密器物的展示面保留表面反光和腕带自然受力关系，如有屏幕则保持原状态',
  vessel: '服从指定姿态，保留容器的开合状态、口沿和底缘关系，不增添内容物或配件',
  accessory: '利用首饰台面的细微反射展示连接和边缘，不新增镶嵌或重复件',
  packaging: '展示包装外观、边角和真实封口，保留标签，避免反光遮住可读处',
};
// The side-resting item uses the original sixteen studio spaces (not
// the room index). Its bearing edge must survive every lighting change.
const studioLights = [
  '圆形光区落在后方，前侧宽柔光照出原有表面纹理',
  '高窗透光，窗框只在地面边缘投出窄影',
  '双层纱幕将后方光线扩散，轮廓边缘明晰，正面轻柔提亮',
  '窄幅侧光照亮折墙一面，近处用反射光显出实拍细节',
  '长条柔光沿曲面拉出弧线，前方弱光压住刺眼反射',
  '高处顶侧光打在厚板前沿，板下保持深暗',
  '低位侧光沿真实触地点投出长影，阴影内仍有细节',
  '侧后漫射光射入圆拱，拱口亮，内壁渐暗',
  '远处窄条投影越过墙角，商品在一整块宽亮区内',
  '光从矮墙后面透入，墙顶有一线亮边，正面柔和补光',
  '贴墙掠光刻画浮雕起伏，弱反光照亮近侧',
  '窗内逆光，窗边留暗，主体与近处前景明度分开',
  '漫射天光从正上方落下，墙面柔亮，落点发暗',
  '两束窄光只在背景交叠，商品由大面积侧光照亮',
  '横向掠光扫过岩面，前侧反射光表现原有质地',
  '柔和侧光沿弧线铺开，远端渐暗，明暗交界远离商品',
] as const;

const sideStudies = [
  [
    '漫射顶光',
    '无缝浅灰背景，只在远端渐变到',
    '细哑面铺满画面，无墙角或地平线',
    '顶光大面积散射，地面四周均匀',
  ],
  [
    '柔雾逆光',
    '平整的磨砂面向后渐亮，画角微微透出',
    '半透磨砂平面连续延伸到画外',
    '后上方柔光漫过轮廓，正面有淡淡的反光补偿',
  ],
  [
    '柔光纸面',
    '两侧均匀提亮的柔白纸面，边缘大色域取',
    '无缝细纹纸面，保留微小纸纤维',
    '正面柔光填满，色调明快，原有暗部不泛白',
  ],
  [
    '浅绒侧光',
    '整面低反光的细绒面由近到远轻微变暗，环境取',
    '细绒地面连续不断，没有接缝与台沿',
    '一侧宽软光照出浅绒起伏，另一侧中性补光',
  ],
] as const;
const sideStudy = (i: number) => sideStudies[i % sideStudies.length]!;

export function studioName(environment: number, style: Styling, shot?: ShotDesign) {
  if (isFramedStudy(style.version)) return detailSet(shot, environment).name;
  if (isNightEdition(style.version)) return nightSet(environment).name;
  if (style.version === 13 && style.sceneLight) return sideStudy(environment)[0] + ' · 短接触影';
  if (style.version === 13)
    return !shot?.sideRest && environment % 2 ? '弧形渐光 · 长投影' : '斜向光界 · 长投影';
  if (style.version === 8) return '局部 · ' + detailBackdrops[environment]![0];
  if (style.version === 7 || usesRoomSeries(style.version))
    return roomName(environment, usesRoomSeries(style.version), style.version === 12);
  return looks[style.look][0] + ' · ' + spaces[environment]![0];
}
// Use the photograph's existing color family in the environment only.
// The same direction can shift scale between angles, while user-defined
// environments, direct generation and older paid plans remain untouched.
function paletteStage(shot: ShotDesign, graphic: boolean) {
  const look = shot.styling!.look;
  const kind = graphic && shot.styling!.version >= 3 ? 'graphic' : shot.staging?.kind;
  if (shot.limited || !shot.photo || (kind !== 'graphic' && kind !== 'context' && kind !== 'balance'))
    return '';
  const cool = ['浅雾蓝与小面积墨蓝', '灰蓝与浅沙色', '冷白与深青灰'];
  const warm = ['杏色与浅岩灰', '米白与陶土红', '暖灰与深褐'];
  const neutral = ['浅铅灰与炭色', '灰白与钛灰', '浅灰蓝与米灰'];
  const pair =
    look === 'edge'
      ? '深色与原片边光色'
      : (shot.photo.tone === 'cool' ? cool : shot.photo.tone === 'warm' ? warm : neutral)[
          shot.environment % 3
        ];
  const layers =
    kind === 'context'
      ? '用有遮挡关系的前、中、远三层真实展陈空间拉开距离，远处的大色块占据背景'
      : kind === 'balance'
        ? '靠两块明度分明的建筑面分出亮处与暗处，轮廓落在反差清楚处'
        : '俯看的平面划出一大一小两块色域，光影穿过分界';
  return layers + '。环境色块取' + pair + '，商品保持实拍本色。';
}

// The product can be unknown and still have a readable silhouette and a
// measured palette. Give an automatic cover a physical setting without
// inferring a venue, a material for the product or a particular use.
const coverDepth = [
  '画面一角保留完整的大圆形投光边界，背板的大部分在圆外',
  '深色纵向窗洞占后景一侧，斜射的长方形光束落在前景',
  '一幅有清晰竖向褶线的半透明幕布与后方另一层幕布错开',
  '两面深浅不同的墙在画面侧方垂直相交，接缝清晰可见',
  '远处深色亮漆曲面映出流动的弧光，近处有短倒影',
  '厚板的前沿斜穿画面下方，板下是大块深色空间，后方通透',
  '留出一整面受光平面，侧光投下轮廓分明的长影',
  '一个巨大的圆拱形凹口占背景一侧，清晰看见拱肩和内壁落差',
  '让一列疏密递变的光栅投影铺过后方整面墙',
  '远处宽矮的横墙露出厚实顶边，墙后是一片明亮的远景',
  '一面波浪浮雕墙斜向延伸，凸起和凹下的纹理清晰分层',
  '前景一侧虚化的深色门洞围住后方的明亮陈列区',
  '两侧高墙向上收窄，中间露出一块明亮的三角天光',
  '两层锐利的斜向投影交叠，后景露出一个完整的菱形亮区',
  '粗糙石材的自然断面占据近景下沿，后方保留一块干净暗面',
  '宽弧形分界从实体墙的一侧延伸至地面，前后两色分明',
] as const;
const coverColors: Record<NonNullable<ShotDesign['photo']>['tone'], readonly string[]> = {
  warm: ['赤陶与深褐', '浅杏与石墨黑', '岩灰与砂金', '琥珀与暖白'],
  cool: ['淡青与深靛蓝', '浅雾蓝与青灰', '海蓝与冷白', '蓝灰与炭黑'],
  neutral: ['烟灰与黑', '浅银与炭灰', '灰白与铅灰', '暖灰与冷灰'],
  green: ['松绿与米白', '苔绿与黑', '灰绿与月白', '浅绿与矿灰'],
  violet: ['淡紫与墨紫', '灰紫与炭黑', '蓝紫与冷白', '紫灰与银白'],
};
// A detail can have a different light treatment without implying a new
// component. Its background and focus falloff must fit a close crop.
const closeLights = [
  ['背景压成深色，沿可见边界留出细亮缝', '窄条侧逆光掠过边缘，朝镜头的一面少量补光，暗处仍能辨色'],
  ['明亮背景留出净空，面与轮廓之间有细窄的暗边', '宽幅透柔光，亮面留层次，真实透明处才允许透射'],
  ['一条宽的斜向投影仅穿过背景，焦点附近保留中间调', '低角度掠光带出已有的表面起伏，不添加纹理'],
  ['背景从侧边亮带逐渐过渡到暗部，利用负空间分离轮廓', '斜上方大柔光带出连续的亮暗过渡，压住镜面过曝'],
] as const;
// Close crops show only a small part of the set. Give each space its own
// projection and light path, without adding props or detail to the item.
const closeSets = [
  ['深色背景一角露出圆形光斑的外弧', '圆束逆光勾出一小段轮廓，正面柔和补光'],
  ['窄窗形成两道宽度不同的亮缝', '双条竖向侧光，主条明亮，副条只提亮暗边'],
  ['背景有薄纱般错开的宽亮带', '双层漫射，从上往下柔和减光，边缘清楚'],
  ['背景两块明暗面相接成直角', '单侧硬光配截光板，转折处保留半影'],
  ['暗部只留一道平滑弯曲的反射', '大弧面反光板从一侧包住原有明暗转折'],
  ['背景一条锐利的斜线隔开亮面和暗面', '低位硬光斜扫，漫反射补亮靠近镜头的一面'],
  ['明亮背景仅在外沿旁有一块细长暗区', '高位偏侧主光拉长背景阴影，暗侧微弱补光'],
  ['背景的亮部绕成半环，中心偏暗', '半环形后侧柔光衬出弧度，前方留有自然明暗'],
  ['背景短条影由密到疏，实物上没有条纹', '小面积直射光只投向背板，主体用侧前方柔光'],
  ['两道水平光带从实物外侧掠过', '横向条形柔光从低处映入，顶部保持柔和暗调'],
  ['背景只在一角有浅浅的起伏纹理', '贴着实物表面掠射，微弱正面光照清已有细节'],
  ['背景留一块边界模糊的方形光区', '方窗散射逆光，靠近镜头的一侧用白卡提亮'],
  ['背景整体高明度，向一角缓慢渐暗', '宽幅天光从正上方落下，侧面吸光，在亮底上留下深色外沿'],
  ['背景两束光交叉成菱形亮区', '交叉窄光只照背景，实物用高侧光保留层次'],
  ['低亮度背景中粗粒哑面逐渐过渡到干净暗面', '局部聚光落在真实纹路上，向外自然衰减，暗部保留细节'],
  ['背景两条宽弧错开，内亮外暗', '左右柔光一强一弱，沿真实曲面过渡，避免过曝'],
] as const;

// Read by the preview label and the renderer. Each column keeps one V5
// key light, each row keeps one V5 focus treatment. The remaining space
// may show a different falloff without making the photograph wider.
const detailBackdrops = [
  ['暗底弧光', '低亮暗底只露一段柔和的弧形亮边'],
  ['亮底留白', '浅亮底从上缘向下缓慢过渡到乳白'],
  ['斜影切面', '宽影斜切中灰底，影子两端虚化'],
  ['明暗对角', '明暗对角分布，近角明亮，另一角逐渐沉入暗部'],
  ['暗底细缝', '深色底有一条纤细纵向亮缝，两侧迅速变暗'],
  ['高调扇光', '亮底在画角展开扇形柔光，越往外越明亮'],
  ['窄影交错', '中灰底上两条错开的窄影随远近由实转虚'],
  ['竖向渐暗', '明亮窄边沿画边纵向延伸，朝画面内侧柔和变暗'],
  ['暗底柔斑', '深暗底一角微亮，留出虚焦光斑的一小段圆弧'],
  ['浅底横光', '浅底中央透出一线横向柔光，上下保持高调'],
  ['横影分层', '中灰底有两道横向软影，上细下宽'],
  ['上暗下明', '上缘深暗，底部透入一道向上渐淡的柔光'],
  ['暗底横线', '暗底压低，画角掠过一束短而窄的水平侧光'],
  ['亮底柔边', '明亮净底靠一边渐成浅灰，留一圈柔和暗边'],
  ['竖影分区', '中灰底两道纵向明暗区宽窄不同，边界柔和'],
  ['边角聚光', '角落局部亮起，亮度向四周平缓衰减，边缘暗下来'],
] as const;

// The chosen area changes with paid history, even when the environment
// repeats. Keep the light pattern distinct and take the hue from this item.
const detailTones = {
  warm: ['杏白', '深棕', '琥珀', '赤陶'],
  cool: ['冰蓝', '深靛蓝', '湖青', '钴蓝'],
  green: ['浅芽绿', '松墨绿', '青绿', '苔绿'],
  violet: ['淡藤紫', '深墨紫', '蓝紫', '葡萄紫'],
  neutral: ['银白', '墨黑', '雾蓝', '深海蓝'],
} as const;
const detailPatterns = {
  upper: [
    ['亮底弧光', '一弯柔光沿端部轮廓散开'],
    ['扇形高光', '扇形柔光从画角向外展开'],
    ['白色横光', '宽幅白光横过端部外的空隙'],
    ['透光亮底', '通透亮底上有一小片朦胧圆影'],
  ],
  lower: [
    ['暗底侧光', '一束细窄的侧光从端部附近掠过'],
    ['渐隐暗底', '柔光从近处向画外渐渐隐没'],
    ['暗底阶光', '两级柔和的明暗过渡平行错开'],
    ['暗底光斑', '远处只露一小块虚焦的亮斑'],
  ],
  middle: [
    ['渐变色带', '窄色带从上至下渐变'],
    ['交叠色带', '两个窄色块在一角重叠'],
    ['水平层次', '两条横向色带一宽一窄'],
    ['竖向渐变', '沿外缘带出纵向渐隐的亮边'],
  ],
  edge: [
    ['斜分色面', '两块净色斜向相接'],
    ['弧形色面', '大幅弧形色块切入留白'],
    ['垂直切面', '两块色面竖直相接，一边明亮一边深沉'],
    ['转角色面', '一片直角色块从画角伸入'],
  ],
} as const;

const edgeGradients = [
  ['斜向渐暗', '斜向渐暗到远处'],
  ['弧形柔光', '从画角散开一弯柔光'],
  ['纵向渐亮', '沿画幅纵向缓慢变亮'],
  ['侧缘柔光', '靠近轮廓处略亮，向外柔和渐隐'],
] as const;

function detailSet(shot: ShotDesign | undefined, environment: number) {
  const area = studyArea(shot) ?? 'edge';
  const [light, dark, accent, solid] = detailTones[shot?.photo?.tone ?? 'neutral'];
  const edge = shot?.styling?.version === 20 && area === 'edge';
  const base = {
    upper: light + '亮底',
    lower: dark + '哑光底',
    middle: accent + '和' + light + '的渐变底',
    edge: edge ? solid + '单色柔渐变底' : solid + '与' + light + '拼色底',
  }[area];
  const [name, pattern] = (edge ? edgeGradients : detailPatterns[area])[Math.floor(environment / 4)]!;
  const side = ['左上', '右上', '右侧', '左侧'][environment % 4]!;
  return {
    name: '局部 · ' + name + ' · ' + side + '光',
    scene: base + '，' + pattern + '。底色只在轮廓外，边缘与背景明暗分离',
    lighting: '从' + side + '打低角度中性掠光，细小起伏和邻接结构同时清晰，保持原色',
  };
}

export function studioDetail(shot: ShotDesign, keepLight = false) {
  const current = shot.styling?.version === 6;
  const backdropOnly = isAutoStudy(shot.styling?.version);
  if ((current || backdropOnly) && keepLight)
    return {
      scene: '遵守指定照明，仅呈现实拍可辨的局部与相邻关系，不为取景补画任何部件或标识',
      lighting: '',
    };
  if (isFramedStudy(shot.styling?.version)) return detailSet(shot, shot.environment);
  const [base, lighting] = current
    ? closeSets[shot.environment]!
    : closeLights[shot.environment % closeLights.length]!;
  const backdrop = backdropOnly
    ? '仅在实物轮廓外已有的背景中，' +
      detailBackdrops[shot.environment]![1] +
      '。光影不投到实物，不加道具。没有空隙时省略背景，不拉远镜头'
    : base;
  const palette = shot.photo && coverColors[shot.photo.tone];
  const index =
    current || backdropOnly ? shot.environment + Math.floor(shot.environment / 4) : shot.environment;
  const accent = palette ? '。背景明暗层次参考' + palette[index % palette.length] + '，实物保持原色' : '';
  return {
    scene: backdrop + accent + '。只呈现实拍可辨的局部与相邻关系，不为取景补画任何部件或标识',
    lighting,
  };
}

function coverScene(shot: ShotDesign, graphic: boolean) {
  const version = shot.styling?.version ?? 0;
  const wide = version === 5 && shot.staging?.kind === 'context';
  if (version < 4 || !shot.photo || graphic || (!wide && shot.staging?.kind !== 'signature')) return;
  const colors = coverColors[shot.photo.tone];
  return (
    (wide ? '前后层次分明，给完整实物留出独立的中景位置。' : '') +
    coverDepth[shot.environment] +
    '。后景和承托面分别取' +
    colors[shot.environment % colors.length] +
    '，只改变布景，商品保留实拍本色。让上述空间分界清晰可见，避开商品轮廓'
  );
}

export function studioArt(shot: ShotDesign, graphic: boolean) {
  const style = shot.styling!;
  const [, space, projection, surface] = spaces[shot.environment]!;
  const subject = shot.sideRest
    ? '按原片中鞋侧的着地关系陈列，方向和数量遵循选品'
    : style.version >= 2 && style.subject === 'footwear'
      ? '保留实拍中鞋面、鞋带与边缘的相对位置和磨损，按选定朝向和数量陈列，不展现未拍到的底纹'
      : purposes[style.subject];
  if (isNightEdition(style.version)) {
    const set = nightSet(shot.environment);
    return { ...set, scene: set.scene + '。' + subject };
  }
  if (style.version === 13 && shot.photo) {
    const colors = coverColors[shot.photo.tone];
    if (style.sceneLight) {
      const [, background, floor, main] = sideStudy(shot.environment);
      return {
        name: studioName(shot.environment, style, shot),
        scene: background + colors[shot.environment % colors.length] + '，颜色只施于背景。' + subject,
        surface: floor,
        lighting: main + '，只在真实着地点留一小片柔和的短接触影',
      };
    }
    const arc = !shot.sideRest && shot.environment % 2;
    return {
      name: studioName(shot.environment, style, shot),
      scene:
        (arc ? '一整片无缝背景形成宽弧形亮区，渐暗到远端' : '斜向明暗分界横贯整片背景，实物完整落在亮区') +
        '。用' +
        colors[shot.environment % colors.length] +
        '分出明暗层次，颜色只施于背景。' +
        subject,
      surface: arc
        ? '连续弯向远处的细磨砂地面，四边无台沿和接缝'
        : '无边界的平滑哑面地面，延伸到画幅以外，地平线不可见',
      lighting: '低角度斜侧光形成一道清晰的长投影，近处少量补光分开各部件，保留实物原色',
    };
  }
  if (isFramedStudy(style.version)) return { surface, ...detailSet(shot, shot.environment) };
  if (style.version === 8)
    return { name: studioName(shot.environment, style), surface, ...studioDetail(shot) };
  if ((style.version === 7 || usesRoomSeries(style.version)) && shot.photo && !graphic)
    return roomArt(shot, coverColors[shot.photo.tone], subject, looks[style.look][1]);
  const set = coverScene(shot, graphic);
  const foreground =
    !set && style.version >= 2 && (graphic || shot.staging?.kind !== 'graphic')
      ? paletteStage(shot, graphic)
      : '';
  return {
    name: studioName(shot.environment, style),
    scene: foreground + (graphic ? '承托面铺满画面，表面呈现' + projection : (set ?? space)) + '。' + subject,
    surface:
      style.version >= 3 && graphic && style.look === 'precise'
        ? '低反光的细磨砂平面，暗部与物件之间有一圈清晰轮廓光'
        : surface,
    lighting: style.sceneLight
      ? studioLights[shot.environment]! +
        (shot.staging?.kind === 'context'
          ? '，保留前后景层次，实物侧边保持接地'
          : '，落影从实际接触处延伸，侧面纹理清楚')
      : looks[style.look][1],
  };
}
