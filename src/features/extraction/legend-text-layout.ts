import type { NormalizedRect } from '@/types/pattern';

export type TextPreviewVariant = 'source' | 'enlarged-color' | 'grayscale' | 'binary';
export type TextForegroundMode = 'dark-text-on-light' | 'light-text-on-dark-inverted';

export interface LegendTextBounds { codeBounds: NormalizedRect; countBounds: NormalizedRect; ocrBounds: NormalizedRect; }
const clamp = (value: number, minimum = 0, maximum = 1) => Math.max(minimum, Math.min(maximum, value));
const withinImage = (bounds: NormalizedRect): NormalizedRect => { const x = clamp(bounds.x), y = clamp(bounds.y); return { x, y, width: clamp(bounds.width, 0, 1 - x), height: clamp(bounds.height, 0, 1 - y) }; };
const withinCard = (bounds: NormalizedRect, card: NormalizedRect): NormalizedRect => {
  const x = clamp(bounds.x, card.x, card.x + card.width), y = clamp(bounds.y, card.y, card.y + card.height);
  return withinImage({ x, y, width: clamp(bounds.width, 0, card.x + card.width - x), height: clamp(bounds.height, 0, card.y + card.height - y) });
};

/** 左侧色号、右侧数量分别裁图；色号范围含安全边距，避免切掉 H18 的首尾字符。 */
export function deriveLegendTextBounds(cardBounds: NormalizedRect): LegendTextBounds {
  const padX = Math.max(cardBounds.width * .06, .002), padY = Math.max(cardBounds.height * .12, .002);
  const textY = cardBounds.y + cardBounds.height * .12 - padY, textHeight = cardBounds.height * .62 + padY * 2;
  const codeBounds = withinCard({ x: cardBounds.x + cardBounds.width * .04 - padX, y: textY, width: cardBounds.width * .53 + padX * 2, height: textHeight }, cardBounds);
  const countBounds = withinCard({ x: cardBounds.x + cardBounds.width * .57 - padX, y: textY, width: cardBounds.width * .39 + padX * 2, height: textHeight }, cardBounds);
  return { codeBounds, countBounds, ocrBounds: codeBounds };
}

/** 真实 Canvas 放大：至少 6 倍，且最短边达到 96 像素。 */
export function calculateTextUpscale(width: number, height: number, minimumShortSide = 96, preferredScale = 8): number {
  const shortSide = Math.min(width, height);
  return !Number.isFinite(shortSide) || shortSide <= 0 ? preferredScale : Math.max(6, preferredScale, Math.ceil(minimumShortSide / shortSide));
}
export function chooseTextForegroundMode(averageLuminance: number): TextForegroundMode { return averageLuminance < 128 ? 'light-text-on-dark-inverted' : 'dark-text-on-light'; }
export function canRunLegendOcr(previewCount: number, expectedCount: number, allPreviewsValid: boolean, reviewed: boolean): boolean { return expectedCount > 0 && previewCount === expectedCount && allPreviewsValid && reviewed; }
export function movePreviewIndex(current: number, total: number, direction: -1 | 1): number { return total <= 0 ? 0 : (current + direction + total) % total; }
