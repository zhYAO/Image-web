import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  chatRequestSchema, commerceBriefSchema, commercePromoteResultSchema, imageParamsSchema,
  isReferenceMime, referenceUploadResponseSchema, validateImageRequest,
  type ChatRequest, type ImageRequest, type UploadReference,
} from '../src/index';

const settings = { aspectRatio: '1:1', count: 1, resolution: '1K' } as const;
const image = { ...settings, prompt: '商品图' };
const sample = { mimeType: 'image/png', size: 1, name: 'a.png', id: crypto.randomUUID() };
const ids = (length: number) => Array.from({ length }, () => crypto.randomUUID());

describe('reference image contracts', () => {
  it('keeps UI object URLs out of both gateway inputs even when the caller passes a variable', () => {
    expectTypeOf<UploadReference[]>().not.toMatchTypeOf<NonNullable<ImageRequest['references']>>();
    expectTypeOf<UploadReference[]>().not.toMatchTypeOf<NonNullable<ChatRequest['references']>>();
  });

  it.each([1, 10_485_760, 0, -1, 1.5, NaN, Infinity, 10_485_761])('agrees on %s bytes', size => {
    const valid = size === 1 || size === 10_485_760;
    const reference = { ...sample, size };
    expect(validateImageRequest({ ...image, references: [reference] }).ok).toBe(valid);
    expect(commercePromoteResultSchema.safeParse(reference).success).toBe(valid);
    expect(referenceUploadResponseSchema.safeParse({
      ...reference, width: 1, height: 1, expiresAt: new Date().toISOString(),
    }).success).toBe(valid);
  });

  it.each(['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml', 'image/jpg', 'constructor', '__proto__'])(
    'checks the same MIME allowlist for %s', mimeType => {
      const valid = ['image/png', 'image/jpeg', 'image/webp'].includes(mimeType);
      const reference = { ...sample, mimeType };
      expect(isReferenceMime(mimeType)).toBe(valid);
      expect(validateImageRequest({ ...image, references: [reference] }).ok).toBe(valid);
      expect(commercePromoteResultSchema.safeParse(reference).success).toBe(valid);
    },
  );

  it('keeps the direct four-image limit separate from product and style slots', () => {
    for (const count of [4, 5]) {
      const referenceIds = ids(count);
      expect(imageParamsSchema.safeParse({ ...settings, referenceIds }).success).toBe(count === 4);
      expect(chatRequestSchema.safeParse({ message: '图', images: referenceIds }).success).toBe(count === 4);
      expect(validateImageRequest({ ...image, references: referenceIds.map(id => ({ ...sample, id })) }).ok).toBe(count === 4);
    }
    const { productReferenceIds, styleReferenceIds } = commerceBriefSchema.shape;
    expect(productReferenceIds.safeParse(ids(6)).success).toBe(true);
    expect(productReferenceIds.safeParse(ids(7)).success).toBe(false);
    expect(styleReferenceIds.safeParse(ids(20)).success).toBe(true);
    expect(styleReferenceIds.safeParse(ids(21)).success).toBe(false);
  });

  it('allows ten ordered references only for apparel, with the same output and file limits', () => {
    const scene = 'apparel-catalog' as const;
    for (const count of [4, 5, 10, 11]) {
      const referenceIds = ids(count);
      const references = referenceIds.map(id => ({ ...sample, id }));
      const params = imageParamsSchema.safeParse({ ...settings, scene, referenceIds });
      expect(params.success).toBe(count <= 10);
      if (params.success) expect(params.data.referenceIds).toEqual(referenceIds);
      expect(validateImageRequest({ ...image, scene, references }).ok).toBe(count <= 10);
    }
    expect(imageParamsSchema.safeParse({ ...settings, scene: 'product-set', referenceIds: ids(5) }).success).toBe(false);
    expect(imageParamsSchema.safeParse({ ...settings, scene, count: 5 }).success).toBe(false);
    expect(validateImageRequest({ ...image, scene, references: [{ ...sample, size: 10 * 1024 * 1024 + 1 }] }).ok).toBe(false);
    expect(validateImageRequest({ ...image, scene, skillId: 'white-background', references: ids(5).map(id => ({ ...sample, id })) }).ok).toBe(false);
  });
});
