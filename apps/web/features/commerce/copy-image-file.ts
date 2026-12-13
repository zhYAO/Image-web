import { withReferenceImage } from '@/gateways/reference-upload-file';

// Match the copy relay's 896 px input. Only the separate copy is ever drawn
// into a canvas. The original file, including alpha and EXIF, stays untouched.
const MAX_COPY_BYTES = 192 * 1024;

function encode(canvas: HTMLCanvasElement, type: string, quality: number) {
  return new Promise<Blob | null>(resolve => canvas.toBlob(resolve, type, quality));
}

export function createCopyImageFile(file: File): Promise<File> {
  return withReferenceImage(file, async (image, width, height) => {
    const canvas = document.createElement('canvas');
    try {
      const context = canvas.getContext('2d');
      if (!context) throw Error('当前浏览器无法处理参考图，请更换浏览器后重试。');
      // Draw from the decoded source each time, never from a lossy intermediate.
      for (const [edge, quality, type] of [
        [896, 0.82, 'image/webp'],
        [896, 0.78, 'image/jpeg'],
        [672, 0.70, 'image/jpeg'],
        [480, 0.62, 'image/jpeg'],
      ] as const) {
        const scale = Math.min(1, edge / Math.max(width, height));
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(height * scale));
        context.imageSmoothingQuality = 'high';
        if (type === 'image/jpeg') {
          context.fillStyle = '#fff';
          context.fillRect(0, 0, canvas.width, canvas.height);
        }
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        const blob = await encode(canvas, type, quality);
        // Browsers without a WebP encoder can silently return PNG.
        if (blob?.type === type && blob.size > 0 && blob.size <= MAX_COPY_BYTES) {
          return new File([blob], type === 'image/webp' ? 'copy-analysis.webp' : 'copy-analysis.jpg', { type });
        }
      }
      throw Error('无法生成轻量分析图，请更换参考图后重试。');
    } finally {
      canvas.width = canvas.height = 0;
    }
  });
}
