import type { PatternExtractionDraftV1 } from '@/types/pattern';

export interface ExtractionReviewProgress {
  totalUncertain: number;
  confirmed: number;
  skipped: number;
  pending: number;
  processed: number;
}

export interface ReviewDraftStorage {
  save(projectId: string, draft: PatternExtractionDraftV1): Promise<void>;
  load(projectId: string): Promise<PatternExtractionDraftV1 | null>;
}

/** 审查统计只读取分析草稿，不读取 PatternMap 或 WorkProgress。 */
export function calculateExtractionReviewProgress(draft: PatternExtractionDraftV1): ExtractionReviewProgress {
  const uncertain = draft.cells.filter((cell) => cell.status === 'uncertain');
  const confirmed = uncertain.filter((cell) => cell.review === 'slot').length;
  const skipped = uncertain.filter((cell) => cell.review === 'unassigned').length;
  return {
    totalUncertain: uncertain.length,
    confirmed,
    skipped,
    pending: uncertain.length - confirmed - skipped,
    processed: confirmed + skipped,
  };
}

/**
 * 保存后必须重新读取并核对目标格和 revision。
 * 页面只有通过这一步后才能向用户显示“已确认”。
 */
export async function saveAndVerifyExtractionReview(
  projectId: string,
  candidate: PatternExtractionDraftV1,
  targetIndex: number,
  storage: ReviewDraftStorage,
): Promise<PatternExtractionDraftV1> {
  await storage.save(projectId, candidate);
  const reloaded = await storage.load(projectId);
  if (!reloaded) throw new Error('审查草稿保存后无法重新读取。');
  if (reloaded.updatedAt !== candidate.updatedAt) throw new Error('审查草稿重读 revision 不一致。');
  const expected = candidate.cells.find((cell) => cell.index === targetIndex);
  const actual = reloaded.cells.find((cell) => cell.index === targetIndex);
  if (!expected || !actual) throw new Error(`审查草稿缺少 index ${targetIndex}。`);
  if (actual.review !== expected.review || actual.reviewPaletteSlot !== expected.reviewPaletteSlot) {
    throw new Error(`index ${targetIndex} 的人工审查结果重读校验失败。`);
  }
  if ((reloaded.corrections?.length ?? 0) !== (candidate.corrections?.length ?? 0)) {
    throw new Error('人工纠错记录数量重读校验失败。');
  }
  return reloaded;
}
