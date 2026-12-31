import type { ShotDesign } from './commerce-direction';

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
export function roomName(environment: number) {
  return rooms[environment]![0];
}

const wideLights = [
  '从远端透入大面积逆光，正面柔和补光，暗部可读',
  '上方天光照亮中段，近处压暗，远处保留空气感',
  '斜后方的窄光勾出边缘，正面漫反射呈现结构',
  '明暗区沿纵深交替，实物处在连续的亮区内',
];

export function roomArt(shot: ShotDesign, colors: readonly string[], subject: string, light: string) {
  const look = shot.styling!.look;
  const i = shot.environment;
  const [name, close, wide, surface] = rooms[i]!;
  const axis = shot.staging?.axis;
  const clearance =
    axis === 'horizontal'
      ? '两端留空，接地线连续'
      : axis === 'vertical'
        ? '竖向轮廓两侧留出干净光区'
        : '轮廓四周留出透气的边界';
  const distant = shot.staging?.kind === 'context';
  const balance = shot.staging?.kind === 'balance';
  const set = distant
    ? wide + '。商品在中景，前景只占画角，不遮挡实物。近大远小的尺度和透视连续'
    : balance
      ? '只取' + name + '的光影，实物与大片净空分居两侧，明暗分界沿外轮廓经过，空白侧没有实体陈设'
      : close;
  return {
    name,
    scene:
      set +
      '。' +
      clearance +
      '。布景用' +
      colors[(i + lightShift[look]) % colors.length] +
      '，实物保持本色，接触阴影从实际着地点生根。' +
      subject,
    surface,
    lighting: distant
      ? wideLights[(i + lightShift[look]) % wideLights.length]!
      : balance
        ? '一条侧逆光分离真实边缘，正面保留可见色块和标识，不拍成黑色剪影'
        : light,
  };
}
