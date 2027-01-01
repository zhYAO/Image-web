import { garmentKind } from './garment-kind';
import type { CommerceTarget } from './commerce';
import {
  garmentGap,
  garmentPrintConfirmed,
  garmentStructureConfirmed,
  mentionsGarmentPrint,
  mentionsGarmentPattern,
} from './commerce-apparel';

// A missing edge is different from a short cut ("cropped jacket") or a
// request to keep the frame intact. Require both a part and a reported gap.
function missingEdge(text: string) {
  const observation = text.replace(
    /(?:不能|不允许|不要|禁止|避免|不应|不得|别|不会|请勿|未被|没有被?|并未|没被)[^，。]{0,10}?(?:截断|裁掉|超出画面|出了画面|出框|没入镜|未入镜|拍不全|未拍全)|\b(?:do not|don't|never|not)\s+(?:be\s+)?(?:cut off|cropped out|out of frame)\b/giu,
    '',
  );
  return /(?:下摆|衣摆|衣角|裙摆|裙边|袖口|裤脚|裤口|领口|后领|肩线|袋口|后袋|前袋|门襟|扣子|纽扣|印花|图案|花纹|腰头|腰带)(?:的|已经?|被|在|原图|实拍|照片|中|上|部分|下半部|边缘|末端|标识|有|一起|完全|局部|还|也|都){0,5}(?:截断|裁掉|超出画面|出了画面|出框|没入镜|未入镜|拍不全|未拍全)|\b(?:hem|cuffs?|pockets?|print|placket|collar|waistband|buttons?)\s+(?:(?:is|was|are|were|partly|completely)\s+){0,2}(?:cut off|cropped out|out of frame)\b/iu.test(
    observation,
  );
}

// Strip explicit denials before the shared occlusion check. Retain the
// rest of the sentence in case a second part actually is obstructed.
function printObservation(clause: string) {
  return (
    clause
      // “没有拍全还被挡住” reports two gaps. Keep the first negation
      // out of the later “没有被挡住” filter.
      .replace(/(?:未|没(?:有)?)拍(?:全|完整)/gu, '拍不全')
      .replace(
        /(?:(?:请勿|不要|不能|禁止|不得)(?:让)?[^，。]{0,8}?|没(?:有)?|未)被.{0,6}?(?:遮挡|挡住|遮住|遮去|挡|遮)|\b(?:do not|don't|never) (?:partly|partially) (?:hide|obscure|cover)\b/giu,
        '',
      )
      .replace(
        /(?:没(?:有)?|未)被?(?:遮挡|遮住|挡住|遮盖|裁掉|裁切|剪掉|截掉|截断)|残缺(?:风格|效果|设计|感)|\b(?:not|isn['’]t|aren['’]t)\s+(?:(?:partly|partially)\s+)?(?:obscured|hidden|occluded|truncated|cropped|cut off|incomplete|illegible|unreadable)\b/giu,
        '',
      )
  );
}

function incompleteDesign(text: string) {
  const observed = text.replace(
    /(?:请勿|不能|不要|禁止|避免|不得|别|无需|不应|不允许|并未|未被|没有被?)[^，。]{0,9}?(?:裁切|裁掉|裁去|截断|遮盖|遮去|截去|切掉|剪掉|截掉)|\b(?:do not|don't|never|not)\s+(?:be\s+)?(?:crop(?:ped)?|cut|obscure|truncate)\b/giu,
    '',
  );
  return /裁切|裁掉|裁去|截断|截去|拍不全|未入镜|未完全(?:入镜|展示)|看不到|出框|遮盖|遮去|切掉|剪掉|截掉|无法辨认|辨认不清|模糊不清|不清晰|不完整|残缺|缺了(?:一部分|一半|半边)|只(?:拍到|露出|看到|剩)了?(?:一半|半边|一部分)|被.{0,8}(?:挡|遮)|\b(?:(?:cannot|can['’]t) be seen|(?:partly|partially) hidden|cropped out|cut off|out of (?:the )?frame|(?:partly|partially) cropped|illegible|truncated|unreadable|incomplete|obscured|only part of the (?:print|graphic) is visible)\b/iu.test(
    observed,
  );
}

// Limit a reported gap to its own clause. A request for an unblocked
// product or for work on a scarf's label is not evidence of a hidden seam.
function observedClause(text: string) {
  return printObservation(text)
    .replace(
      /(?:去掉|移除|拿掉|摘掉|取下|去除)(?:围巾|披肩|挎包|背包)(?:领)?(?:上(?:的)?|的)(?:流苏|标签|吊牌|污点|污渍|线头)/gu,
      '',
    )
    .replace(
      /(?:请勿|不要|不能|禁止|不得|避免|别|无需|不宜|没(?:有)?|并未|未被?|无任何|不会)[^，,。；;但却]{0,12}?(?:遮挡|遮住|挡住|挡着|盖住|盖在|遮去|遮盖|覆盖|遮蔽|遮到|挡到|挡在|遮在|挡脸|移除|拿掉|摘掉|去掉|取下|裁掉|截断|出框|裁切)|\b(?:do not|don't|never|not)\s+(?:(?:let|allow)\s+\w+\s+(?:to\s+)?)?(?:cover|hide|block|obscure|remove|obstruct|crop)\b/giu,
      '',
    );
}

const obstruction =
  /遮挡|遮住|挡住|挡着|盖住|看不见|看不清|遮去|遮盖|被.{0,10}(?:遮|挡|覆盖)|(?:盖|压|挡|遮)在(?:胸前|前胸|后背|前片|领口|袖口|图案|印花|字母)|(?:头发|包带|内搭|眼镜|吊坠|项链|手臂).{0,5}(?:挡|遮)了|\b(?:occluded|hidden by|covered by|obscured by|blocked by|obstructed by)\b/iu;
const panel =
  /衣|裳|胸|领|肩|后背|前片|后片|背面|正面|侧面|下摆|袖|襟|裤|裙|腰|扣|口袋|袋盖|帽檐|外套|接缝|侧缝|绣|款式|结构|\b(?:back|front|side|hem|shirt|coat|sleeves?|collar|zipper|buttons?|pockets?|cuffs?|jacket|garment)\b/iu;

// A note about where an arm goes is not a rear-view label. Keep observations
// separate from instructions ("不要挡住") and from cuts ("cropped jacket").
function visiblePartClause(clause: string, top: boolean) {
  // An outfit can cover a waistband without losing evidence of the top.
  const subject = top ? clause.replace(/(?:外套|上衣)(?:自然)?盖住(?:裤腰|裤头|腰头)/gu, '') : clause;
  return observedClause(
    subject
      .replace(/(?:保留|维持|保持)(?:正面|后背|背面|侧面)?(?:看不到|不可见|看不见)的(?:部分|区域|范围)/gu, '')
      .replace(/(?:并非|并不|不是)(?:不可见|看不到|看不见|看不清|未露出)|不在(?:照片|画面|图)外/gu, '')
      // Remove the negation together with its verb, without erasing a
      // separate observation further along the clause.
      .replace(
        /(?:没(?:有)?|并未|未|并不|不会|不)(?:被(?:手(?:臂)?|胳膊|衣身|包带)?)?(?:完全|部分)?(?:压住|压在|藏在|收在|藏于)|\b(?:not|isn['’]t|aren['’]t|never)\s+(?:partly |partially )?tucked\s+(?:behind|away)\b/giu,
        '',
      )
      // The relative position of a hand must not introduce a second face.
      .replace(
        /(?:藏在|收在|藏于|压在)(?:身体|衣身|身子|身|背|后背|胸|前胸)?(?:前面|后面|前方|后方|前|后)|(?:藏在|收在|藏于|压在)(?:后背|前胸)|\btucked\s+behind\s+(?:(?:the|her|his|their|my|your|one['’]s|our)\s+)?(?:back|body)\b/giu,
        '未露出',
      )
      .replace(
        /(?:并非|并不|不|无)(?:存在|受|会|任何|被)?(?:遮挡|遮住|遮盖|被遮挡|被遮住|挡住|挡着|覆盖|压住)/gu,
        '',
      )
      .replace(
        /(?:请勿|不要|避免|禁止|无需|不能|不得|别)[^，。；;但却]{0,10}?(?:未露出|压住|遮去|挡住|看不见|看不到|不可见|裁掉)|\b(?:do not|don't|never)\s+(?:hide|cover|obscure|block|crop)\b/giu,
        '',
      ),
  );
}

const concealed =
  /(?:未|没(?:有)?)(?:拍到|露(?:出(?:来)?|全)|显露|展示|入画)|(?:完全|局部|部分|并)?不可见|看不到|看不全|不在画面(?:内|中)|在(?:照片|画面|图)外|(?:被.{0,8})?压住|(?:仅|只)(?:能看见|能看到|看得见|露出|剩)(?:一半|半边|一部分)|(?:仅|只)有(?:一半|半边|一部分)(?:能?看(?:到|得见|见)|可见|入镜|露出|拍到|在画面中|$)|\b(?:not (?:fully )?(?:visible|shown)|tucked (?:away|behind)|(?:is|are|was|were) (?:partly |partially )?hidden|(?:hide|hides|cover|covers) part of)\b/iu;
const edgePart =
  /袖口|袖边|领口|衣摆|下摆|裙摆|肩缝|门襟|前袋|后袋|裤脚|腰头|\b(?:cuffs?|hem|collar|pockets?|waistband|placket)\b/iu;

// Only an observation about the article calls for another photograph.
// Resolve prohibitions before testing for blur. Keep the rest of the clause
// so a second, genuinely obscured area can still require a witness.
function clarityObservation(text: string) {
  return text
    .replace(
      /\b(?:do not|don['’]t|avoid|never)\s+(?:make|making|let|leaving)\b[^，,。.]{0,32}?\b(?:blurry|blurred|unclear|out of focus)\b/giu,
      '',
    )
    .replace(/(?:门襟|前襟)(?:自然)?(?:遮住|盖住)(?:了)?(?:内搭|打底衫)/gu, '')
    .replace(
      /(?:不要|请勿|别把|避免|禁止|不能|不得|不希望|防止|排除|别)[^，,。；;但却]{0,22}?(?:看不清楚?|拍得?不清(?:楚|晰)|不(?:够|太)?清(?:楚|晰)|拍糊了?|模糊(?:不清)?)|(?:没(?:有)?|并非|并不|不是|不会)(?:看不清楚?|不清(?:楚|晰)|模糊(?:不清)?|拍糊)/gu,
      '',
    )
    .replace(
      /(?:故意|有意|设计成|做成|刻意)(?:做)?(?:模糊|虚化)(?:不清)?|模糊(?:不清)?(?=效果|设计|风格|感)|(?:背景|布景|墙面|远景|路人|景物|环境)(?:中|里)?(?:看不清楚?|看不见|模糊不清|不清晰|被遮挡)/gu,
      '',
    );
}

const additionalEdge =
  /前襟|纽扣|扣子|扣眼|拉链|口袋|袋盖|衣角|裙边|裤口|\b(?:placket|buttons?|zipper|fasteners?)\b/iu;

// Keep the observation next to the named feature. "I don't know what
// this color is called" and "blur the background" aren't missing details.
function indistinct(clause: string) {
  return (
    /(?:袖口|袖边|领口|衣摆|下摆|裙摆|肩缝|前襟|门襟|口袋|袋盖|扣子|纽扣|扣眼|拉链|裤脚|腰头|印花|图案|花纹|文字|字母|绣字|标识|条纹|logo)(?:的|位置|部分|有一部分|局部|在图中|实拍|都|拍得|看得|却|还|很|太|有点|比较|照片中|完全|已经){0,5}(?:模糊(?:不清)?|糊了|拍糊|不(?:太|够)?清(?:楚|晰)|看不太清|(?:没(?:有)?|未)拍清|无法(?:辨认|分辨)|辨认不清|未入镜)/iu.test(
      clause,
    ) ||
    /\b(?:(?:cuffs?|sleeves?|collar|hem|placket|buttons?|zipper|pockets?|prints?|letters?|lettering|logo|graphic)(?:\s+(?:is|are|was|were|too|very|partly|somewhat)){0,3}\s+(?:blurry|blurred|unclear|out of focus|barely visible|not clear)|(?:cannot|can['’]t) see (?:the )?(?:cuffs?|sleeves?|collar|hem|placket|buttons?|zipper|print|logo))\b/iu.test(
      clause,
    )
  );
}

function reports(text: string, separateEvidence: boolean, top: boolean, checkClarity: boolean) {
  const lines = checkClarity ? text.replace(/但是?|然而|不过|\bbut\b/giu, '。') : text;
  return lines.split(/[。；;！!?\n]|[.](?:\s|$)/u).flatMap((sentence) => {
    const parts = sentence
      .split(/[，,]/u)
      .map((clause) =>
        separateEvidence
          ? visiblePartClause(checkClarity ? clarityObservation(clause) : clause, top)
          : observedClause(clause),
      );
    return parts.map((clause, i) => {
      // “后背印花，被头发挡住” and “后背被背包挡住，字母只露出一半”.
      // Do not propagate the face across unrelated observations or sentences.
      const prior = parts[i - 1];
      if (
        checkClarity &&
        prior &&
        (edgePart.test(prior) || additionalEdge.test(prior) || mentionsGarmentPattern(prior)) &&
        /^(?:拍得不清(?:楚|晰)|拍糊|没拍清楚?|未拍清楚?|不清楚|不清晰|模糊(?:不清)?|太模糊|辨认不清|无法辨认)(?:了|的地方)?$/u.test(
          clause.trim(),
        )
      )
        return prior + clause;
      if (
        prior &&
        !/(?:胸|背|[前后]片|[正侧]面|斜[前后]|\b(?:front|back|rear|side)\b)/iu.test(clause) &&
        ((separateEvidence &&
          (edgePart.test(prior) || mentionsGarmentPattern(prior)) &&
          /^(?:被|未露|没露|只剩|压住|看不|不在|完全不可见)/u.test(clause)) ||
          (mentionsGarmentPattern(prior) && /^(?:被|只露|只拍|未拍|没拍|看不|不完整|缺了)/u.test(clause)) ||
          (obstruction.test(prior) && mentionsGarmentPattern(clause) && incompleteDesign(clause)))
      )
        return prior + '，' + clause;
      return clause;
    });
  });
}

// Treat stated occlusion as a request for evidence, not a visual diagnosis.
// A crop of the blocked area or a view of the opposite face cannot supply it.
export function retouchEvidenceProblem(
  plan: Pick<CommerceTarget, 'apparel' | 'brief' | 'slots'>,
  direct = false,
) {
  const a = plan.apparel;
  const photos = a?.presentation?.inputs.filter((p) => !p.extract && p.view !== 'detail') ?? [];
  if (!photos.length || !a) return;
  const gap = a.presentation && garmentGap(a.presentation);
  if (gap) return gap;
  const text = [
    a.productName,
    plan.brief.description,
    plan.brief.facts,
    plan.brief.visualStrategy,
    ...plan.slots.map((s) => s.instruction),
  ]
    .filter(Boolean)
    .join('。');
  const missing = new Set<string>();
  const current = (a.presentation?.version ?? 0) >= 19;
  const separate = (a.presentation?.version ?? 0) >= 20;
  const top = separate && garmentKind(a, plan.brief.description) === 'top';
  const checkClarity = (a.presentation?.version ?? 0) >= 23;
  for (const clause of current
    ? reports(text, separate, top, checkClarity)
    : text.split(/[，,。；;！!\n]/u)) {
    const print = (a.presentation?.version ?? 0) >= 18 && mentionsGarmentPrint(clause);
    const evidence = current
      ? clause
      : (print ? printObservation(clause) : clause).replace(
          /(?:不要|禁止|无需|避免|别|不会|未|没有|无任何|并未|无)(?:再|被|让)?[^，。]{0,7}?(?:挡住|遮挡|遮住|盖住|去掉|移除|拿掉|摘掉)|(?:do not|don't|never)\s+(?:remove|hide|cover|obscure)\b/giu,
          '',
        );
    const missingPrint = current ? mentionsGarmentPattern(evidence) : print && mentionsGarmentPrint(evidence);
    const part = missingPrint || panel.test(evidence) || (checkClarity && additionalEdge.test(evidence));
    const observed =
      current &&
      ((missingPrint && incompleteDesign(evidence)) ||
        missingEdge(evidence) ||
        (part &&
          (obstruction.test(evidence) ||
            (separate && concealed.test(evidence)) ||
            (checkClarity && indistinct(evidence)))));
    // Direct styling can still remove a separate accessory. Reported loss of a
    // panel or design must be resolved even if beautification is switched off.
    if (direct && !observed) continue;
    if (checkClarity && !part && !observed && !/围巾|披肩|挎包|背包|手臂|scarf|shawl/iu.test(evidence))
      continue;
    if (
      !observed &&
      !(missingPrint && incompleteDesign(evidence)) &&
      !missingEdge(evidence) &&
      !/(?:去掉|移除|拿掉|消除|摘掉|脱掉|抹除|取下|remove).{0,16}(?:围巾|披肩|挎包|背包|手臂|scarf|shawl)|(?:围巾|披肩|挎包|背包|手臂).{0,8}(?:去掉|移除|拿掉|摘掉|取下)|被.{0,12}覆盖|遮挡|遮住|挡住|挡着|盖住|看不见|看不清|occluded|hidden by|obscured by/iu.test(
        evidence,
      )
    )
      continue;
    // One clause can name several faces. Remove the oblique terms first
    // so that "side back" alone does not also demand a square back view.
    const missingEdgePart =
      separate &&
      (!missingPrint || edgePart.test(evidence) || (checkClarity && additionalEdge.test(evidence)));
    const checkFace = (label: string, matches: (p: (typeof photos)[number]) => boolean) => {
      const usable = photos.filter((p) => matches(p) || p.view === 'worn' || p.view === 'auto');
      const clear = usable.some(
        (p) =>
          matches(p) &&
          (separate
            ? (!missingPrint || garmentPrintConfirmed(p)) &&
              (!missingEdgePart || garmentStructureConfirmed(p))
            : missingPrint
              ? p.detailState === 'print'
              : !observed || p.detailState === 'print' || p.detailState === 'clear'),
      );
      if (!clear || new Set(usable.map((p) => p.id)).size < 2)
        missing.add(label + (missingPrint ? '印花' : ''));
    };
    let square = evidence;
    if (missingPrint || current) {
      const obliqueFront = /侧前|斜前|\bside[- ]front\b/giu;
      const obliqueBack = /侧后|斜后|\bside[- ](?:back|rear)\b/giu;
      if (square.match(obliqueFront)) checkFace('侧前方', (p) => p.sideFacing === 'front');
      if (square.match(obliqueBack)) checkFace('侧后方', (p) => p.sideFacing === 'back');
      square = square.replace(obliqueFront, ' ').replace(obliqueBack, ' ');
      if (current) {
        const side = /侧面|侧视|正侧|侧缝|\bside(?: view)?\b/giu;
        if (square.match(side)) checkFace('侧面', (p) => p.view === 'side' && !p.sideFacing);
        square = square.replace(side, ' ');
      }
    }
    const both =
      (missingPrint || separate) &&
      /正反(?:两)?面|前后(?:两)?(?:面|片|身|印花|图案)|双面|\bboth sides\b/iu.test(square);
    const rear = both || /后背|背后|背面|背部|后领|后肩|后腰|后袋|后片|\b(?:back|rear)\b/iu.test(square);
    const front =
      both ||
      (!separate && !rear && square === evidence) ||
      /前胸|胸前|正面|前片|前襟|前袋|胸袋|\bfront\b/iu.test(square);
    if (separate && !front && !rear && square === evidence) {
      // Never default a back-only or profile-only reference to the front.
      const known = photos.filter((p) => p.view !== 'worn' && p.view !== 'auto');
      const face = known[0];
      if (face && known.some((p) => p.view !== face.view || p.sideFacing !== face.sideFacing))
        return '请说明哪一面的关键部位缺失，并补同款无遮挡的对应视图全貌实拍。';
      if (face?.view === 'side') {
        checkFace(
          face.sideFacing === 'back' ? '侧后方' : face.sideFacing === 'front' ? '侧前方' : '侧面',
          (p) => p.view === 'side' && p.sideFacing === face.sideFacing,
        );
      } else if (face?.view === 'back') checkFace('背面', (p) => p.view === 'back');
      else if (face) checkFace('正面', (p) => p.view === 'front');
      else missing.add('对应视图' + (missingPrint ? '印花' : ''));
    }
    if (front) checkFace('正面', (p) => p.view === 'front');
    if (rear) checkFace('背面', (p) => p.view === 'back');
  }
  if (missing.size)
    return (
      '关键部位可能被遮挡或未拍全，请先补同款无遮挡的' +
      [...missing].join('和') +
      '全貌实拍，避免猜测领口、肩线和纹样。' +
      (current ? '请标明补图的视图，在“印花与结构”中确认对应部位完整可见。' : '')
    );
}
