import { z } from 'zod';

export const listingDraftSchema = z.object({
  size: z.union([z.literal(3), z.literal(5)]),
  format: z.enum(['jpg', 'png']),
  hasSource: z.boolean().optional(),
  edits: z.array(z.string().max(500)).length(5),
});
export type SetDelivery = { format: 'jpg' | 'png'; automatic: boolean };
export type ListingDraft = z.infer<typeof listingDraftSchema>;
export function newListingDraft(): ListingDraft {
  return { size: 5, format: 'jpg', edits: ['', '', '', '', ''] };
}

// A filename is only an editable suggestion. Never send a path or camera identifier as product copy.
export function productNameFromFile(filename?: string) {
  const value = filename?.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '').normalize('NFKC')
    .replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!value || value.length > 80 || !/\p{L}/u.test(value) || !/^[\p{L}\p{M}\p{N} ()（）·+&]+$/u.test(value) ||
      /^(?:img|image|dscf?|dscn|pxl|pic|photo|picture|screenshot|screen shot|mmexport|wx|wechat|微信图片|屏幕截图|截屏|未命名|新建|下载|untitled|file|upload|产品图|商品图|图片|主图|原图|webp|blob)(?:\s*[\d ()]+)?$/i.test(value) ||
      /^[\da-f ]{12,}$/i.test(value) || /^[a-z\d]{20,}$/i.test(value)) return '';
  return value;
}
