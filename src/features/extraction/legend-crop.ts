import type { PixelReader } from '@/features/extraction/extraction-engine';
import type { SourcePixelRect } from './legend-geometry';
import { calculateTextUpscale, chooseTextForegroundMode, type TextForegroundMode } from './legend-text-layout';

export interface PngCropMetadata { width: number; height: number; mimeType: string; byteSize: number; }
export interface ReadablePngCrop { blob: Blob; dataUrl: string; metadata: PngCropMetadata; }
export interface TextPreviewBundle {
  sourceRect: SourcePixelRect;
  source: ReadablePngCrop;
  enlargedColor: ReadablePngCrop;
  grayscale: ReadablePngCrop;
  binary: ReadablePngCrop;
  scale: number;
  foregroundMode: TextForegroundMode;
}

export function validatePngCropMetadata(metadata: PngCropMetadata | null): string | null {
  if (!metadata) return '裁图未生成。';
  if (!Number.isInteger(metadata.width) || !Number.isInteger(metadata.height) || metadata.width < 8 || metadata.height < 8) return '裁图尺寸无效或过小。';
  if (metadata.mimeType !== 'image/png') return `裁图 MIME 必须为 image/png，当前为 ${metadata.mimeType || '空'}。`;
  if (!Number.isFinite(metadata.byteSize) || metadata.byteSize <= 0) return 'PNG Blob 为空。';
  return null;
}

/** Web 裁图总是由原始图片 PixelReader 生成 PNG，绝不读取缩放后的 DOM。 */
export async function createReadablePngCrop(reader: PixelReader, rect: SourcePixelRect): Promise<ReadablePngCrop> {
  if (rect.width < 8 || rect.height < 8) throw new Error('裁图尺寸过小，不能用于检测或 OCR。');
  return cropFromCanvas(canvasFromReader(reader, rect));
}

/**
 * 文字预览从原图像素裁剪后再实际放大。页面 zoom、pan、窗口尺寸都不会进入该流程。
 * 二值图输出黑字白底；深底浅字会反色，便于未来 OCR 读取。
 */
export async function createTextPreviewBundle(reader: PixelReader, rect: SourcePixelRect): Promise<TextPreviewBundle> {
  if (rect.width < 8 || rect.height < 8) throw new Error('文字裁图太小，无法确认是否完整。');
  const sourceCanvas = canvasFromReader(reader, rect);
  const source = await cropFromCanvas(sourceCanvas);
  const scale = calculateTextUpscale(sourceCanvas.width, sourceCanvas.height);
  const enlargedCanvas = document.createElement('canvas');
  enlargedCanvas.width = sourceCanvas.width * scale; enlargedCanvas.height = sourceCanvas.height * scale;
  const enlargedContext = enlargedCanvas.getContext('2d', { willReadFrequently: true });
  if (!enlargedContext) throw new Error('浏览器无法创建放大文字 Canvas。');
  enlargedContext.imageSmoothingEnabled = false;
  enlargedContext.drawImage(sourceCanvas, 0, 0, enlargedCanvas.width, enlargedCanvas.height);
  const enlargedColor = await cropFromCanvas(enlargedCanvas);
  const input = enlargedContext.getImageData(0, 0, enlargedCanvas.width, enlargedCanvas.height);
  const luminance = new Uint8ClampedArray(enlargedCanvas.width * enlargedCanvas.height);
  let total = 0;
  for (let sourceIndex = 0, pixel = 0; sourceIndex < input.data.length; sourceIndex += 4, pixel += 1) {
    const value = Math.round(input.data[sourceIndex] * .2126 + input.data[sourceIndex + 1] * .7152 + input.data[sourceIndex + 2] * .0722);
    luminance[pixel] = value; total += value;
  }
  const foregroundMode = chooseTextForegroundMode(total / Math.max(1, luminance.length));
  const grayscale = await cropFromCanvas(canvasFromLuminance(luminance, enlargedCanvas.width, enlargedCanvas.height, false, 0, foregroundMode));
  const binary = await cropFromCanvas(canvasFromLuminance(luminance, enlargedCanvas.width, enlargedCanvas.height, true, otsuThreshold(luminance), foregroundMode));
  return { sourceRect: rect, source, enlargedColor, grayscale, binary, scale, foregroundMode };
}

function canvasFromReader(reader: PixelReader, rect: SourcePixelRect): HTMLCanvasElement {
  const canvas = document.createElement('canvas'); canvas.width = Math.floor(rect.width); canvas.height = Math.floor(rect.height);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('浏览器无法创建图例裁图 Canvas。');
  const imageData = context.createImageData(canvas.width, canvas.height);
  for (let y = 0; y < canvas.height; y += 1) for (let x = 0; x < canvas.width; x += 1) {
    const color = reader.read(rect.x + x, rect.y + y) ?? { r: 255, g: 255, b: 255, a: 0 };
    const index = (y * canvas.width + x) * 4;
    imageData.data[index] = color.r; imageData.data[index + 1] = color.g; imageData.data[index + 2] = color.b; imageData.data[index + 3] = color.a ?? 255;
  }
  context.putImageData(imageData, 0, 0); return canvas;
}

function canvasFromLuminance(luminance: Uint8ClampedArray, width: number, height: number, binary: boolean, threshold: number, mode: TextForegroundMode): HTMLCanvasElement {
  const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('浏览器无法创建 OCR 预处理 Canvas。');
  const imageData = context.createImageData(width, height);
  for (let pixel = 0; pixel < luminance.length; pixel += 1) {
    const value = luminance[pixel];
    const output = binary ? (mode === 'dark-text-on-light' ? (value <= threshold ? 0 : 255) : (value >= threshold ? 0 : 255)) : value;
    const index = pixel * 4; imageData.data[index] = output; imageData.data[index + 1] = output; imageData.data[index + 2] = output; imageData.data[index + 3] = 255;
  }
  context.putImageData(imageData, 0, 0); return canvas;
}

function otsuThreshold(values: Uint8ClampedArray): number {
  const histogram = new Uint32Array(256); for (const value of values) histogram[value] += 1;
  let sum = 0; for (let value = 0; value < 256; value += 1) sum += value * histogram[value];
  let sumBackground = 0, weightBackground = 0, best = 0, maximum = -1;
  for (let value = 0; value < 256; value += 1) { weightBackground += histogram[value]; if (!weightBackground) continue; const foreground = values.length - weightBackground; if (!foreground) break; sumBackground += value * histogram[value]; const left = sumBackground / weightBackground, right = (sum - sumBackground) / foreground, score = weightBackground * foreground * (left - right) ** 2; if (score > maximum) { maximum = score; best = value; } }
  return best;
}

async function cropFromCanvas(canvas: HTMLCanvasElement): Promise<ReadablePngCrop> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('浏览器未能生成 PNG Blob。');
  const metadata = { width: canvas.width, height: canvas.height, mimeType: blob.type, byteSize: blob.size };
  const invalid = validatePngCropMetadata(metadata); if (invalid) throw new Error(invalid);
  return { blob, dataUrl: canvas.toDataURL('image/png'), metadata };
}
