import { gridCoordinateToCell, mapViewportPointToGrid, type PatternViewport } from '@/features/pattern/cell-geometry';
import type { GridCalibration, GridPoint } from '@/types/pattern';

export const REVIEW_MIN_ZOOM = 1;
export const REVIEW_MAX_ZOOM = 12;
export const REVIEW_FOCUS_ZOOM = 5;

export interface ReviewViewTransform {
  zoom: number;
  panX: number;
  panY: number;
}

const clampZoom = (value: number) => Math.max(REVIEW_MIN_ZOOM, Math.min(REVIEW_MAX_ZOOM, value));

/** 围绕指针缩放，保证缩放前后指针下方仍是同一个图片点。 */
export function zoomReviewAtPoint(
  current: ReviewViewTransform,
  nextZoomValue: number,
  pointer: GridPoint,
  containOffset: GridPoint,
): ReviewViewTransform {
  const nextZoom = clampZoom(nextZoomValue);
  const imageX = (pointer.x - containOffset.x - current.panX) / current.zoom;
  const imageY = (pointer.y - containOffset.y - current.panY) / current.zoom;
  return {
    zoom: nextZoom,
    panX: pointer.x - containOffset.x - imageX * nextZoom,
    panY: pointer.y - containOffset.y - imageY * nextZoom,
  };
}

/** 将归一化图片点居中；用于点击格子后自动定位。 */
export function centerReviewPoint(
  normalizedPoint: GridPoint,
  viewportSize: { width: number; height: number },
  displayedImageSize: { width: number; height: number },
  containOffset: GridPoint,
  requestedZoom = REVIEW_FOCUS_ZOOM,
): ReviewViewTransform {
  const zoom = clampZoom(requestedZoom);
  return {
    zoom,
    panX: viewportSize.width / 2 - containOffset.x - normalizedPoint.x * displayedImageSize.width * zoom,
    panY: viewportSize.height / 2 - containOffset.y - normalizedPoint.y * displayedImageSize.height * zoom,
  };
}

export function createReviewPatternViewport(
  transform: ReviewViewTransform,
  contain: { offsetX: number; offsetY: number; displayedImageWidth: number; displayedImageHeight: number },
): PatternViewport {
  return {
    originX: 0,
    originY: 0,
    zoom: transform.zoom,
    panX: transform.panX,
    panY: transform.panY,
    containOffsetX: contain.offsetX,
    containOffsetY: contain.offsetY,
    displayedImageWidth: contain.displayedImageWidth,
    displayedImageHeight: contain.displayedImageHeight,
  };
}

export function findReviewCellAtPoint(
  point: GridPoint,
  viewport: PatternViewport,
  calibration: GridCalibration,
  rows: number,
  columns: number,
): { row: number; column: number; index: number } | null {
  const mapping = mapViewportPointToGrid(point, viewport, calibration);
  const cell = mapping.coordinate ? gridCoordinateToCell(mapping.coordinate, rows, columns) : null;
  return cell ? { ...cell, index: cell.row * columns + cell.column } : null;
}

/** 宽度和原图比例共同决定查看器高度；contain 初始状态始终展示完整图片。 */
export function calculateReviewViewportHeight(width: number, sourceWidth: number, sourceHeight: number, screenHeight: number) {
  if (width <= 0 || sourceWidth <= 0 || sourceHeight <= 0) return Math.max(360, Math.round(screenHeight * .65));
  return Math.max(360, Math.min(Math.round(screenHeight * .78), Math.round(width * sourceHeight / sourceWidth)));
}
