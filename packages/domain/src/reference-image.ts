export const MAX_CONCURRENT_UPLOADS = 2;
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const MAX_REFERENCE_EDGE = 16_384;
export const MAX_DIRECT_REFERENCES = 4;
export const MAX_APPAREL_REFERENCES = 10;
export const MAX_PRODUCT_REFERENCES = 6;
export const MAX_STYLE_REFERENCES = 20;
export const MAX_COMMERCE_REFERENCES = MAX_PRODUCT_REFERENCES + MAX_STYLE_REFERENCES;

export const REFERENCE_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export type ReferenceMime = typeof REFERENCE_MIME_TYPES[number];

export const referenceExtensions = {
  'image/png': ['png'],
  'image/jpeg': ['jpg', 'jpeg'],
  'image/webp': ['webp'],
} as const satisfies Record<ReferenceMime, readonly [string, ...string[]]>;

export function isReferenceMime(value: string): value is ReferenceMime {
  return Object.hasOwn(referenceExtensions, value);
}

export function isReferenceSize(bytes: number) {
  return Number.isSafeInteger(bytes) && bytes > 0 && bytes <= MAX_UPLOAD_BYTES;
}

export function hasReferenceExtension(mime: ReferenceMime, extension: string) {
  return referenceExtensions[mime].some(alias => alias === extension.toLowerCase());
}

// Only a format hint. Uploads still require a successful raster decode.
export function referenceMimeFromHeader(bytes: Uint8Array): ReferenceMime | undefined {
  if ([137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes[index] === byte)) return 'image/png';
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  if (String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF'
    && String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP') return 'image/webp';
}
