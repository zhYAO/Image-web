import type { CommerceScene } from '@zimage/domain';

export const tools = [
  {
    id: 'product-set',
    title: '商品套图',
    image: 'meitu-v1/kit-scene',
    description: '上架 5 张、精简 3 张或自定义 1–4 张',
  },
  {
    id: 'clone',
    title: '爆款图复刻',
    image: 'meitu-v1/clone-result',
    description: '每张参考出一张，最多 20 张',
  },
  {
    id: 'detail',
    title: 'A+ 详情页',
    image: 'meitu-v1/detail-hero',
    description: '普通长图或桌面与移动双版',
  },
  {
    id: 'apparel-catalog',
    title: '服装商品图',
    image: 'apparel-v2/main-1',
    description: '4 张 AI 图与免费尺码图，可拼长图',
  },
] as const;
export type ToolId = (typeof tools)[number]['id'];
export function toolFor(scene: CommerceScene) {
  return tools.find((t) => t.id === (scene === 'product-main' ? 'product-set' : scene));
}
export const numberOf = (index: number) => String(index + 1).padStart(2, '0');
export const draftNotice = '草稿暂存在当前浏览器标签页，最长保留 24 小时';
