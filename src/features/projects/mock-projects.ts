import type { PaletteColor, PatternCell, PatternProject } from '@/types/pattern';

const palette: PaletteColor[] = [
  { id: 'h18', code: 'H18', displayColor: '#F5D6C8', expectedCount: 12, actualCount: 12 },
  { id: 'h22', code: 'H22', displayColor: '#F0C8BA', expectedCount: 10, actualCount: 10 },
  { id: 'c12', code: 'C12', displayColor: '#6A7B9A', expectedCount: 8, actualCount: 8 },
  { id: 'f5', code: 'F5', displayColor: '#F1B53B', expectedCount: 6, actualCount: 6 },
];

const cellCodes = ['H18', 'H22', 'C12', 'F5', 'H18', 'H22', 'C12', 'F5'];

const cells: PatternCell[] = cellCodes.map((colorCode, index) => ({
  row: Math.floor(index / 4) + 1,
  column: (index % 4) + 1,
  colorCode,
  recognitionSource: 'manual',
  confidence: 1,
  // 特意让 H18 和 H22 的剩余数量不同，验证色号不会按显示颜色合并。
  status: index === 0 || index === 2 ? 'completed' : 'pending',
}));

/** 仅用于单元测试的 fixture，正式页面不再导入它。 */
export const mockProjects: PatternProject[] = [
  {
    id: 'sample-sakura',
    name: '樱花小屋',
    createdAt: '2026-07-10T09:00:00.000Z',
    updatedAt: '2026-07-13T08:30:00.000Z',
    schemaVersion: 1,
    image: null,
    gridCalibration: null,
    rows: 32,
    columns: 32,
    boardRows: 16,
    boardColumns: 16,
    palette,
    cells,
    currentBoard: { row: 1, column: 1 },
    completionProgress: { completedCells: 2, totalCells: 8, lastWorkedAt: '2026-07-13T08:30:00.000Z' },
  },
  {
    id: 'sample-fox',
    name: '像素狐狸',
    createdAt: '2026-07-08T12:00:00.000Z',
    updatedAt: '2026-07-11T15:00:00.000Z',
    schemaVersion: 1,
    image: null,
    gridCalibration: null,
    rows: 24,
    columns: 24,
    boardRows: 16,
    boardColumns: 16,
    palette: palette.slice(0, 3),
    cells: cells.slice(0, 6),
    currentBoard: { row: 1, column: 1 },
    completionProgress: { completedCells: 0, totalCells: 6 },
  },
];
