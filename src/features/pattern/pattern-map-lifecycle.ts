import type { GridCalibration } from '@/types/pattern';

/**
 * 只有图纸总行列数发生变化，原有一维 slot 数组才会失去语义，必须要求用户确认后清除。
 * 单独调整四角只改变坐标映射，不改变 row * columns 索引，因此可以保留标注。
 */
export function requiresPatternMapClearForCalibration(
  existing: GridCalibration | null,
  nextRows: number,
  nextColumns: number,
  hasPatternMap: boolean,
): boolean {
  return hasPatternMap && existing !== null && (existing.rows !== nextRows || existing.columns !== nextColumns);
}
