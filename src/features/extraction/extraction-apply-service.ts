import type { PatternExtractionDraftV1, PatternMapV1 } from '@/types/pattern';

export type ExtractionApplyMode = 'fill-empty' | 'overwrite-confident';
export interface ExtractionApplyPlan { assignments: Map<number, number>; changedIndices: number[]; preservedIndices: number[]; skippedIndices: number[]; }

/** 只把高置信度或人工明确修正的 slot 送入 PatternMap；不确定结果默认绝不覆盖现有标注。 */
export function buildExtractionApplyPlan(map: PatternMapV1, draft: PatternExtractionDraftV1, mode: ExtractionApplyMode): ExtractionApplyPlan {
  if (map.rows !== draft.rows || map.columns !== draft.columns) throw new Error('图纸行列已变化，不能应用旧分析草稿。');
  if (map.updatedAt !== draft.patternMapUpdatedAt) throw new Error('PatternMap 已在分析后被修改，请重新扫描或审查新草稿。');
  const validSlots = new Set(map.palette.map((entry) => entry.slot)); const assignments = new Map<number, number>(); const preservedIndices: number[] = []; const skippedIndices: number[] = [];
  draft.cells.forEach((cell) => {
    const target = cell.review === 'slot' ? cell.reviewPaletteSlot : cell.review === 'unassigned' ? null : cell.status === 'confident' ? cell.bestPaletteSlot : null;
    if (!target || !validSlots.has(target)) { skippedIndices.push(cell.index); return; }
    if (mode === 'fill-empty' && map.cellPaletteSlots[cell.index] !== 0) { preservedIndices.push(cell.index); return; }
    if (map.cellPaletteSlots[cell.index] !== target) assignments.set(cell.index, target);
  });
  return { assignments, changedIndices: [...assignments.keys()].sort((a, b) => a - b), preservedIndices, skippedIndices };
}
