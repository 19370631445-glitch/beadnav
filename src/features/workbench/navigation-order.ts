import type { NavigationOrder, PatternMapV1, WorkProgressV1 } from '@/types/pattern';

export function orderedIndices(rows: number, columns: number, order: NavigationOrder): number[] { const result: number[] = []; if (order === 'column-major') { for (let column = 0; column < columns; column += 1) for (let row = 0; row < rows; row += 1) result.push(row * columns + column); return result; } for (let row = 0; row < rows; row += 1) { const forward = order === 'row-major' || row % 2 === 0; for (let offset = 0; offset < columns; offset += 1) { const column = forward ? offset : columns - 1 - offset; result.push(row * columns + column); } } return result; }
export function findNextIncomplete(map: PatternMapV1, progress: WorkProgressV1, slot: number, allowed: ReadonlySet<number>, fromIndex: number | null, direction: 1 | -1 = 1): number | null { const sequence = orderedIndices(map.rows, map.columns, progress.navigationOrder); const completed = new Set(progress.completedCellIndices); const start = fromIndex === null ? (direction > 0 ? -1 : sequence.length) : sequence.indexOf(fromIndex); for (let step = 1; step <= sequence.length; step += 1) { const position = (start + direction * step + sequence.length) % sequence.length; const index = sequence[position]; if (allowed.has(index) && map.cellPaletteSlots[index] === slot && !completed.has(index)) return index; } return null; }

/** 默认只找当前板；用户开启跨板后才在当前板没有剩余时扩展到整张图纸。 */
export function findNextWithBoardPriority(map: PatternMapV1, progress: WorkProgressV1, slot: number, currentBoardIndices: ReadonlySet<number>, fromIndex: number | null, allowNextBoard: boolean): number | null {
  const inCurrentBoard = findNextIncomplete(map, progress, slot, currentBoardIndices, fromIndex);
  if (inCurrentBoard !== null || !allowNextBoard) return inCurrentBoard;
  return findNextIncomplete(map, progress, slot, new Set(map.cellPaletteSlots.map((_, index) => index)), fromIndex);
}
