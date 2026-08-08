import { countPatternMap } from '@/features/pattern/pattern-map-service';
import type { PatternMapV1 } from '@/types/pattern';

export interface ExtractionApplyVerification {
  ok: boolean;
  annotatedCount: number;
  reason: string | null;
}

/**
 * 自动提取不能仅以 storage.save 的 resolve 作为成功条件。
 * 这里把刚保存的 map 与重新读取到的值逐格核对，避免 UI 跳转后展示旧缓存。
 */
export function verifyExtractionApplyPersistence(expected: PatternMapV1, reloaded: PatternMapV1 | null, changedIndices: readonly number[]): ExtractionApplyVerification {
  if (!reloaded) return { ok: false, annotatedCount: 0, reason: '保存后无法重新读取 PatternMap。' };
  if (reloaded.updatedAt !== expected.updatedAt) return { ok: false, annotatedCount: countPatternMap(reloaded).annotated, reason: '保存校验失败：重新读取到的 PatternMap revision 与刚保存的 revision 不一致。' };
  if (reloaded.cellPaletteSlots.length !== expected.cellPaletteSlots.length) return { ok: false, annotatedCount: countPatternMap(reloaded).annotated, reason: '保存校验失败：重新读取到的格子数量不一致。' };
  for (const index of changedIndices) {
    if (reloaded.cellPaletteSlots[index] !== expected.cellPaletteSlots[index]) {
      return { ok: false, annotatedCount: countPatternMap(reloaded).annotated, reason: `保存校验失败：第 ${index + 1} 个格子的 slot 与预期不一致。` };
    }
  }
  return { ok: true, annotatedCount: countPatternMap(reloaded).annotated, reason: null };
}
