import type { GarmentPresentation, GarmentView } from './commerce-apparel';

type Style = Exclude<GarmentPresentation['heroStyle'], 'auto'>;
type Face = Extract<GarmentView, 'front' | 'back' | 'side'>;
const faceLabel: Record<Face, string> = { front: '正面', side: '侧面', back: '背面' };
const prohibition =
  /(?:禁止|避免|不要|不用|不许|不允许|请勿|拒绝|不需要|不能|不得|不可|不想|不|无|去掉|取消|勿)(?:使用|出现|采用|进行|展示|拍摄|拍|做|有|加|生成|用|任何|局部|从|转到|纯){0,3}$/u;
const avoid =
  /\b(?:no|without|never|avoid|do not|don’t|don't)(?:\s+(?:a|the|use|using|any|show|shoot|include)){0,3}\s*$/iu;

// Only resolve explicit, local directions. Unrecognized free text still goes
// into the approved brief. “不要背面，挂拍” should keep the second request.
const disallows = (text: string, words: RegExp) => {
  for (const word of text.matchAll(words)) {
    const i = word.index!;
    const prefix = text.slice(Math.max(0, i - 48), i);
    if (
      prohibition.test(prefix) ||
      avoid.test(prefix) ||
      /^(?:不要|禁止|除外)/u.test(text.slice(i + word[0].length))
    )
      return true;
  }
  return false;
};
const excludeFace: Record<Face, RegExp> = {
  front: /正面|前面|正脸|front view/giu,
  side: /侧面|侧拍|侧视|侧向|侧身|side (?:profile|view)/giu,
  back: /背面|后面|背后|背部|(?:back|rear) view/giu,
};
const excludes: Record<Style, RegExp> = {
  flat: /平铺|俯拍|俯视|高机位|从上往下|顶拍|flat[- ]?lay|overhead|top[- ]down/giu,
  hanger: /衣架|挂拍|悬挂|hanger/giu,
  volume: /隐形人台|人台|立体陈列|立体撑开|ghost mannequin/giu,
};
const noDetail = /微距|特写|近景|放大|近拍|裁切|裁剪|出框|macro|close[- ]?ups?|cropping/giu;
const cameraFixed =
  /(?:不要|不许|不得|请勿|不能|禁止|不可|不)(?:移动|调整|转动|改动|改变|旋转|挪动|改|换)(?:相机|角度|视角|机位|朝向|方向|镜头|原图)?(?:[，。！；、\s]|$)|相机(?:位置)?(?:固定|不变|不动)|keep (?:the )?camera (?:still|fixed)|(?:do not|don't) move (?:the )?camera|fixed camera/iu;
const mustNotCrop =
  /(?:每张|全部|整组|只要|只拍|必须|均需|都要|始终)(?:都)?(?:保持|拍摄|展示)?(?:整件|全身|全貌|完整入镜)|full (?:product|object) in (?:the )?frame/iu;
export function garmentConstraints(
  text: string,
  positive: string,
  face: Face | undefined,
  checkSupport = false,
) {
  text = text.normalize('NFKC').replace(/([\u3400-\u9fff])\s+(?=[\u3400-\u9fff])/gu, '$1');
  const denies = (view: GarmentView, facing?: 'front' | 'back') => {
    if (view === 'auto' || view === 'worn' || view === 'detail') return false;
    if (disallows(text, excludeFace[view])) return true;
    return (
      !!facing &&
      (disallows(text, excludeFace[facing]) ||
        disallows(text, facing === 'back' ? /侧后(?:方|视图)?/giu : /侧前(?:方|视图)?/giu))
    );
  };
  const blockedStyles = (Object.keys(excludes) as Style[]).filter((s) => disallows(text, excludes[s]));
  if (
    checkSupport &&
    !blockedStyles.includes('hanger') &&
    (disallows(
      text,
      /裤夹|裙夹|夹子|道具|挂钩|支撑物|横杆|挂杆|衣杆|衣撑|晾衣杆|挂架|挂衣|props?|clips?|rail|rack|hook|clothes hanger/giu,
    ) ||
      /(?:不露出?|隐藏|藏起|移除|拿掉)(?:所有|任何)?(?:支撑|衣架|挂钩|裤夹|挂杆|道具)|仅(?:展示)?(?:衣物|服装)本体/u.test(
        text,
      ))
  )
    blockedStyles.push('hanger');
  const noMacro = disallows(text, noDetail) || mustNotCrop.test(positive);
  const noPerson = disallows(
    text,
    /真人|模特|人物|人像|人体|人手|手部|人脸|儿童模特|people|models?|person|human/giu,
  );
  const locked = cameraFixed.test(text);
  return {
    denies,
    blockedStyles,
    noMacro,
    locked,
    noPerson,
    problem: face && denies(face) ? '拍摄要求同时指定和排除了' + faceLabel[face] + '，请调整。' : undefined,
  };
}
