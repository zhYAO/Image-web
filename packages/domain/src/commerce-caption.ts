import type { CommerceSlot } from './commerce';

export type CommerceCaption = { text: string; layout: number };
// Deliberately narrow. An absent candidate is a valid, wordless image.
// Automatically printed phrases must be verbatim, visible descriptors, never
// inferred materials, performance, ingredients, quantities, or certifications.
const appearance =
  /^(?:[浅深亮暗米蓝白青灰黑绿棕紫橙红粉金银黄]{1,3}色?)(?:的)?(?:随行杯|杯子?|杯盖|瓶身|瓶口|瓶子?|表带|腕表|手表|耳机|手提包|单肩包|背包|按钮|纽扣|外壳|边缘|鞋面|鞋带|鞋底|衬衫|短袖|外套|条纹|纹理|旋纹|盖子|拉链|把手|杯柄)$/u;
export function automaticCaption(description: string, module: CommerceSlot['module']) {
  if (
    !module ||
    /(?:不要|不加|不显示|无|不需要)(?:任何)?(?:字|文字|标题|文案)|no text|text.free/iu.test(description)
  )
    return '';
  const phrases = description.split(/[，。！；,;\n]/u).map((s) => s.trim());
  const visible = [
    ...new Set(
      phrases.filter(
        (s) =>
          appearance.test(s) ||
          /^(?:盖侧|侧面|顶部|正面|底部)(?:有|为)[深浅红白黑蓝灰]{1,2}色(?:按钮|条纹|标记|纽扣|把手)$/u.test(
            s,
          ),
      ),
    ),
  ];
  const index = ['品牌首屏', '核心卖点', '产品展示', '材质细节'].indexOf(module);
  return visible[index] ?? '';
}
export function captionFor(slot: CommerceSlot): CommerceCaption | undefined {
  if (!slot.shoot || !slot.module || slot.textMode === 'none' || !slot.exactText.trim()) return;
  return { text: slot.exactText, layout: slot.shoot.layout };
}

// Layout is checked on the smallest canvas first. Preserve explicit breaks,
// decimal numbers and words, with a maximum of four lines. Do not truncate.
// The packaged Noto Sans Hans Medium and Noto Naskh Arabic Regular
// cmaps intersected with the supported scripts. Exclude invisible formatting
// controls and unassigned glyphs. Update alongside commerce-type-assets.json.
const unsupported =
  /[^\n\r\u0020-\u007E\u00A0-\u00AC\u00AE-\u0103\u0110-\u0113\u011A-\u011B\u0128-\u012B\u0143-\u0144\u0147-\u0148\u014C-\u014F\u0152-\u0153\u0168-\u016D\u0192\u01A0-\u01A1\u01AF-\u01B0\u01CD-\u01DC\u01F8-\u01F9\u0391-\u03A1\u03A3-\u03A9\u03B1-\u03C1\u03C3-\u03C9\u0401\u0410-\u044F\u0451\u0606-\u061B\u061E-\u063F\u0641-\u06DC\u06DE-\u06FF\u2010-\u2016\u2018-\u201A\u201C-\u201E\u2020-\u2022\u2025-\u2027\u2100\u2103\u2105\u2109-\u210A\u210F\u2113\u2116\u2121-\u2122\u2126-\u2127\u212B\u212E\u2135\u213B\u3000-\u303F\u3041-\u3096\u3099-\u30FF\u3400-\u4DB5\u4E00-\u9FD0\uFF01-\uFF60]/u;
export function captionUnits(character: string) {
  return /[a-lno-vx-z0-9 .,:;!]/u.test(character) ? 0.64 : 1.04;
}
export function captionLines(text: string) {
  if (!text.trim() || text.length > 160 || unsupported.test(text) || !/[^\p{Mark}\s]/u.test(text))
    throw Error('请精简文案或替换不支持的字符。可使用中文、拉丁字母、阿拉伯文或无字画面。');
  const lines: string[] = [];
  for (const paragraph of text.replace(/\r\n?/g, '\n').split('\n')) {
    const tokens = paragraph.match(/[a-zA-Z0-9]+(?:[.,/-][a-zA-Z0-9]+)*|[\u0600-\u06FF]+|./gu) ?? [];
    let line = '',
      width = 0;
    for (const token of tokens) {
      const cost = Array.from(token).reduce((sum, c) => sum + captionUnits(c), 0);
      if (cost > 16.7) throw Error('文案中的单个词过长，请分行。');
      if (width + cost > 16.7) {
        lines.push(line.trimEnd());
        line = '';
        width = 0;
      }
      line += token;
      width += cost;
    }
    lines.push(line.trimEnd());
  }
  if (lines.length > 4) throw Error('文案排版超过四行，请精简或拆分。');
  return lines;
}
