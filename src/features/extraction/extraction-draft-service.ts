import type { ColorReferenceProfileV1, ExtractionThresholds, PatternExtractionCell, PatternExtractionDraftV1, PatternMapV1 } from '@/types/pattern';
import { calculateExtractionStatistics, classifySample } from './extraction-engine';
import { rgbToLab } from './color-math';

export function createReferenceProfile(projectId: string, paletteProfileId: string, now = new Date().toISOString()): ColorReferenceProfileV1 { return { version: 1, projectId, paletteProfileId, samplesByPaletteSlot: {}, samplingRadius: 5, createdAt: now, updatedAt: now }; }
export function addReferenceSample(profile: ColorReferenceProfileV1, slot: number, color: NonNullable<PatternExtractionCell['sampledColor']>, now = new Date().toISOString(), source: 'manual' | 'legend-auto' = 'manual', metadata?: { sourceImageFingerprint?: string; sourceBounds?: import('@/types/pattern').NormalizedRect; sourceSwatchId?: string }): ColorReferenceProfileV1 {
  return { ...profile, samplesByPaletteSlot: { ...profile.samplesByPaletteSlot, [String(slot)]: [...(profile.samplesByPaletteSlot[String(slot)] ?? []), { color, paletteSlot: slot, capturedAt: now, source, ...metadata }] }, updatedAt: now };
}
export function removeReferenceSample(profile: ColorReferenceProfileV1, slot: number, sampleIndex: number, now = new Date().toISOString()): ColorReferenceProfileV1 { const samples = profile.samplesByPaletteSlot[String(slot)] ?? []; return { ...profile, samplesByPaletteSlot: { ...profile.samplesByPaletteSlot, [String(slot)]: samples.filter((_, index) => index !== sampleIndex) }, updatedAt: now }; }

export function createExtractionDraft(projectId: string, map: PatternMapV1, sourceImageFingerprint: string, profile: ColorReferenceProfileV1, thresholds: ExtractionThresholds, cells: PatternExtractionCell[], elapsedMs: number, now = new Date().toISOString()): PatternExtractionDraftV1 {
  const statistics = { ...calculateExtractionStatistics(cells), elapsedMs, averageCellMs: cells.length ? elapsedMs / cells.length : 0 };
  return { version: 1, projectId, rows: map.rows, columns: map.columns, calibrationUpdatedAt: map.calibrationUpdatedAt, sourceImageFingerprint, referenceProfileUpdatedAt: profile.updatedAt, patternMapUpdatedAt: map.updatedAt, thresholds, cells, corrections: [], statistics, createdAt: now, updatedAt: now };
}

export function isDraftReusable(draft: PatternExtractionDraftV1, map: PatternMapV1, sourceImageFingerprint: string, profile: ColorReferenceProfileV1): boolean { return draft.projectId === map.projectId && draft.rows === map.rows && draft.columns === map.columns && draft.calibrationUpdatedAt === map.calibrationUpdatedAt && draft.sourceImageFingerprint === sourceImageFingerprint && draft.referenceProfileUpdatedAt === profile.updatedAt && draft.cells.length === map.rows * map.columns; }

export function reclassifyDraft(draft: PatternExtractionDraftV1, map: PatternMapV1, profile: ColorReferenceProfileV1, thresholds: ExtractionThresholds, now = new Date().toISOString()): PatternExtractionDraftV1 {
  const cells = draft.cells.map((cell) => ({ ...classifySample(cell.sampledColor, map.palette, profile, thresholds), index: cell.index, review: cell.review, reviewPaletteSlot: cell.reviewPaletteSlot }));
  return { ...draft, thresholds, cells, statistics: { ...calculateExtractionStatistics(cells), elapsedMs: draft.statistics.elapsedMs, averageCellMs: draft.statistics.averageCellMs }, updatedAt: now };
}

export function reviewExtractionCell(draft: PatternExtractionDraftV1, index: number, slot: number | null, now = new Date().toISOString()): PatternExtractionDraftV1 {
  // 草稿列表未来可按筛选结果重排；纠错身份必须始终使用格子的全局 index，不能假设数组位置相同。
  const original = draft.cells.find((cell) => cell.index === index);
  if (!original) throw new Error(`自动提取草稿中不存在 index ${index}，无法保存人工审查。`);
  if ((original.review === 'slot' && original.reviewPaletteSlot === slot) || (original.review === 'unassigned' && slot === null)) return draft;
  const cells = draft.cells.map((cell) => cell.index !== index ? cell : { ...cell, review: slot === null ? 'unassigned' as const : 'slot' as const, reviewPaletteSlot: slot });
  // 不确定格的每一次明确选择，以及对自动最佳候选的改色，都应留下可恢复的本地审查记录。
  const correction = original && (original.status === 'uncertain' || original.bestPaletteSlot !== slot) ? { id: `${draft.projectId}:${index}:${now}`, projectId: draft.projectId, index, row: Math.floor(index / draft.columns), column: index % draft.columns, originalPredictedSlot: original.bestPaletteSlot, userConfirmedSlot: slot, sampledColor: original.sampledColor, sampledLab: original.sampledColor ? rgbToLab(original.sampledColor) : null, createdAt: now } : null;
  return { ...draft, cells, corrections: correction ? [...(draft.corrections ?? []), correction] : draft.corrections ?? [], statistics: { ...calculateExtractionStatistics(cells), elapsedMs: draft.statistics.elapsedMs, averageCellMs: draft.statistics.averageCellMs }, updatedAt: now };
}
