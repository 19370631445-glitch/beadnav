export interface BoardGrid { boardRowCount: number; boardColumnCount: number; }
export interface BoardBounds { boardRow: number; boardColumn: number; startRow: number; endRow: number; startColumn: number; endColumn: number; rows: number; columns: number; }
export interface BoardCell { boardRow: number; boardColumn: number; row: number; column: number; }

const positive = (value: number, name: string) => { if (!Number.isInteger(value) || value <= 0) throw new Error(`${name} 必须是正整数。`); };

export function calculateBoardGrid(patternRows: number, patternColumns: number, boardRows: number, boardColumns: number): BoardGrid {
  positive(patternRows, '图纸行数'); positive(patternColumns, '图纸列数'); positive(boardRows, '实体板行数'); positive(boardColumns, '实体板列数');
  return { boardRowCount: Math.ceil(patternRows / boardRows), boardColumnCount: Math.ceil(patternColumns / boardColumns) };
}

export function getBoardBounds(boardRow: number, boardColumn: number, patternRows: number, patternColumns: number, boardRows: number, boardColumns: number): BoardBounds {
  const grid = calculateBoardGrid(patternRows, patternColumns, boardRows, boardColumns);
  if (!Number.isInteger(boardRow) || !Number.isInteger(boardColumn) || boardRow < 0 || boardColumn < 0 || boardRow >= grid.boardRowCount || boardColumn >= grid.boardColumnCount) throw new Error('板块坐标越界。');
  const startRow = boardRow * boardRows, startColumn = boardColumn * boardColumns;
  const endRow = Math.min(patternRows, startRow + boardRows), endColumn = Math.min(patternColumns, startColumn + boardColumns);
  return { boardRow, boardColumn, startRow, endRow, startColumn, endColumn, rows: endRow - startRow, columns: endColumn - startColumn };
}

export function globalCellToBoardCell(row: number, column: number, patternRows: number, patternColumns: number, boardRows: number, boardColumns: number): BoardCell {
  if (!Number.isInteger(row) || !Number.isInteger(column) || row < 0 || column < 0 || row >= patternRows || column >= patternColumns) throw new Error('全局格子坐标越界。');
  return { boardRow: Math.floor(row / boardRows), boardColumn: Math.floor(column / boardColumns), row: row % boardRows, column: column % boardColumns };
}

export function boardCellToGlobalCell(boardRow: number, boardColumn: number, row: number, column: number, patternRows: number, patternColumns: number, boardRows: number, boardColumns: number) {
  const bounds = getBoardBounds(boardRow, boardColumn, patternRows, patternColumns, boardRows, boardColumns);
  if (!Number.isInteger(row) || !Number.isInteger(column) || row < 0 || column < 0 || row >= bounds.rows || column >= bounds.columns) return null;
  return { row: bounds.startRow + row, column: bounds.startColumn + column };
}

export function getBoardForGlobalCell(row: number, column: number, patternRows: number, patternColumns: number, boardRows: number, boardColumns: number) { return getBoardBounds(Math.floor(row / boardRows), Math.floor(column / boardColumns), patternRows, patternColumns, boardRows, boardColumns); }
export function getCellsInBoard(boardRow: number, boardColumn: number, patternRows: number, patternColumns: number, boardRows: number, boardColumns: number): number[] { const bounds = getBoardBounds(boardRow, boardColumn, patternRows, patternColumns, boardRows, boardColumns); const indices: number[] = []; for (let row = bounds.startRow; row < bounds.endRow; row += 1) for (let column = bounds.startColumn; column < bounds.endColumn; column += 1) indices.push(row * patternColumns + column); return indices; }
export function getBoardProgress(completed: ReadonlySet<number>, bounds: BoardBounds, patternColumns: number) { let completedCount = 0; for (let row = bounds.startRow; row < bounds.endRow; row += 1) for (let column = bounds.startColumn; column < bounds.endColumn; column += 1) if (completed.has(row * patternColumns + column)) completedCount += 1; const total = bounds.rows * bounds.columns; return { completed: completedCount, total, remaining: total - completedCount, ratio: total ? completedCount / total : 0 }; }
