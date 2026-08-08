import type { ContainLayout } from '@/features/calibration/grid-geometry';
import type { GridPoint, NormalizedRect } from '@/types/pattern';

/** 图例编辑器的单一坐标变换。所有输入、边框和手柄都必须经过这里。 */
export interface LegendViewportTransform {
  contain: ContainLayout;
  zoom: number;
  panX: number;
  panY: number;
}

export interface SourcePixelRect { x: number; y: number; width: number; height: number; }

export function normalizedImagePointToViewport(point: GridPoint, transform: LegendViewportTransform): GridPoint {
  const { contain, zoom, panX, panY } = transform;
  return {
    x: contain.offsetX + panX + point.x * contain.displayedImageWidth * zoom,
    y: contain.offsetY + panY + point.y * contain.displayedImageHeight * zoom,
  };
}

export function viewportPointToNormalizedImage(point: GridPoint, transform: LegendViewportTransform): GridPoint | null {
  const { contain, zoom, panX, panY } = transform;
  const x = (point.x - contain.offsetX - panX) / (contain.displayedImageWidth * zoom);
  const y = (point.y - contain.offsetY - panY) / (contain.displayedImageHeight * zoom);
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) return null;
  return { x, y };
}

export function normalizedBoundsCorners(bounds: NormalizedRect): Record<'topLeft' | 'topRight' | 'bottomRight' | 'bottomLeft', GridPoint> {
  return {
    topLeft: { x: bounds.x, y: bounds.y },
    topRight: { x: bounds.x + bounds.width, y: bounds.y },
    bottomRight: { x: bounds.x + bounds.width, y: bounds.y + bounds.height },
    bottomLeft: { x: bounds.x, y: bounds.y + bounds.height },
  };
}

export function normalizedBoundsToViewportCorners(bounds: NormalizedRect, transform: LegendViewportTransform) {
  const corners = normalizedBoundsCorners(bounds);
  return {
    topLeft: normalizedImagePointToViewport(corners.topLeft, transform),
    topRight: normalizedImagePointToViewport(corners.topRight, transform),
    bottomRight: normalizedImagePointToViewport(corners.bottomRight, transform),
    bottomLeft: normalizedImagePointToViewport(corners.bottomLeft, transform),
  };
}

export function normalizedBoundsToSourcePixelRect(bounds: NormalizedRect, sourceWidth: number, sourceHeight: number): SourcePixelRect {
  const left = Math.max(0, Math.min(sourceWidth, Math.floor(bounds.x * sourceWidth)));
  const top = Math.max(0, Math.min(sourceHeight, Math.floor(bounds.y * sourceHeight)));
  const right = Math.max(left, Math.min(sourceWidth, Math.ceil((bounds.x + bounds.width) * sourceWidth)));
  const bottom = Math.max(top, Math.min(sourceHeight, Math.ceil((bounds.y + bounds.height) * sourceHeight)));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export function sourcePixelRectToNormalizedBounds(rect: SourcePixelRect, sourceWidth: number, sourceHeight: number): NormalizedRect {
  return { x: rect.x / sourceWidth, y: rect.y / sourceHeight, width: rect.width / sourceWidth, height: rect.height / sourceHeight };
}

export function isReadableSourceCrop(rect: SourcePixelRect, minimumSide = 8): boolean {
  return Number.isInteger(rect.x) && Number.isInteger(rect.y) && Number.isInteger(rect.width) && Number.isInteger(rect.height)
    && rect.x >= 0 && rect.y >= 0 && rect.width >= minimumSide && rect.height >= minimumSide;
}

/** 用被拖动的四角之一重建矩形，其他三个角保持不动。 */
export function moveLegendBoundsCorner(bounds: NormalizedRect, corner: keyof ReturnType<typeof normalizedBoundsCorners>, point: GridPoint, minimumSize = .03): NormalizedRect {
  const clamp = (value: number) => Math.max(0, Math.min(1, value));
  const left = bounds.x; const top = bounds.y; const right = bounds.x + bounds.width; const bottom = bounds.y + bounds.height;
  if (corner === 'topLeft') return { x: Math.min(clamp(point.x), right - minimumSize), y: Math.min(clamp(point.y), bottom - minimumSize), width: right - Math.min(clamp(point.x), right - minimumSize), height: bottom - Math.min(clamp(point.y), bottom - minimumSize) };
  if (corner === 'topRight') return { x: left, y: Math.min(clamp(point.y), bottom - minimumSize), width: Math.max(minimumSize, clamp(point.x) - left), height: bottom - Math.min(clamp(point.y), bottom - minimumSize) };
  if (corner === 'bottomRight') return { x: left, y: top, width: Math.max(minimumSize, clamp(point.x) - left), height: Math.max(minimumSize, clamp(point.y) - top) };
  return { x: Math.min(clamp(point.x), right - minimumSize), y: top, width: right - Math.min(clamp(point.x), right - minimumSize), height: Math.max(minimumSize, clamp(point.y) - top) };
}
