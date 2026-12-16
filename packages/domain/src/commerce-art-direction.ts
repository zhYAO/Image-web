import { hasStaging, photography } from './commerce-photography';
import type { COMMERCE_TEMPLATES } from './commerce-templates';
import type { CommerceBrief, CommerceSlot } from './commerce';

// Describe the shot, not the type. A template sets the finish; copy and
// placement are decided separately so the same role also works text-free.
const directions: Record<string, string> = {
  海报封面: '用一个具体瞬间或视觉意象讲清主题。缩成手机信息流小图仍一眼看到视觉焦点。画面铺满，不画封面样机、平台界面或互动数字。',
  内容卡片: '按本页内容选一个和封面不同的局部或场景，沿用系列的用色与肌理，主题明确，信息少时扩大留白，不重复封面。',
  商品主图: '纯白无缝背景，完整轮廓居中，接触阴影轻而真实，边缘干净，准确比例。无道具、拼贴或边框。',
  产品展示: '画册主跨页。保持商品最有辨识度的一侧朝向镜头，视点接近底面，轮廓完整，接触面与投影连成斜线。用一个大形体占据画面重心，不做九宫格。',
  核心卖点: '一个画面只讲一个有依据的特点。先看完整实物，再看能证明该特点的局部，大小反差建立信息层级，不堆卖点卡。',
  功能介绍: '在一次准确的使用动作中展示对应部位和接触关系，焦点留在起作用的可见结构，不画想象的原理图。',
  材质细节: '微距摄影。让一处真实材质交界斜贯画面，结构边缘清晰，焦外平滑衰减。只呈现原图可验证的纹理和连接方式，不画剖面。',
  使用场景: '真实使用环境的中景，借自然遮挡交代空间，商品在中景最清晰，远景留下地点线索，物体尺度、接触关系可信。',
  商品说明: '目录式信息模块。用整体视图与有依据的局部对齐，保留充足间距。仅有明确数据时画尺寸线，信息不足时省略相应模块。',
  详情首屏: '新品发布主视觉。把轮廓拍成有辨识度的大形体，形成一个干净视觉重心。用明暗和尺度制造纵深，完整展示商品，无按钮和网页框。',
  种草封面: '现场记录的近景，商品约占画面六成。借真实尺度、长短错落的影子和一点生活痕迹，让人看出商品与环境的关系。',
  生活场景: '退到能看出地点的中远景，借一道门框、建筑边线或光影带出空间。主角自然处于使用状态，动作与环境有关，保留生活痕迹。',
  细节说明: '换成近距离观察，放大一个实物可见细节，让它与邻近结构同框。光沿纹理扫过，清楚交代尺度与触感。',
  风格创作: '保留实际主体，按风格图安排画面节奏与空间关系。',
  模特展示: '时装型录实拍。一位成年模特自然转移重心，双肩稍错开，手部避开关键结构。服装自然穿着，饰品准确佩戴，其他商品按用途使用。肤色、皮肤肌理与布料垂坠真实，商品清楚，不拍空镜。',
};

const aliases: Record<string, string> = {
  白底商品图: '商品主图', 白底主图: '商品主图', 品牌首屏: '详情首屏', 规格参数: '商品说明',
  尺寸说明: '商品说明', 结构拆解: '材质细节', 使用步骤: '商品说明', 适用人群: '使用场景',
  对比展示: '商品说明', 包装内容: '商品说明', 品牌故事: '详情首屏', 常见问题: '商品说明',
  购买提示: '商品说明', 卖点延展: '核心卖点', 场景延展: '使用场景',
  配色与外观: '产品展示', 使用场景图: '使用场景', 材质特写: '材质细节', 使用效果图: '生活场景',
};

type Template = typeof COMMERCE_TEMPLATES[number];

function shotRole(slot: CommerceSlot, template: Template) {
  if (slot.category === 'white') return '商品主图';
  const role = slot.module ?? slot.role;
  if (role === '商品主图' && !slot.category && !['white-main', 'soft-studio'].includes(template.id)) {
    return template.visual.previewRole;
  }
  return aliases[role] ?? role;
}

// Each image is an independent request. Use the ordinal within its role;
// reordering unrelated shots or swapping desktop/mobile must not change it.
function alternateAngle(slot: CommerceSlot, slots: readonly CommerceSlot[], role: string) {
  if (slot.instruction || slot.module || role === '内容卡片') return '';
  const siblings = slots.filter(other => other.role === slot.role && other.category === slot.category);
  const index = siblings.findIndex(other => other.id === slot.id);
  if (index < 1) return '';
  const angles = ['平视，沿轮廓长边构图', '斜上方俯视，利用投影拉开纵深', '略低视点，突出原图可见的侧面层次'];
  const focus = role === '核心卖点' ? `优先表现已确认卖点中的第${index + 1}项，资料不足则仅展示可见外观。` : '';
  return `${focus}本张采用${angles[(index - 1) % angles.length]}，仅在原图可确认的角度内变化，保持原物朝向。`;
}

function finish(role: string, template: Template) {
  const { id, visual } = template;
  // A single shared template can span a white listing photo, a real scene
  // and a detail in one plan. Keep its styling, never its incompatible set.
  if (role === '商品主图') return '';
  if (id === 'white-main') return '干净中性的影调，白色高光保留层次。';
  if (role === '内容卡片' && id === 'xhs-fresh') {
    return '生活杂志内页。用一处带有晴朗高光、微凉阴影的实景小图呼应本段内容，沿用封面的自然日光和一小块鲜明环境色。';
  }
  if (role === '使用场景' && ['soft-studio', 'detail-hero', 'selling-point', 'spec-layout'].includes(id)) {
    return '将棚拍的色温和光向延续到实景，用现场的墙面、地面和阴影组织大色块。';
  }
  return visual.image;
}

export function directShot(brief: CommerceBrief, slot: CommerceSlot, template: Template, slots: readonly CommerceSlot[]) {
  const role = shotRole(slot, template);
  const direction = directions[role] ?? '按本张用途完成画面，明确一个视觉重心，保留连续空间。';
  if (brief.cloneMode && !brief.productReferenceIds.length) {
    return '沿用本张参考中的实物和原始氛围，不添加其他商品。';
  }
  const style = slot.referenceIds.some(id => brief.styleReferenceIds.includes(id));
  if (style && role !== '商品主图') {
    return direction + '从风格参考读取留白节奏、色温、明暗关系、镜头和光向。沿用其视觉语言，不复制参考中的商品、文字、标志或水印。';
  }

  const poster = role === '海报封面' || role === '内容卡片';
  const social = ['种草封面', '生活场景', '细节说明'].includes(role);
  const realMoment = role === '种草封面' || role === '生活场景' ||
    (role === '海报封面' && template.id === 'xhs-fresh');
  const shot = slot.instruction || template.id === 'handheld' ? 'studio'
    : realMoment ? 'life' : role === '使用场景' ? 'still' : 'studio';
  return [
    direction,
    !hasStaging(brief) && alternateAngle(slot, slots, role),
    finish(role, template),
    role !== '商品主图' && !poster && !brief.visualStrategy &&
      '系列固定用光方向和色温，取商品最有辨识度的颜色作小面积呼应，环境控制在两种主色内。',
    brief.contentMode !== 'content' && (!poster || realMoment) && photography(brief, shot),
    (social || poster) && '不放无关的绿植、咖啡杯或装饰性摆件，不画社交界面、点赞数或假评价。',
  ].filter(Boolean).join('');
}
