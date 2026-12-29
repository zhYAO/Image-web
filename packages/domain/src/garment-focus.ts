import type { ProductRegion } from './commerce-direction';

function fieldSide(box: ProductRegion) {
  const x = box.x + box.w / 2;
  return x < 0.42 ? '左侧' : x > 0.58 ? '右侧' : '中部';
}
export function garmentFocusLabel(box: ProductRegion) {
  const y = box.y + box.h / 2;
  return '画面' + fieldSide(box) + (y < 0.34 ? '偏上' : y > 0.66 ? '偏下' : '');
}

/** A reference coordinate is always from the viewer's perspective. A
 * wearer's left and the viewer's left on a front shot are opposite. */
export function detailDirections(box: ProductRegion | undefined, ordinal: number, instruction: string) {
  const left = /(?:画面|原图|照片|图片|镜头|观看者)(?:的)?左(?:侧|边|半|方)|image[- ]left/iu.test(
    instruction,
  );
  const right = /(?:画面|原图|照片|图片|镜头|观看者)(?:的)?右(?:侧|边|半|方)|image[- ]right/iu.test(
    instruction,
  );
  const textSide = left === right ? undefined : left ? '左侧' : '右侧';
  const side = box ? fieldSide(box) : textSide;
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
