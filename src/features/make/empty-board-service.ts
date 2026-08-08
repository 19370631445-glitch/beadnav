import type { BoardBounds } from '@/features/workbench/board-layout';
import { findNextIncomplete } from '@/features/workbench/navigation-order';
import { completeMakeCellWithHistory } from '@/features/make/make-task-service';
import type { PatternMapV1, WorkProgressV1 } from '@/types/pattern';

export interface EmptyBoardLayer {
  slot: number;
  path: string;
  count: number;
}

export interface EmptyBoardRenderModel {
  minorGridPath: string;
  majorGridPath: string;
  completedLayers: EmptyBoardLayer[];
  pendingSelectedPath: string;
  pendingSelectedIndices: number[];
  selectedTotal: number;
  selectedCompleted: number;
}

/**
 * 空板模型只按稳定 slot 分组。displayColor 由 UI 在最终绘制时读取，
 * 不参与筛选、统计或完成状态判断。
 */
export function buildEmptyBoardRenderModel(
  map: PatternMapV1,
  completedCellIndices: readonly number[],
  bounds: BoardBounds,
  physicalBoardRows: number,
  physicalBoardColumns: number,
  selectedSlot: number | null,
): EmptyBoardRenderModel {
  const completed = new Set(completedCellIndices);
  const completedBySlot = new Map<number, { row: number; column: number }[]>();
  const pendingSelectedCells: { row: number; column: number; index: number }[] = [];
  let selectedTotal = 0;
  let selectedCompleted = 0;

  for (let row = bounds.startRow; row < bounds.endRow; row += 1) {
    for (let column = bounds.startColumn; column < bounds.endColumn; column += 1) {
      const index = row * map.columns + column;
      const slot = map.cellPaletteSlots[index];
      const local = { row: row - bounds.startRow, column: column - bounds.startColumn };
      if (completed.has(index) && slot > 0) {
        const group = completedBySlot.get(slot) ?? [];
        group.push(local);
        completedBySlot.set(slot, group);
      }
      if (selectedSlot !== null && slot === selectedSlot) {
        selectedTotal += 1;
        if (completed.has(index)) selectedCompleted += 1;
        else pendingSelectedCells.push({ ...local, index });
      }
    }
  }

  const grid = buildBoardGridPaths(physicalBoardRows, physicalBoardColumns);
  return {
    ...grid,
    completedLayers: [...completedBySlot.entries()].map(([slot, cells]) => ({
      slot,
      count: cells.length,
      path: cellsPath(cells, physicalBoardRows, physicalBoardColumns),
    })),
    pendingSelectedPath: cellsPath(pendingSelectedCells, physicalBoardRows, physicalBoardColumns),
    pendingSelectedIndices: pendingSelectedCells.map((cell) => cell.index),
    selectedTotal,
    selectedCompleted,
  };
}

export function buildBoardGridPaths(rows: number, columns: number) {
  const minor: string[] = [];
  const major: string[] = [];
  for (let column = 0; column <= columns; column += 1) {
    const x = column / columns;
    (column % 10 === 0 ? major : minor).push(`M ${x} 0 L ${x} 1`);
  }
  for (let row = 0; row <= rows; row += 1) {
    const y = row / rows;
    (row % 10 === 0 ? major : minor).push(`M 0 ${y} L 1 ${y}`);
  }
  return { minorGridPath: minor.join(' '), majorGridPath: major.join(' ') };
}

export function emptyBoardPointToGlobalIndex(
  normalizedX: number,
  normalizedY: number,
  bounds: BoardBounds,
  physicalBoardRows: number,
  physicalBoardColumns: number,
  patternColumns: number,
): number | null {
  if (normalizedX < 0 || normalizedX >= 1 || normalizedY < 0 || normalizedY >= 1) return null;
  const localRow = Math.floor(normalizedY * physicalBoardRows);
  const localColumn = Math.floor(normalizedX * physicalBoardColumns);
  const row = bounds.startRow + localRow;
  const column = bounds.startColumn + localColumn;
  if (row >= bounds.endRow || column >= bounds.endColumn) return null;
  return row * patternColumns + column;
}

export function emptyBoardCellPath(index: number, bounds: BoardBounds, physicalBoardRows: number, physicalBoardColumns: number, patternColumns: number) {
  const row = Math.floor(index / patternColumns) - bounds.startRow;
  const column = index % patternColumns - bounds.startColumn;
  if (row < 0 || column < 0 || row >= physicalBoardRows || column >= physicalBoardColumns) return '';
  return cellPath(row, column, physicalBoardRows, physicalBoardColumns);
}

/**
 * 空板导航严格限制在当前实体板。导航顺序复用 WorkProgress 的设置，
 * 并且仅以稳定 slot 判断某格是否属于当前色号。
 */
export function findNextEmptyBoardCell(
  map: PatternMapV1,
  progress: WorkProgressV1,
  slot: number,
  bounds: BoardBounds,
  fromIndex: number | null = progress.selectedCellIndex,
): number | null {
  return findNextIncomplete(map, progress, slot, indicesInBounds(bounds, map.columns), fromIndex);
}

/**
 * “完成并下一颗”的纯业务步骤：只返回新的 WorkProgress，绝不修改 PatternMap。
 * 无下一颗时 selectedCellIndex 设为 null，让界面明确显示当前色号已完成。
 */
export function completeEmptyBoardCellAndFindNext(
  map: PatternMapV1,
  progress: WorkProgressV1,
  slot: number,
  index: number,
  bounds: BoardBounds,
  now = new Date().toISOString(),
): { progress: WorkProgressV1; nextIndex: number | null } {
  if (!indicesInBounds(bounds, map.columns).has(index)) throw new Error('当前格不在正在制作的实体板内。');
  if (map.cellPaletteSlots[index] !== slot) throw new Error('当前格不属于所选色号。');
  const completed = completeMakeCellWithHistory(progress, index, now);
  const nextIndex = findNextEmptyBoardCell(map, completed, slot, bounds, index);
  return {
    progress: {
      ...completed,
      selectedCellIndex: nextIndex,
      updatedAt: now,
    },
    nextIndex,
  };
}

/** 返回某个全局格的板内归一化中心点，供 SVG 视口居中显示导航目标。 */
export function emptyBoardCellCenter(
  index: number,
  bounds: BoardBounds,
  physicalBoardRows: number,
  physicalBoardColumns: number,
  patternColumns: number,
): { x: number; y: number } | null {
  const row = Math.floor(index / patternColumns) - bounds.startRow;
  const column = index % patternColumns - bounds.startColumn;
  if (row < 0 || column < 0 || row >= bounds.rows || column >= bounds.columns) return null;
  return {
    x: (column + .5) / physicalBoardColumns,
    y: (row + .5) / physicalBoardRows,
  };
}

function indicesInBounds(bounds: BoardBounds, patternColumns: number): Set<number> {
  const indices = new Set<number>();
  for (let row = bounds.startRow; row < bounds.endRow; row += 1) {
    for (let column = bounds.startColumn; column < bounds.endColumn; column += 1) {
      indices.add(row * patternColumns + column);
    }
  }
  return indices;
}

function cellsPath(cells: Iterable<{ row: number; column: number }>, rows: number, columns: number) {
  return [...cells].map((cell) => cellPath(cell.row, cell.column, rows, columns)).join(' ');
}

function cellPath(row: number, column: number, rows: number, columns: number) {
  const x0 = column / columns;
  const x1 = (column + 1) / columns;
  const y0 = row / rows;
  const y1 = (row + 1) / rows;
  return `M ${x0} ${y0} L ${x1} ${y0} L ${x1} ${y1} L ${x0} ${y1} Z`;
}
