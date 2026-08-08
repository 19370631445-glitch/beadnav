import type { PngCropMetadata, ReadablePngCrop } from './legend-crop';

export type LegendOcrPhase = 'idle' | 'validating' | 'preparing-images' | 'initializing-worker' | 'loading-language' | 'recognizing' | 'completed' | 'cancelled' | 'failed';
export interface OcrInputCandidate { swatchId: string; candidateNumber: number; crop: ReadablePngCrop | null; }
export interface OcrInputProblem { swatchId: string; candidateNumber: number; reason: string; }
export interface OcrStartPlan { valid: OcrInputCandidate[]; skipped: OcrInputProblem[]; reason: string | null; }

export function validateOcrCrop(metadata: PngCropMetadata | null | undefined): string | null {
  if (!metadata) return '缺少 OCR PNG 元数据';
  if (!Number.isInteger(metadata.width) || !Number.isInteger(metadata.height) || metadata.width <= 0 || metadata.height <= 0) return 'OCR 图片像素尺寸无效';
  if (metadata.mimeType !== 'image/png') return 'OCR 图片不是 image/png';
  if (!Number.isFinite(metadata.byteSize) || metadata.byteSize <= 0) return 'OCR PNG Blob 为空';
  return null;
}

/** 允许跳过 preview-invalid，只要至少还有一张有效文字图片即可启动。 */
export function createOcrStartPlan(candidates: OcrInputCandidate[], reviewed: boolean, supportsWebOcr: boolean, taskRunning: boolean): OcrStartPlan {
  if (taskRunning) return { valid: [], skipped: [], reason: '已有 OCR 任务正在运行' };
  if (!supportsWebOcr) return { valid: [], skipped: [], reason: '当前环境不支持 Worker、Canvas 或 Blob' };
  if (!reviewed) return { valid: [], skipped: [], reason: '请先检查并确认文字裁图清晰' };
  const valid: OcrInputCandidate[] = [], skipped: OcrInputProblem[] = [];
  for (const candidate of candidates) {
    const reason = validateOcrCrop(candidate.crop?.metadata);
    if (reason || !candidate.crop?.blob) skipped.push({ swatchId: candidate.swatchId, candidateNumber: candidate.candidateNumber, reason: reason ?? 'OCR PNG Blob 不存在' });
    else valid.push(candidate);
  }
  return { valid, skipped, reason: valid.length ? null : candidates.length ? '没有可识别的有效文字图片' : '没有检测到图例候选' };
}

export function shouldStopForFailures(failures: number, threshold = 3): boolean { return failures >= threshold; }
