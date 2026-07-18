import type { GridCalibration, GridPoint } from '@/types/pattern';

export const MIN_GRID_COUNT = 1;
export const MAX_GRID_COUNT = 300;
export const MIN_CALIBRATION_AREA = 0.001;

export function validateGridCount(value: number, label: string): string | null {
  if (!Number.isInteger(value) || value < MIN_GRID_COUNT || value > MAX_GRID_COUNT) return `${label}必须是 ${MIN_GRID_COUNT} 到 ${MAX_GRID_COUNT} 的整数。`;
  return null;
}

export function validateCalibration(calibration: GridCalibration): string | null {
  if (calibration.sourceImageWidth <= 0 || calibration.sourceImageHeight <= 0) return '原始图片尺寸无效。';
  const rowError = validateGridCount(calibration.rows, '行数'); if (rowError) return rowError;
  const columnError = validateGridCount(calibration.columns, '列数'); if (columnError) return columnError;
  const points = [calibration.topLeft, calibration.topRight, calibration.bottomRight, calibration.bottomLeft];
  if (points.some((point) => point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1)) return '角点必须位于图片范围内。';
  if (detectSelfIntersection(points)) return '选区边框相交，请按左上、右上、右下、左下调整角点。';
  if (calculateQuadrilateralArea(points) < MIN_CALIBRATION_AREA) return '选区面积过小，请扩大图案区域。';
  return null;
}

export function calculateQuadrilateralArea(points: GridPoint[]): number { return Math.abs(points.reduce((sum, p, i) => sum + p.x * points[(i + 1) % 4].y - points[(i + 1) % 4].x * p.y, 0) / 2); }
export function detectSelfIntersection([a,b,c,d]: GridPoint[]): boolean { return segmentsIntersect(a,b,c,d) || segmentsIntersect(b,c,d,a); }
function segmentsIntersect(a: GridPoint,b: GridPoint,c: GridPoint,d: GridPoint) { const cross=(p:GridPoint,q:GridPoint,r:GridPoint)=>(q.x-p.x)*(r.y-p.y)-(q.y-p.y)*(r.x-p.x); const ab1=cross(a,b,c),ab2=cross(a,b,d),cd1=cross(c,d,a),cd2=cross(c,d,b); return ab1*ab2<0&&cd1*cd2<0; }
