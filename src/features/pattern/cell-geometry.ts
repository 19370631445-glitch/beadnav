import type { GridCalibration, GridPoint } from '@/types/pattern';

export interface PatternViewport { originX: number; originY: number; zoom: number; panX: number; panY: number; containOffsetX: number; containOffsetY: number; displayedImageWidth: number; displayedImageHeight: number; }
export interface GridCoordinate { u: number; v: number; }
export type GridMappingFailureReason = 'invalid_viewport' | 'outside_image_bounds' | 'outside_calibration_quadrilateral' | 'inverse_mapping_failed';
export interface ViewportGridMapping { imagePoint: GridPoint | null; normalizedImagePoint: GridPoint | null; coordinate: GridCoordinate | null; reason: GridMappingFailureReason | null; }
const clamp01 = (value: number) => Math.max(0, Math.min(1, value));

export const isCellInBounds = (row: number, column: number, rows: number, columns: number) => Number.isInteger(row) && Number.isInteger(column) && row >= 0 && column >= 0 && row < rows && column < columns;
export function cellToIndex(row: number, column: number, columns: number): number { if (!isCellInBounds(row, column, Number.MAX_SAFE_INTEGER, columns)) throw new Error('单元格坐标越界。'); return row * columns + column; }
export function indexToCell(index: number, columns: number) { if (!Number.isInteger(index) || index < 0 || !Number.isInteger(columns) || columns <= 0) throw new Error('单元格索引无效。'); return { row: Math.floor(index / columns), column: index % columns }; }
export function bilinearPoint(calibration: GridCalibration, u: number, v: number): GridPoint { const top = lerp(calibration.topLeft, calibration.topRight, u); const bottom = lerp(calibration.bottomLeft, calibration.bottomRight, u); return lerp(top, bottom, v); }
export function getCellPolygon(row: number, column: number, rows: number, columns: number, calibration: GridCalibration): GridPoint[] { if (!isCellInBounds(row, column, rows, columns)) throw new Error('单元格坐标越界。'); const u0 = column / columns, u1 = (column + 1) / columns, v0 = row / rows, v1 = (row + 1) / rows; return [bilinearPoint(calibration, u0, v0), bilinearPoint(calibration, u1, v0), bilinearPoint(calibration, u1, v1), bilinearPoint(calibration, u0, v1)]; }
export function getCellCenter(row: number, column: number, rows: number, columns: number, calibration: GridCalibration) { return bilinearPoint(calibration, (column + .5) / columns, (row + .5) / rows); }
export const clampCellCoordinate = (coordinate: number, count: number) => Math.max(0, Math.min(count - 1, Math.floor(coordinate)));
export function gridCoordinateToCell(coordinate: GridCoordinate, rows: number, columns: number) { if (coordinate.u < 0 || coordinate.u > 1 || coordinate.v < 0 || coordinate.v > 1) return null; return { row: clampCellCoordinate(coordinate.v * rows, rows), column: clampCellCoordinate(coordinate.u * columns, columns) }; }

/** 屏幕点击反变换到图片中的归一化点，然后以有上限的 Newton-Raphson 求四边形逆双线性映射。 */
export function viewportPointToImageCoordinate(point: GridPoint, viewport: PatternViewport): GridPoint | null {
  if (viewport.zoom <= 0 || viewport.displayedImageWidth <= 0 || viewport.displayedImageHeight <= 0) return null;
  // offset 和 pan 都是屏幕坐标，必须在除以 zoom 前先移除。
  return { x: (point.x - viewport.originX - viewport.panX - viewport.containOffsetX) / viewport.zoom, y: (point.y - viewport.originY - viewport.panY - viewport.containOffsetY) / viewport.zoom };
}
export function mapViewportPointToGrid(point: GridPoint, viewport: PatternViewport, calibration: GridCalibration): ViewportGridMapping {
  const imagePoint = viewportPointToImageCoordinate(point, viewport);
  if (!imagePoint) return { imagePoint: null, normalizedImagePoint: null, coordinate: null, reason: 'invalid_viewport' };
  const normalizedImagePoint = { x: imagePoint.x / viewport.displayedImageWidth, y: imagePoint.y / viewport.displayedImageHeight };
  if (normalizedImagePoint.x < 0 || normalizedImagePoint.x > 1 || normalizedImagePoint.y < 0 || normalizedImagePoint.y > 1) return { imagePoint, normalizedImagePoint, coordinate: null, reason: 'outside_image_bounds' };
  if (!isPointInQuadrilateral(normalizedImagePoint, calibration)) return { imagePoint, normalizedImagePoint, coordinate: null, reason: 'outside_calibration_quadrilateral' };
  const coordinate = inverseBilinear(calibration, normalizedImagePoint);
  return { imagePoint, normalizedImagePoint, coordinate, reason: coordinate ? null : 'inverse_mapping_failed' };
}
export function viewportPointToGridCoordinate(point: GridPoint, viewport: PatternViewport, calibration: GridCalibration): GridCoordinate | null {
  return mapViewportPointToGrid(point, viewport, calibration).coordinate;
}
export function findCellAtViewportPoint(point: GridPoint, viewport: PatternViewport, calibration: GridCalibration) { const coordinate = viewportPointToGridCoordinate(point, viewport, calibration); return coordinate ? gridCoordinateToCell(coordinate, calibration.rows, calibration.columns) : null; }
export function generateCellPath(row: number, column: number, rows: number, columns: number, calibration: GridCalibration): string { return pathForPoints(getCellPolygon(row, column, rows, columns, calibration)); }
export function generateCellsPath(indices: Iterable<number>, rows: number, columns: number, calibration: GridCalibration): string { return [...indices].map((index) => { const cell = indexToCell(index, columns); return isCellInBounds(cell.row, cell.column, rows, columns) ? generateCellPath(cell.row, cell.column, rows, columns, calibration) : ''; }).join(''); }
export function calculateCellNeighborhood(row: number, column: number, rows: number, columns: number, radius = 2) { const result: { row: number; column: number }[] = []; for (let r = Math.max(0, row - radius); r <= Math.min(rows - 1, row + radius); r += 1) for (let c = Math.max(0, column - radius); c <= Math.min(columns - 1, column + radius); c += 1) result.push({ row: r, column: c }); return result; }

function isPointInQuadrilateral(point: GridPoint, calibration: GridCalibration): boolean {
  const polygon = [calibration.topLeft, calibration.topRight, calibration.bottomRight, calibration.bottomLeft];
  let inside = false;
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index, index += 1) {
    const current = polygon[index]; const prior = polygon[previous];
    const cross = (point.y - current.y) * (prior.x - current.x) - (point.x - current.x) * (prior.y - current.y);
    const withinX = point.x >= Math.min(current.x, prior.x) - 1e-7 && point.x <= Math.max(current.x, prior.x) + 1e-7;
    const withinY = point.y >= Math.min(current.y, prior.y) - 1e-7 && point.y <= Math.max(current.y, prior.y) + 1e-7;
    if (Math.abs(cross) < 1e-7 && withinX && withinY) return true;
    const intersects = (current.y > point.y) !== (prior.y > point.y) && point.x < (prior.x - current.x) * (point.y - current.y) / (prior.y - current.y) + current.x;
    if (intersects) inside = !inside;
  }
  return inside;
}
function inverseBilinear(calibration: GridCalibration, target: GridPoint): GridCoordinate | null { let u = .5; let v = .5; const epsilon = 1e-7; for (let iteration = 0; iteration < 20; iteration += 1) { const point = bilinearPoint(calibration, u, v); const errorX = point.x - target.x, errorY = point.y - target.y; if (Math.hypot(errorX, errorY) < epsilon) return u >= -epsilon && u <= 1 + epsilon && v >= -epsilon && v <= 1 + epsilon ? { u: clamp01(u), v: clamp01(v) } : null; const du = derivativeU(calibration, v), dv = derivativeV(calibration, u); const determinant = du.x * dv.y - du.y * dv.x; if (Math.abs(determinant) < 1e-10) return null; u -= (errorX * dv.y - errorY * dv.x) / determinant; v -= (du.x * errorY - du.y * errorX) / determinant; } return null; }
function derivativeU(c: GridCalibration, v: number): GridPoint { return { x: (1 - v) * (c.topRight.x - c.topLeft.x) + v * (c.bottomRight.x - c.bottomLeft.x), y: (1 - v) * (c.topRight.y - c.topLeft.y) + v * (c.bottomRight.y - c.bottomLeft.y) }; }
function derivativeV(c: GridCalibration, u: number): GridPoint { return { x: (1 - u) * (c.bottomLeft.x - c.topLeft.x) + u * (c.bottomRight.x - c.topRight.x), y: (1 - u) * (c.bottomLeft.y - c.topLeft.y) + u * (c.bottomRight.y - c.topRight.y) }; }
const lerp = (a: GridPoint, b: GridPoint, value: number): GridPoint => ({ x: a.x + (b.x - a.x) * value, y: a.y + (b.y - a.y) * value });
const pathForPoints = (points: GridPoint[]) => `M ${points.map((point) => `${point.x} ${point.y}`).join(' L ')} Z`;
