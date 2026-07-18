import { generateCellsPath, indexToCell } from '@/features/pattern/cell-geometry';
import { validateAnnotationRuntime } from '@/features/pattern/annotation-runtime-validation';
import type { GridCalibration, PaletteEntry, PatternMapV1, PatternProject } from '@/types/pattern';

export interface WorkbenchCoordinate {
  index: number;
  row: number;
  column: number;
}

export interface WorkbenchHighlightModel {
  slot: number | null;
  indices: number[];
  path: string;
  elapsedMs: number;
  pathLength: number;
}

export type WorkbenchEntryAction = 'import' | 'calibrate' | 'annotate' | null;

export interface WorkbenchReadiness {
  ready: boolean;
  action: WorkbenchEntryAction;
  message: string | null;
}

/**
 * 工作台只承认稳定 slot。这里不会读取 code 或 displayColor，因此同色显示的 H18/H22
 * 仍始终被当作两个独立色号。
 */
export function findIndicesForSlot(map: PatternMapV1, slot: number | null): number[] {
  if (!Number.isInteger(slot) || (slot ?? 0) <= 0) return [];
  const indices: number[] = [];
  map.cellPaletteSlots.forEach((cellSlot, index) => {
    if (cellSlot === slot) indices.push(index);
  });
  return indices;
}

/** 把同一色号的所有格子合并为一个 SVG Path；不会创建 rows × columns 个组件。 */
export function buildWorkbenchHighlight(map: PatternMapV1, calibration: GridCalibration, slot: number | null): WorkbenchHighlightModel {
  const start = now();
  const indices = findIndicesForSlot(map, slot);
  const path = indices.length ? generateCellsPath(indices, map.rows, map.columns, calibration) : '';
  return { slot, indices, path, elapsedMs: now() - start, pathLength: path.length };
}

export function coordinatesForSlot(map: PatternMapV1, slot: number | null, sort: 'row' | 'column'): WorkbenchCoordinate[] {
  const result = findIndicesForSlot(map, slot).map((index) => ({ index, ...indexToCell(index, map.columns) }));
  return result.sort((left, right) => sort === 'row'
    ? left.row - right.row || left.column - right.column
    : left.column - right.column || left.row - right.row);
}

export function countForEntry(map: PatternMapV1, entry: PaletteEntry): number {
  return findIndicesForSlot(map, entry.slot).length;
}

/** 为只读页面提供面向用户的前置条件，不把底层异常直接暴露给用户。 */
export function getWorkbenchReadiness(project: PatternProject, map: PatternMapV1 | null): WorkbenchReadiness {
  if (!project.image) return { ready: false, action: 'import', message: '请先导入图纸，再进入拼豆工作台。' };
  if (!project.gridCalibration) return { ready: false, action: 'calibrate', message: '请先完成图纸网格校准，再进入拼豆工作台。' };
  if (!map) return { ready: false, action: 'annotate', message: '请先添加色号并标注至少一个图纸格子。' };
  const issue = validateAnnotationRuntime(map, project.gridCalibration, project.image);
  if (issue) return { ready: false, action: 'annotate', message: `图纸标注数据需要修复：${issue}` };
  if (!map.palette.length) return { ready: false, action: 'annotate', message: '请先在“标注色号”页面添加至少一个色号。' };
  return { ready: true, action: null, message: null };
}

function now(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
}
