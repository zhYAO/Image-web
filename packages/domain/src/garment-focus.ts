import type { ProductRegion } from './commerce-direction';

function fieldSide(box: ProductRegion, bounded = false) {
  if (bounded && box.x + box.w <= 0.5) return '左侧';
  if (bounded && box.x >= 0.5) return '右侧';
  const x = box.x + box.w / 2;
  return x < 0.42 ? '左侧' : x > 0.58 ? '右侧' : '中部';
}
export function garmentFocusLabel(box: ProductRegion) {
  const y = box.y + box.h / 2;
  return '画面' + fieldSide(box, true) + (y < 0.34 ? '偏上' : y > 0.66 ? '偏下' : '');
}

/** A reference coordinate is always from the viewer's perspective. A
 * wearer's left and the viewer's left on a front shot are opposite. */
export function detailDirections(
  box: ProductRegion | undefined,
  ordinal: number,
  instruction: string,
  version: number,
  linked: boolean,
) {
  const precise = version >= 9;
  const left = /(?:画面|原图|照片|图片|镜头|观看者)(?:的)?左(?:侧|边|半|方)|image[- ]left/iu.test(
    instruction,
  );
  const right = /(?:画面|原图|照片|图片|镜头|观看者)(?:的)?右(?:侧|边|半|方)|image[- ]right/iu.test(
    instruction,
  );
  const textSide = left === right ? undefined : left ? '左侧' : '右侧';
  const half = box && precise && (box.x + box.w <= 0.5 || box.x >= 0.5);
  const side = box ? fieldSide(box, precise) : textSide;
  if (!side) return { photo: '' };
  if (box && textSide && side !== '中部' && side !== textSide)
    return { photo: '', problem: '微距选区和本张指定的左右方向相反，请重新框选或修改拍摄要求。' };
  const pct = (x: number) => Math.round(x * 1000) / 10 + '%';
  const boundaries = box
    ? '第' +
      ordinal +
      '张实拍校正旋转后，以画面左上角为原点，横向' +
      pct(box.x) +
      '到' +
      pct(box.x + box.w) +
      '、纵向' +
      pct(box.y) +
      '到' +
      pct(box.y + box.h) +
      '。只重拍这一区域，选区中心的实物细节在成图中心。'
    : '';
  const opposite = side === '左侧' ? '右侧' : '左侧';
  if (box && precise) {
    const pocket =
      half &&
      /胸袋|袋盖|胸前口袋|\b(?:chest pocket|pocket flap)\b/iu.test(instruction) &&
      !/双|两|二|多个|成对|之间|\b(?:both|two|pair|between|pockets)\b/iu.test(instruction);
    const closeFlap =
      version >= 10 &&
      !linked &&
      pocket &&
      box.w <= 0.4 &&
      box.h <= 0.45 &&
      /袋盖|pocket flap/iu.test(instruction) &&
      !/领|门襟|中缝|中线|拉链|排扣|侧缝|旁边|之间|collar|placket|zipper|center seam/iu.test(instruction);
    const position = half
      ? '从观看者角度只取原画面' + side + '，画面中轴与' + opposite + '区域留在框外。'
      : '按画面' + side + '的实际选区取景，不因部件靠边而移动选区。';
    if (version >= 11 && !linked) {
      const scale = (n: number) => Math.round(10 / n) / 10;
      const center = '选区中心在原片横向' + pct(box.x + box.w / 2) + '、纵向' + pct(box.y + box.h / 2) + '。';
      return {
        photo:
          boundaries +
          position +
          center +
          '取景范围相对原片横向放大约' +
          scale(box.w) +
          '倍、竖向放大约' +
          scale(box.h) +
          '倍。倍率只表示范围，面料保持等比。' +
          (closeFlap
            ? version >= 12
              ? '微距镜头正对单个胸袋，袋盖两端靠近画幅两边。' +
                (side === '左侧' ? '右边停在' : '左边停在') +
                '袋边与衣身中线之间，只见少量相邻织物。另一边保留袋旁原有窄边，上边从袋盖上方的布面开始，下边以框内可见的袋身为止。原有斜边、袋角和袋盖扣件按原样保留，衣领和中线排扣完全在画面之外。'
              : '单个胸袋近摄，袋盖两端靠近画幅两边。以袋盖和扣位为准，原有斜边和切角逐一保留。画面内侧在袋边外一小段布面处结束，不越过相邻开合线。'
            : pocket
              ? '只拍选区内单个胸袋的可见部分，保留原有袋角。'
              : ''),
      };
    }
    return {
      photo:
        boundaries +
        position +
        '相对原片横向放大约' +
        Math.round(10 / box.w) / 10 +
        '倍，保持原比例，不横向拉伸。' +
        (closeFlap
          ? '单个胸袋特写，袋盖两端靠近画幅左右边缘。沿实拍袋盖边缘贴近取景，只收录框内的袋身、原有扣件与相邻织物。选区外的竖排开合和领尖全部出框，布面铺满四边。'
          : pocket
            ? '只呈现选区内的单个胸袋局部，袋盖或针脚占据主画面。'
            : '') +
        '以真实选区边界定景别。侧光辨识纹理，不补针数、标签或框外部件，禁止翻转、标线与坐标。',
    };
  }
  const orientation =
    side === '中部'
      ? '按画面中部定位。'
      : '从观看者角度只取实拍画面' +
        side +
        '，以相机画面为准，不按穿衣者的左右计算。' +
        '若原图中央门襟、拉链或中缝入镜，它只能位于成图' +
        opposite +
        '边缘。相反一侧的同类部件不得入镜。';
  return { photo: boundaries + orientation + '禁止翻转原件、对调左右或画出选框与坐标。' };
}
