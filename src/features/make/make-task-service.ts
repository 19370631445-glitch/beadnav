import type { BoardBounds, BoardGrid } from '@/features/workbench/board-layout';
import { getBoardBounds } from '@/features/workbench/board-layout';
import { toggleCompleted } from '@/features/workbench/completion-map';
import type { PaletteEntry, PatternMapV1, WorkProgressV1 } from '@/types/pattern';

export type MakeTaskStatus = 'not-started' | 'in-progress' | 'current-board-complete' | 'all-complete';
export type MakeTaskFilter = 'all' | 'unfinished' | 'in-progress' | 'completed';
export type MakeTaskSort = 'current-order' | 'remaining' | 'code';

export interface MakeColorTask {
  entry: PaletteEntry;
  total: number;
  completed: number;
  remaining: number;
  currentBoardTotal: number;
  currentBoardCompleted: number;
  currentBoardRemaining: number;
  status: MakeTaskStatus;
  paletteOrder: number;
}

export interface MakeProgressSummary {
  overall: MakeCount;
  currentBoard: MakeCount;
  currentColor: MakeCount;
  completedColors: number;
  totalColors: number;
}

export interface MakeCount {
  completed: number;
  total: number;
  remaining: number;
  ratio: number;
}

export interface MakeJumpResult {
  index: number;
  row: number;
  column: number;
}

export interface MakeCellPressResult {
  progress: WorkProgressV1;
  completed: boolean;
  reason: 'selected-only' | 'completed' | 'different-slot' | 'already-completed';
}

export const MAKE_UNDO_LIMIT = 40;

/**
 * 一次遍历 PatternMap 构建所有颜色任务。统计只认稳定 slot，slot 0（未标注）不算需要制作的豆。
 */
export function buildMakeColorTasks(map: PatternMapV1, completedCellIndices: readonly number[], bounds: BoardBounds): MakeColorTask[] {
  const completed = new Set(completedCellIndices);
  const taskBySlot = new Map<number, MakeColorTask>();
  map.palette.forEach((entry, paletteOrder) => {
    taskBySlot.set(entry.slot, {
      entry,
      total: 0,
      completed: 0,
      remaining: 0,
      currentBoardTotal: 0,
      currentBoardCompleted: 0,
      currentBoardRemaining: 0,
      status: 'not-started',
      paletteOrder,
    });
  });

  map.cellPaletteSlots.forEach((slot, index) => {
    if (slot <= 0) return;
    const task = taskBySlot.get(slot);
    if (!task) return;
    const row = Math.floor(index / map.columns);
    const column = index % map.columns;
    const inCurrentBoard = row >= bounds.startRow && row < bounds.endRow && column >= bounds.startColumn && column < bounds.endColumn;
    task.total += 1;
    if (completed.has(index)) task.completed += 1;
    if (inCurrentBoard) {
      task.currentBoardTotal += 1;
      if (completed.has(index)) task.currentBoardCompleted += 1;
    }
  });

  return [...taskBySlot.values()].filter((task) => task.total > 0).map((task) => {
    task.remaining = task.total - task.completed;
    task.currentBoardRemaining = task.currentBoardTotal - task.currentBoardCompleted;
    task.status = makeTaskStatus(task);
    return task;
  });
}

export function filterAndSortMakeTasks(tasks: MakeColorTask[], filter: MakeTaskFilter, sort: MakeTaskSort): MakeColorTask[] {
  const filtered = tasks.filter((task) => {
    if (filter === 'unfinished') return task.remaining > 0;
    if (filter === 'in-progress') return task.status === 'in-progress' || task.status === 'current-board-complete';
    if (filter === 'completed') return task.status === 'all-complete';
    return true;
  });
  return [...filtered].sort((left, right) => {
    if (sort === 'remaining') return right.remaining - left.remaining || left.entry.slot - right.entry.slot;
    if (sort === 'code') return left.entry.code.localeCompare(right.entry.code, undefined, { numeric: true, sensitivity: 'base' }) || left.entry.slot - right.entry.slot;
    return left.paletteOrder - right.paletteOrder;
  });
}

/** 当前板优先、全局剩余量降序、slot 升序，规则简单且完全确定。 */
export function recommendNextMakeTask(tasks: MakeColorTask[], currentSlot: number | null): MakeColorTask | null {
  return [...tasks]
    .filter((task) => task.entry.slot !== currentSlot && task.currentBoardRemaining > 0)
    .sort((left, right) => right.remaining - left.remaining || left.entry.slot - right.entry.slot)[0] ?? null;
}

export function buildMakeProgressSummary(tasks: MakeColorTask[], selectedSlot: number | null): MakeProgressSummary {
  const overall = count(tasks.reduce((sum, task) => sum + task.completed, 0), tasks.reduce((sum, task) => sum + task.total, 0));
  const currentBoard = count(tasks.reduce((sum, task) => sum + task.currentBoardCompleted, 0), tasks.reduce((sum, task) => sum + task.currentBoardTotal, 0));
  const selected = tasks.find((task) => task.entry.slot === selectedSlot);
  return {
    overall,
    currentBoard,
    currentColor: count(selected?.completed ?? 0, selected?.total ?? 0),
    completedColors: tasks.filter((task) => task.status === 'all-complete').length,
    totalColors: tasks.length,
  };
}

export function jumpToMakeCell(rowInput: string | number, columnInput: string | number, rows: number, columns: number): MakeJumpResult {
  const row = Number(rowInput);
  const column = Number(columnInput);
  if (!Number.isInteger(row) || !Number.isInteger(column)) throw new Error('行和列必须是整数。');
  if (row < 1 || row > rows || column < 1 || column > columns) throw new Error(`位置超出范围：行应为 1–${rows}，列应为 1–${columns}。`);
  return { index: (row - 1) * columns + column - 1, row: row - 1, column: column - 1 };
}

export function completeMakeCellWithHistory(progress: WorkProgressV1, index: number, now = new Date().toISOString()): WorkProgressV1 {
  if (progress.completedCellIndices.includes(index)) return progress;
  const completed = toggleCompleted(progress, index, true, now);
  return {
    ...completed,
    makeUndoHistory: [...(progress.makeUndoHistory ?? []), index].slice(-MAKE_UNDO_LIMIT),
  };
}

/** 模式 B 永远只选中；模式 A 也只有点中当前稳定 slot 的未完成格才会写进度。 */
export function applyMakeCellPress(
  map: PatternMapV1,
  progress: WorkProgressV1,
  index: number,
  completionMode: 'tap' | 'button',
  now = new Date().toISOString(),
): MakeCellPressResult {
  const selected = { ...progress, selectedCellIndex: index, updatedAt: now };
  if (completionMode === 'button') return { progress: selected, completed: false, reason: 'selected-only' };
  if (progress.completedCellIndices.includes(index)) return { progress: selected, completed: false, reason: 'already-completed' };
  if (progress.currentPaletteSlot === null || map.cellPaletteSlots[index] !== progress.currentPaletteSlot) {
    return { progress: selected, completed: false, reason: 'different-slot' };
  }
  return { progress: { ...completeMakeCellWithHistory(progress, index, now), selectedCellIndex: index }, completed: true, reason: 'completed' };
}

export function undoLastMakeCompletion(progress: WorkProgressV1, now = new Date().toISOString()): { progress: WorkProgressV1; index: number | null } {
  const history = [...(progress.makeUndoHistory ?? [])];
  const completed = new Set(progress.completedCellIndices);
  let index: number | null = null;
  while (history.length > 0 && index === null) {
    const candidate = history.pop()!;
    if (completed.has(candidate)) index = candidate;
  }
  if (index === null) return { progress: { ...progress, makeUndoHistory: history }, index: null };
  const undone = toggleCompleted(progress, index, false, now);
  return {
    progress: { ...undone, makeUndoHistory: history, selectedCellIndex: index },
    index,
  };
}

export function makeBoardLabel(boardRow: number, boardColumn: number, grid: BoardGrid): string {
  const number = boardRow * grid.boardColumnCount + boardColumn + 1;
  if (grid.boardRowCount === 1 && grid.boardColumnCount === 1) return '板 1：整板';
  if (grid.boardRowCount === 2 && grid.boardColumnCount === 2) {
    return `板 ${number}：${[['左上', '右上'], ['左下', '右下']][boardRow][boardColumn]}`;
  }
  return `板 ${number}：第 ${boardRow + 1} 行 / 第 ${boardColumn + 1} 列`;
}

export function boardForMakeIndex(index: number, map: PatternMapV1, boardRows: number, boardColumns: number) {
  const row = Math.floor(index / map.columns);
  const column = index % map.columns;
  return getBoardBounds(Math.floor(row / boardRows), Math.floor(column / boardColumns), map.rows, map.columns, boardRows, boardColumns);
}

function makeTaskStatus(task: MakeColorTask): MakeTaskStatus {
  if (task.remaining === 0) return 'all-complete';
  if (task.currentBoardTotal > 0 && task.currentBoardRemaining === 0) return 'current-board-complete';
  if (task.completed === 0) return 'not-started';
  return 'in-progress';
}

function count(completed: number, total: number): MakeCount {
  return { completed, total, remaining: total - completed, ratio: total ? completed / total : 0 };
}
