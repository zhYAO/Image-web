import { usesRoomSeries, usesStagedCover, type ShotDesign } from './commerce-direction';

type Look = NonNullable<ShotDesign['styling']>['look'];

// A frozen environment number describes a physical set. Close and wide
// views have different sight lines, even if the same number is reused.
const rooms = [
  [
    '织帘天窗',
    '密褶亚麻帘的一道开口透光，纤维清晰',
    '透过近侧帘边看向天窗下的中岛，远端织帘逐层淡出',
    '织纹平面',
  ],
  [
    '庭院树影',
    '粗灰泥墙上疏密不一的枝叶影停在商品以外',
    '近处院墙开口框住通透的石廊，远处墙面树影斑驳',
    '磨平的石板',
  ],
  [
    '镜面折角',
    '两片拉丝金属形成折角，反射宽窄不一的光带',
    '从近处金属斜面望向明亮中庭，远端百叶逐渐变密',
    '细拉丝哑面',
  ],
  [
    '弧面纸景',
    '一张弯折的厚纸从画面一侧卷向后方，卷边截光',
    '近处露出纸面切边，穿过层层错开的圆孔可见远端亮面',
    '哑光纸面',
  ],
  [
    '磨砂透光',
    '半透明的磨砂隔断后浮现大块柔边色影',
    '近处半透明立面只挡住边角，中段清透，后墙被玻璃折射分层',
    '细磨砂面',
  ],
  [
    '木格长廊',
    '斜开的木格板有清晰端面和疏密阴影',
    '木梁从画面上缘退向远处，廊下开阔，尽头透出一线天光',
    '细木纹平面',
  ],
  [
    '绒幕聚光',
    '深色绒幕吸光，椭圆聚光沿着褶皱渐隐',
    '从暗处侧幕看向舞台中央的亮区，后方高处悬垂的绒幕没入暗部',
    '哑光细绒面',
  ],
  [
    '瓷砖错层',
    '小片素釉砖的细灰缝在转角处改变走向',
    '近处一阶瓷砖的断面可见，后方阶梯渐次升起，砖缝随距离收窄',
    '平整的无图案瓷面',
  ],
  [
    '凿面岩壁',
    '粗粒岩壁被掠光照出凹凸，实物边缘保持干净',
    '两侧近处岩壁让出一段开阔平台，远处的岩层在侧光下依次退后',
    '磨平岩面',
  ],
  [
    '百叶斜光',
    '一道斜入的窗光在墙上形成几条清晰的平行阴影',
    '近景是深色窗框一角，斜向窗影穿过室内地面，尽头有明亮高窗',
    '细腻水磨石面',
  ],
  [
    '漫射弧厅',
    '连续曲面向后弯曲，凹处出现窄暗带',
    '近景弧形边界沿两侧包入宽阔圆厅，远处顶光落到弧墙底部',
    '无接缝的缎光面',
  ],
  [
    '桁架光井',
    '宽窄交替的三角投影落在深灰板面',
    '近处钢梁斜入画角，通高的中空展厅在远端露出菱形天窗',
    '细纹金属板',
  ],
  [
    '半透纱屏',
    '两层纱幕斜向交叠，明暗如水彩渐变',
    '透过散焦的纱幕一角，中段清晰，深处斜排纱屏依次透光',
    '无光涂层平面',
  ],
  [
    '砂墙圆窗',
    '砂色墙上露出圆形窗口的一段厚边，内侧一明一暗',
    '近处矮墙引向庭院，远处完整圆窗露出天色，窗口避开商品',
    '浅砂纹石面',
  ],
  [
    '水光映墙',
    '墙面上波动的折光在实物后方渐淡，商品表面干燥',
    '前方干燥岸沿通向临水平台，远端水面反光映在高墙上',
    '干燥石面',
  ],
  [
    '折板展厅',
    '宽大双色折板的尖角伸出画边，接缝与主体错开',
    '近侧折板的暗面框出明亮通道，后方几道折墙错开形成纵深',
    '细纹板面',
  ],
] as const;

const lightShift: Record<Look, number> = {
  neutral: 0,
  diffuse: 0,
  precise: 2,
  contrast: 1,
  natural: 1,
  warm: 1,
  edge: 2,
};

// The planner already takes the photo and competing drafts into account.
// A second per-photo permutation would alias distinct reservations.
export function roomName(environment: number, series = false, physical = false) {
  if (physical) return physicalSets[environment]!.name;
  return series ? sets[environment]![1][0] : rooms[environment]![0];
}

const wideLights = [
  '从远端透入大面积逆光，正面柔和补光，暗部可读',
  '上方天光照亮中段，近处压暗，远处保留空气感',
  '斜后方的窄光勾出边缘，正面漫反射呈现结构',
  '明暗区沿纵深交替，实物处在连续的亮区内',
];

// These group IDs are shared with existing scene reservations. Keep their
// order fixed. The physical sets now match the families used by sequenceOf
// and by concurrent draft allocation, without remapping paid environment IDs.
type SetPieces = readonly [name: string, close: string, wide: string, surface: string];
// The last field gives a V10 cover a physical landmark. Colour or shadow
// alone tended to collapse different sets into the same table and wall.
const sets: readonly [family: string, pieces: SetPieces, alternate: string, landmark: string][] = [
  [
    'graphic',
    [
      '压纹纸带',
      '两段宽纸带在画角相互错开，大色块衬出轮廓',
      '长幅色纸形成错落的门形切口，内外两层纸面明度分开，切口不穿过实物',
      '素色压纹纸面',
    ],
    '厚实哑光卡纸',
    '宽大的压纹纸带从画角拱起再落下，能看清拱洞、切边和落在底纸上的影子',
  ],
  [
    'graphic',
    [
      '叶影丝网',
      '叶脉放大成稀疏的平面投影，光斑只落在背景',
      '侧边丝网投出前后两层叶影，远处为平整的大色面，实物所在区域干净明亮',
      '低光泽丝印板',
    ],
    '细砂涂层板面',
    '斜放的透光丝网框占据画角，细网面后有清楚的大幅叶脉投影',
  ],
  [
    'studio',
    rooms[2],
    '深色磨砂金属面',
    '两块拉丝金属屏折成立角，清楚分出窄亮面和宽暗面，金属只反光不映出商品副本',
  ],
  [
    'outdoor',
    [
      '海岸岩台',
      '一条干燥的浅色岩脊横向入画，后景仅留淡淡海色',
      '开阔海岸有细窄海平线，实物落在干燥的平坦石面，水面与浪花留在远处',
      '浅色细砂岩',
    ],
    '湿润海色映在干燥的板岩上',
    '不规则的粗粒岩台断面进入近景，侧边露出海面与细窄的水平天际线',
  ],
  [
    'city',
    [
      '玻璃街廊',
      '冷暖玻璃反光沿一侧分层，在轮廓外结束',
      '步行廊道远端有错位的城市天际线和玻璃幕墙反光，无人无招牌',
      '浅灰人造石面',
    ],
    '低反射银灰板',
    '透过错位的两层半透明玻璃看到城市楼群的剪影，近处玻璃侧边折射成两条平行色线',
  ],
  [
    'indoor',
    rooms[5],
    '平整原木长板',
    '一侧立有一排厚木格栅，木条端面、木纹与透光缝清晰可辨，格栅向纵深延伸，斜阳穿过缝隙',
  ],
  [
    'studio',
    rooms[6],
    '深哑光漆面',
    '厚绒舞台侧幕自然垂落，深褶吸光，单束聚光照亮实物脚下圆形台面的一段弧边',
  ],
  [
    'outdoor',
    [
      '暖陶庭院',
      '弧线陶墙留出干净的受光面，墙体粗糙颗粒只在远侧',
      '日照庭院里一列矮墙在远处留出通往天空的缺口，墙影形成明确的斜面',
      '陶土素坯面',
    ],
    '亚光素釉砖面',
    '暖陶土庭院的半圆拱门露出厚实内壁，门洞外能看到日光和一角天空',
  ],
  [
    'stadium',
    [
      '环形看台',
      '一条弧形标线从画边掠过，远端是虚化的看台色带',
      '远处露出空旷运动场的弧形阶梯，侧面一条跑道线从画外引向远端，不穿过实物，无字无标志',
      '平整细粒橡胶面',
    ],
    '细腻防滑漆面',
    '环形看台的弧形台阶逐圈上升，前景一条无字跑道弯线从画角引向看台',
  ],
  [
    'outdoor',
    [
      '林间木栈',
      '树冠投影在远处化作深浅相间的自然色块，主体独立受光',
      '清晨林间有一段浅木栈道，远处树干和薄雾层次分明，枝叶只在画面边缘',
      '干净的木质平台',
    ],
    '磨平的石板',
    '能看清木栈道错落的板缝，后方几株树干从薄雾中透出，树冠在近处留下斑驳日光',
  ],
  [
    'city',
    [
      '拱桥白昼',
      '桥拱弧影沿另一侧抬起，商品背后亮面连贯',
      '浅灰色城市拱桥连续跨过远处河面，水平桥面与商品轮廓错开，远景不过曝',
      '浅灰水磨石面',
    ],
    '光洁的浅色石材',
    '一段浅色石拱桥连跨河面，桥洞与倒影在后方连成椭圆，桥身不穿过实物轮廓',
  ],
  [
    'indoor',
    rooms[11],
    '浅色细纹混凝土面',
    '工业展厅顶部的三角桁架和一扇明亮的天窗清晰入画，梁的投影斜落在后方地面',
  ],
  [
    'studio',
    rooms[12],
    '细哑光柔白台面',
    '两层半透明的薄纱从一侧斜垂入画，清晰可见纱边、布纹和纱后透入的窗光',
  ],
  ['graphic', rooms[3], '细颗粒艺术纸面', '弯曲的厚卡纸向内卷出一个立体圆筒，圆洞和层叠纸边投下两道弧形阴影'],
  [
    'indoor',
    [
      '水光映墙',
      '低饱和水纹反光只落在墙面，实物没有溅水',
      '室内水庭的一角，波光映在后方整面墙上，前景为干燥的水平陈列面',
      '哑光陶瓷台面',
    ],
    '浅色抛磨石面',
    '远处浅水庭院在侧墙上投出弯曲的水纹光斑，近处是干燥的石台，实物不沾水',
  ],
  [
    'city',
    [
      '折线建筑',
      '金属折线在背景一侧形成利落的窄亮边',
      '城市广场错位的金属立面映出一角天空，竖线笔直，入口和建筑边缘让开主体',
      '细拉丝铝面',
    ],
    '微灰磨光石面',
    '高低错落的折板金属建筑形成两道锐利的折角，斜面映出一角天空，边缘有细亮反射',
  ],
];
export const sceneFamilies = sets.map(([group]) => group);

// Same physical families and stable numbering as sets. Each low-key
// location has its own silhouette, dry support and source of light. Edge
// hues come from the input photo, never from a preset color combination.
const nightSets: [string, string, string, string][] = [
  [
    '折纸脊线',
    '宽幅压纹厚纸折成一高一低的山脊，折线横贯暗色后景',
    '炭灰粗纤维纸面',
    '左上硬光擦亮两道纸脊，折面投下三角阴影',
  ],
  [
    '夜叶剪影',
    '两层绷紧的半透丝网上有大小相间的宽叶剪影，叶缘错开',
    '木炭色织物平面',
    '从丝网背后透光，远层叶影柔化，近层清晰',
  ],
  [
    '银幕折角',
    '两块拉丝金属屏折成立角，窄面亮，宽面暗，金属没有镜像',
    '细磨砂锡灰金属面',
    '从右侧以窄缝光横扫拉丝纹，在折角截断',
  ],
  [
    '月下岩岸',
    '粗糙岩层断口横贯前景，岩外是开阔海湾和细长的水平天际线',
    '干燥平整的玄武岩',
    '云隙月光只在远海拉出断续碎光，近处柔光提亮岩纹',
  ],
  [
    '高窗夜城',
    '高处弧形观景窗外能辨认远近错落的摩天楼，窗内无倒影',
    '哑光灰石窗台',
    '远楼点状灯火虚化，窗顶反射一条横向柔光',
  ],
  [
    '暗木书廊',
    '空的深胡桃木书格向远处层层退去，后方露出弧形楼梯',
    '深胡桃木细纹台面',
    '层板下藏光形成远小近大的暖色横格，前景中性受光',
  ],
  [
    '黑陶圆壁',
    '一整面弯曲的黑陶墙，凹入的圆形壁龛偏向一角，边缘有厚度',
    '细砂黑陶台面',
    '一束偏轴顶光在龛内留下上暗下亮的月牙',
  ],
  [
    '夜幕陶院',
    '陶土庭院的厚拱门透出一小块暮空，门边保留手抹泥纹',
    '平坦无光的深陶砖',
    '地灯向上掠过拱脚，弧形内壁渐暗',
  ],
  [
    '暮色看台',
    '远处空看台呈阶梯弧线，一条无字跑道线停在画角',
    '暗色细颗粒橡胶面',
    '侧后场灯穿过看台栏杆，留下渐密的短斜影',
  ],
  [
    '雾林栈道',
    '夜雾里近粗远细的树干分层可见，木栈道向林中收窄',
    '干燥平直的旧木板',
    '高处月光在薄雾中分成几束宽幅斜光，树下保持幽暗',
  ],
  [
    '夜航桥洞',
    '石拱桥横跨远处的河道，桥孔与水中倒影围出一个圆',
    '干燥细凿河岸石面',
    '桥上小灯沿弧线排列，河面映出零碎竖光',
  ],
  [
    '桁架暗厅',
    '空旷高厅中三角桁架连续缩小，尽头高窗仅露一角',
    '抹平的深灰混凝土面',
    '一块高窗斜光把桁架交叉投影落在远墙',
  ],
  [
    '薄纱暗幕',
    '两层半透明纱幕悬成不对称的下垂弧线，能分辨布纹和纱边',
    '炭黑细绒面',
    '大面柔光从纱后漫射，褶皱从亮到暗逐层叠加',
  ],
  [
    '纸筒弧影',
    '厚卡纸卷成横卧的空心圆筒，卷口在画面边角露出两圈纸边',
    '深灰磨砂卡纸面',
    '小面积侧光将卷口的双弧影投在纸面后部',
  ],
  [
    '水纹暗室',
    '室内水庭隔着一道矮石墙，墙面显示疏密的波纹反光，前景干燥',
    '平整干燥的深色板岩',
    '水面反射把不规则网状光纹送上远墙，近处光线稳定',
  ],
  [
    '折面天际',
    '建筑屋顶望向锯齿形金属外墙，几组斜面在夜空前错落交叠',
    '哑面水磨石',
    '屋檐下的间接照明在远墙切出两道锐角亮面',
  ],
];

export function nightSet(environment: number) {
  const [name, scene, surface, lighting] = nightSets[environment]!;
  return { name, scene, surface, lighting };
}

const coverSurfaces: Partial<Record<number, string>> = {
  4: '透光磨砂玻璃平面，下方能看见淡淡窗框线条',
  5: '深色细木纹长板',
  9: '与栈道连为一体的浅色木板，木纹和板缝清晰，不设石台',
  10: '临水处的浅青釉面条砖',
  11: '低光泽清水混凝土地面',
  14: '水庭边缘的深色陶瓷面',
};

// Each reservation must read as a different location at thumbnail size.
// Keep the sold numbers and families. Wide shots need a real junction and
// depth cue, while a negative-space shot only uses the edge by the subject.
const locations: readonly [wide: string, edge: string][] = [
  [
    '厚纸拱带一端落在底纸，另一端从远处穿回，拱洞里看见第二层色纸，切边有窄投影',
    '拱形纸带的切边和月牙形投影',
  ],
  [
    '斜立的矩形丝网框露出包边和细网格，后方大幅叶脉投影越过框边，框与墙之间有距离',
    '一角网框和横跨框沿的叶脉投影',
  ],
  [
    '两块整幅拉丝铝板折成立角，清楚露出竖直接缝和底面交点，一面大块柔亮，另一面暗，斜向金属高光只出现一次，表面不映出商品副本',
    '一亮一暗两片拉丝铝板交接的折线',
  ],
  [
    '粗糙岩壁的横断面向下落入远处海湾，窄海平线和一段白浪留在画角，实物落在干燥的砂岩平面',
    '岩层断口外一线海色',
  ],
  [
    '两片通透的街廊玻璃错开，边缘有折射，能透过近处玻璃看到远方楼群天际线，无字无人',
    '错位玻璃边缘折射的远楼轮廓',
  ],
  ['木格长廊沿一侧向远处收拢，近处看见木梁榫接和年轮，斜阳透过格栅落在木地板', '带年轮的方木端面和格栅投影'],
  [
    '厚绒侧幕从台口退开，舞台后方没入暗处，脚下椭圆光区被舞台前沿截断，深褶有清楚的绒毛质感',
    '厚绒幕褶皱与一段聚光弧边',
  ],
  ['陶土拱门的厚内壁一明一暗，门外有高亮天空，弧形门影落在质朴庭院的地面', '半个陶拱内壁和弧形门影'],
  [
    '跑道弯线从近处画角引向空旷运动场，环形看台的宽台阶从低到高退远，无数字无标志',
    '橡胶跑道的无字弯线和一角看台',
  ],
  ['有板缝的木栈道通向带雾树林，前景保留斑驳树影，远处树干浓淡错落', '木板接缝上的斑驳树影'],
  ['桥墩在后方立入河面，连续石桥拱洞与水中倒影合为椭圆，商品放在干燥的岸边', '河岸远处一孔石桥及其倒影'],
  ['通高天井上方三角钢桁架连接菱形天窗，清晰的梁影从远墙转折到地面', '桁架连接点和一块三角天光'],
  ['两层薄纱从高处斜垂至地，前层清晰的织纹和缝边透出后一层窗光，纱边让开商品', '透过斜垂薄纱缝边的一束窗光'],
  [
    '大块方形釉砖由墙面转到地面，错层处露出圆润釉边、凹入的细砖缝和一小块瓷面反光',
    '一角方形釉砖与凹入的十字接缝',
  ],
  ['低处水庭与干燥展面由狭长池沿分开，远墙上有清晰的曲线水纹反光，商品不沾水', '池沿上方弯曲的水纹反光'],
  [
    '红褐色砖墙错砌出阶梯状屋顶，内凹窗洞露出厚窗台和深色侧壁，屋顶外看到城市天空',
    '错砌砖墙的锯齿轮廓和内凹窗影',
  ],
];
const physicalSets = sets.map(([, [name, , , base], , landmark], i) => {
  const [wide, edge] = locations[i]!;
  const original = { name, wide, edge, landmark, surface: coverSurfaces[i] ?? base };
  if (i === 2) return { ...original, name: '拉丝铝折角', landmark: wide, surface: '低反光拉丝铝板' };
  if (i === 13) return { ...original, name: '错层釉砖', landmark: wide, surface: '浅色方形手工釉砖' };
  if (i === 15) return { ...original, name: '错砌砖楼', landmark: wide, surface: '平整细砂砖面' };
  return original;
});

// A real building or path belongs behind a product. Giving each location
// its own support keeps a wide shot from making a watch as big as a window.
const foregrounds: Readonly<Record<number, readonly [surface: string, background: string]>> = {
  3: ['薄层深蓝板岩的细颗粒面', '远处岩壁落入海湾，海平线和一小段白浪在侧面露出'],
  4: ['带青绿色磨边的雾面玻璃', '街廊两层玻璃错开，折射出远楼轮廓，无字无人'],
  5: ['完整的枣红漆木面', '远处木格长廊沿一侧收拢，榫接木梁上明暗相间'],
  7: ['赤陶素坯的浅粉砂面', '陶土拱门内壁一明一暗，庭院尽头露出一弯明亮天空'],
  8: ['炭蓝色细粒橡胶面', '运动场的白色跑道弯线引向后方看台，无数字无标志'],
  9: ['无拼缝的深胡桃木横断面', '窄木栈道穿过雾林，斑驳叶影落在远处的旧木板上'],
  10: ['淡青釉陶板的圆润边面', '隔着水面能看见拱桥和桥洞的椭圆倒影'],
  11: ['水平的细拉丝锡面', '高空桁架接入三角天窗，梁影只投在远墙'],
  14: ['深墨色的低反光瓷面', '下方水庭映出曲线水光，浅池与池沿在侧后方，商品不沾水'],
  15: ['带折边的深绿珐琅面', '隔窗远望，红砖建筑的阶梯形屋顶和内凹小窗退入城市天际线'],
};

// Indexed by the same physical room as locations. Compose each shot
// independently, including when the accepted cover is the only paid view.
const setLights: readonly [signature: string, context: string][] = [
  [
    '右上小面光贴着纸纹，拱带内侧留下薄月牙影，正面柔补',
    '透过纸拱的低亮背光区分两层色纸，切边细影清楚，实物由前上方照亮',
  ],
  [
    '从框后透射出清楚的叶脉轮廓，正面大柔光照亮素色丝印板，投影只在框内',
    '后方直射光将整片叶脉投到墙上，框与墙的距离使远处叶缘虚化，商品所在平面均匀明净',
  ],
  [
    '一道斜向亮带掠过受光铝板，正面大柔光压低眩光',
    '左板接天光、右板背光，拉丝纹间一道高光渐退，实物暗面仅作微弱反光补偿',
  ],
  [
    '低位海面反光提亮岩台后缘，侧向日光擦出岩粒，底部贴地',
    '阴天海湾的散射天光从上方铺开，岩壁深、浪花亮，投影短而浅',
  ],
  [
    '玻璃边折出一条亮线，隔窗柔光从侧后包住轮廓，前面中性补光',
    '天空从玻璃廊道尽头透入，远楼低反差，近处玻璃叠边加深，正面明度独立',
  ],
  [
    '低位阳光穿过格栅照亮木梁和相邻暗缝，实物在宽亮区内',
    '夕照只落在长廊远端，密集的格影随透视收窄，近景借木墙漫反射提亮',
  ],
  [
    '上方一束圆形聚光紧贴商品外缘，绒幕深暗，暗面留微光',
    '远处幕布吸光，台口截出椭圆光池，光池边缘渐暗，实物被柔化顶光笼住',
  ],
  [
    '亮天空从拱侧大面积反射入内壁，拱缘陡暗，实物由前面补光',
    '内庭处于开阔阴影，门外高亮，拱门的弧影留在远处陶土墙脚',
  ],
  [
    '清亮的午间直射光照出跑道细粒，短影落在底边后方',
    '看台层层受光，白色弯线在均匀的云层漫光下穿过远处，近处保留细小接触影',
  ],
  [
    '树梢间的日光斑只落在栈道远端，近处板缝和实物由林间散光照亮',
    '逆光穿过林间薄雾，树干层层变浅，斑驳树影停在画角，木栈道中心在淡青色的开阔阴影中',
  ],
  [
    '低角度水面反光照亮拱桥腹部，近岸用干净的顶侧光显出质感',
    '高处日光照亮石桥上半部，桥洞深暗、水面泛亮，前景岸沿在柔和背光下',
  ],
  [
    '高处天窗打出一段清楚的桁架棱影，侧下方柔光照亮商品暗面',
    '冷白天光从天井顶端直落，梁影在远墙转折，近处只留来自侧墙的宽反光',
  ],
  [
    '纱后的逆窗光透出两层织纹，商品前侧柔和提亮，底影边缘散开',
    '大窗将整片纱幕照透，远处亮白，垂落的缝边形成竖向灰阶，地面没有硬光界',
  ],
  [
    '高处方形柔光源在瓷釉上形成一块高光，砖缝保留暗线，阴影短',
    '正上方大面漫射，瓷砖接缝规整清楚，凹处稍暗，只有圆润釉边闪光，不投斜影',
  ],
  [
    '水面折光在远墙铺出细曲线，商品前方柔光，干燥落点清楚',
    '庭院反射天光柔和铺满地面，亮暗水波只映在池对面墙上，近处光线稳定',
  ],
  [
    '晴空侧光擦亮砖墙齿边，窗内压暗，正面由天空反光填充',
    '城市天空作为明亮背景，屋顶砖面背光，近处实物由开阔天光均匀照亮',
  ],
];

const negativeLights = [
  '侧逆光勾出实物一侧，留白处渐暗，正面柔和补光，不能形成剪影',
  '窄幅顶光只照亮肩部轮廓，暗部保留细节，净空侧只有均匀底色',
  '大面积侧光与负补光做明暗分区，清晰边缘投影避开净空处',
  '高调漫射光衬出轮廓，底缘有短而清楚的接触影，空白侧没有光斑',
];

const seriesLights = [
  ...wideLights,
  '高处天光沿背景渐淡，实物正面均匀明亮，接触影短而柔和',
  '远端偏暗，柔和轮廓光勾出实物与地面的边界，表面不过曝',
  '斜向亮区沿背景延伸，漫射光把实物从背景分离，纹理可辨',
  '背景从一边亮向另一边渐暗，实物用宽幅柔光控制反射',
];

export function roomArt(shot: ShotDesign, colors: readonly string[], subject: string, light: string) {
  const look = shot.styling!.look;
  const i = shot.environment;
  const series = usesRoomSeries(shot.styling!.version);
  const stagedCover = usesStagedCover(shot.styling!.version) && shot.staging?.kind === 'signature';
  const [, pieces, alternate, legacyLandmark] = sets[i]!;
  const [legacyName, close, legacyWide, base] = series ? pieces : rooms[i]!;
  const location = shot.styling!.version === 12 ? physicalSets[i] : undefined;
  const separated = !!location && shot.styling?.sceneLight === 2;
  const near = separated ? foregrounds[i] : undefined;
  const { name, wide, landmark } = location ?? {
    name: legacyName,
    wide: legacyWide,
    landmark: legacyLandmark,
  };
  // In practice unrelated locations converged on a grey stone plinth.
  // Ground a new cover on its own set. Keep the earlier material rotation
  // for secondary views and receipts already sold.
  const surface =
    near?.[0] ??
    (separated && i === 12 ? '无拼缝的浅灰蓝细纹亚麻布，平整紧绷' : undefined) ??
    location?.surface ??
    (stagedCover && shot.styling!.version === 11
      ? (coverSurfaces[i] ?? base)
      : series && (shot.surface + lightShift[look]) % 3 === 1
        ? alternate
        : base);
  const axis = shot.staging?.axis;
  const clearance =
    axis === 'horizontal'
      ? '两端留空，接地线连续'
      : axis === 'vertical'
        ? '竖向轮廓两侧留出干净光区'
        : '轮廓四周留出透气的边界';
  const distant = shot.staging?.kind === 'context';
  const balance = shot.staging?.kind === 'balance';
  const local = location && shot.styling?.sceneLight ? setLights[i] : undefined;
  const palette = (i + lightShift[look]) % colors.length;
  const backdrop = !local
    ? colors[palette]
    : distant
      ? '场地材料原色铺满前中景，只在远处小面积点入' + colors[(palette + 1) % colors.length]
      : colors[palette] + '区分背景主色与少量辅色，保留场地固有材质色';
  const set = near
    ? near[1] +
      (distant ? '。拉开前后景，建筑或景物退远缩小' : '。后景只在商品一侧占约四分之一画幅') +
      '。实物放在镜头前独立的前景承托面上，后缘从商品两侧露出，与远景清楚断开。焦点在商品上，后方略虚仍可辨认'
    : distant
      ? wide +
        (separated
          ? '。商品是清晰的前景，布景沿其轮廓外向后退，保持真实宽高比例'
          : series
            ? '。实物在清晰中景，前后景从其轮廓外延伸，利用远近层次交代尺度，保持真实宽高比例'
            : '。商品在中景，前景只占画角，不遮挡实物。近大远小的尺度和透视连续')
      : balance
        ? location
          ? location.edge + '只出现在商品同侧的边缘，保持实物轮廓清楚，对侧整片净空，只有均匀柔和的底色'
          : '只取' + name + '的光影，实物与大片净空分居两侧，明暗分界沿外轮廓经过，空白侧没有实体陈设'
        : stagedCover
          ? landmark +
            '。这处实景结构在商品旁占约四分之一画面，缩小仍可辨认，边缘和明暗层次清楚。留在轮廓外，不遮挡实物'
          : close;
  return {
    name,
    scene:
      set +
      '。' +
      (separated ? '商品按实际大小陈列，承托面的纹理与投影符合实物比例。' : '') +
      clearance +
      '。布景用' +
      backdrop +
      '，实物保持本色，接触阴影从实际着地点生根。' +
      ((stagedCover || location) && shot.styling!.subject === 'unknown'
        ? '布景与商品分开，只有原图的商品是主体，保留原有材质与所有可见部件'
        : subject),
    surface,
    lighting: local
      ? local[distant ? 1 : 0]
      : distant
        ? series
          ? seriesLights[(shot.light + lightShift[look]) % seriesLights.length]!
          : wideLights[(i + lightShift[look]) % wideLights.length]!
        : balance
          ? series
            ? negativeLights[(shot.light + lightShift[look]) % negativeLights.length]!
            : '一条侧逆光分离真实边缘，正面保留可见色块和标识，不拍成黑色剪影'
          : light,
  };
}
