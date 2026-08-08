import type { PatternExtractionDraftV1, PatternMapV1 } from '@/types/pattern';

export type ExtractionApplyMode = 'fill-empty' | 'overwrite-confident';
export interface ExtractionApplySummary {
  totalCells: number;
  confidentCells: number;
  uncertainCells: number;
  unassignedCells: number;
  fillEmptyCells: number;
  overwriteCells: number;
  unchangedCells: number;
  preservedCells: number;
  skippedCells: number;
  actualChangedCells: number;
}

export interface ExtractionApplyPlan {
  /** 生成计划时所依据的 PatternMap revision；最终确认前必须仍然一致。 */
  patternMapUpdatedAt: string;
  assignments: Map<number, number>;
  changedIndices: number[];
  preservedIndices: number[];
  skippedIndices: number[];
  unchangedIndices: number[];
  summary: ExtractionApplySummary;
}

/** 只把高置信度或人工明确修正的 slot 送入 PatternMap；不确定结果默认绝不覆盖现有标注。 */
export function buildExtractionApplyPlan(map: PatternMapV1, draft: PatternExtractionDraftV1, mode: ExtractionApplyMode): ExtractionApplyPlan {
  if (map.rows !== draft.rows || map.columns !== draft.columns) throw new Error('图纸行列已变化，不能应用旧分析草稿。');
  if (map.updatedAt !== draft.patternMapUpdatedAt) throw new Error('PatternMap 已在分析后被修改，请重新扫描或审查新草稿。');
  const validSlots = new Set(map.palette.map((entry) => entry.slot));
  const assignments = new Map<number, number>();
  const preservedIndices: number[] = [];
  const skippedIndices: number[] = [];
  const unchangedIndices: number[] = [];
  let confidentCells = 0;
  let uncertainCells = 0;
  let unassignedCells = 0;
  draft.cells.forEach((cell) => {
    if (cell.status === 'confident') confidentCells += 1;
    else if (cell.status === 'uncertain') uncertainCells += 1;
    else unassignedCells += 1;
    const target = cell.review === 'slot' ? cell.reviewPaletteSlot : cell.review === 'unassigned' ? null : cell.status === 'confident' ? cell.bestPaletteSlot : null;
    if (!target || !validSlots.has(target)) { skippedIndices.push(cell.index); return; }
    if (mode === 'fill-empty' && map.cellPaletteSlots[cell.index] !== 0) { preservedIndices.push(cell.index); return; }
    if (map.cellPaletteSlots[cell.index] !== target) assignments.set(cell.index, target);
    else unchangedIndices.push(cell.index);
  });
  const changedIndices = [...assignments.keys()].sort((a, b) => a - b);
  const fillEmptyCells = changedIndices.filter((index) => map.cellPaletteSlots[index] === 0).length;
  return {
    patternMapUpdatedAt: map.updatedAt,
    assignments,
    changedIndices,
    preservedIndices,
    skippedIndices,
    unchangedIndices,
    summary: {
      totalCells: draft.cells.length,
      confidentCells,
      uncertainCells,
      unassignedCells,
      fillEmptyCells,
      overwriteCells: changedIndices.length - fillEmptyCells,
      unchangedCells: unchangedIndices.length,
      preservedCells: preservedIndices.length,
      skippedCells: skippedIndices.length,
      actualChangedCells: changedIndices.length,
    },
  };
}
