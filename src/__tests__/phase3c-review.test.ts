import { createExtractionDraft, reviewExtractionCell } from '@/features/extraction/extraction-draft-service';
import { buildExtractionApplyPlan } from '@/features/extraction/extraction-apply-service';
import { classifySample, defaultExtractionThresholds } from '@/features/extraction/extraction-engine';
import { addPaletteEntry, createEmptyPatternMap } from '@/features/pattern/pattern-map-service';
import type { ColorReferenceProfileV1 } from '@/types/pattern';

const now = '2026-07-30T10:00:00.000Z';

function fixture() {
  let map = createEmptyPatternMap('review-project', 2, 2, now, now);
  map = addPaletteEntry(map, { code: 'H18', displayColor: '#eeeeee', expectedCount: null, note: null }, now);
  map = addPaletteEntry(map, { code: 'H22', displayColor: '#eeeeee', expectedCount: null, note: null }, now);
  const profile: ColorReferenceProfileV1 = {
    version: 1,
    projectId: 'review-project',
    paletteProfileId: 'custom',
    samplingRadius: 2,
    createdAt: now,
    updatedAt: now,
    samplesByPaletteSlot: {
      '1': [{ color: { r: 180, g: 80, b: 60 }, paletteSlot: 1, capturedAt: now }],
      '2': [{ color: { r: 185, g: 82, b: 63 }, paletteSlot: 2, capturedAt: now }],
    },
  };
  return { map, profile };
}

describe('Phase 3C 自动结果审查与人工纠错', () => {
  it('H18/H22 接近时保留两个 slot，差距不足会进入 uncertain 而非自动合并', () => {
    const { map, profile } = fixture();
    const result = classifySample({ r: 182, g: 81, b: 62 }, map.palette, profile, { ...defaultExtractionThresholds, minDistanceGap: 5 });
    expect(result.status).toBe('uncertain');
    expect(result.bestPaletteSlot).toBe(1);
    expect(result.secondPaletteSlot).toBe(2);
  });

  it('uncertain 默认不会进入 PatternMap 应用计划，只有用户确认后才会写入对应稳定 slot', () => {
    const { map, profile } = fixture();
    const result = classifySample({ r: 182, g: 81, b: 62 }, map.palette, profile, { ...defaultExtractionThresholds, minDistanceGap: 5 });
    const draft = createExtractionDraft('review-project', map, 'image-a', profile, { ...defaultExtractionThresholds, minDistanceGap: 5 }, [{ ...result, index: 3 }], 1, now);
    expect(buildExtractionApplyPlan(map, draft, 'fill-empty').changedIndices).toEqual([]);
    const reviewed = reviewExtractionCell(draft, 3, 2, '2026-07-30T10:01:00.000Z');
    expect(buildExtractionApplyPlan(map, reviewed, 'fill-empty').assignments.get(3)).toBe(2);
  });

  it('人工确认只修改分析草稿，并保存可恢复的项目、位置、预测和 Lab 纠错记录', () => {
    const { map, profile } = fixture();
    const result = classifySample({ r: 182, g: 81, b: 62 }, map.palette, profile, { ...defaultExtractionThresholds, minDistanceGap: 5 });
    const draft = createExtractionDraft('review-project', map, 'image-a', profile, { ...defaultExtractionThresholds, minDistanceGap: 5 }, [{ ...result, index: 3 }], 1, now);
    const reviewed = reviewExtractionCell(draft, 3, 2, '2026-07-30T10:01:00.000Z');
    expect(reviewed.cells[0].reviewPaletteSlot).toBe(2);
    expect(reviewed.corrections).toHaveLength(1);
    expect(reviewed.corrections?.[0]).toMatchObject({ projectId: 'review-project', index: 3, row: 1, column: 1, originalPredictedSlot: 1, userConfirmedSlot: 2 });
    expect(reviewed.corrections?.[0].sampledLab).not.toBeNull();
    expect(map.cellPaletteSlots).toEqual([0, 0, 0, 0]);
  });

  it('损坏草稿中找不到目标格时明确报错，不会静默伪造人工纠错', () => {
    const { map, profile } = fixture();
    const result = classifySample({ r: 182, g: 81, b: 62 }, map.palette, profile, { ...defaultExtractionThresholds, minDistanceGap: 5 });
    const draft = createExtractionDraft('review-project', map, 'image-a', profile, { ...defaultExtractionThresholds, minDistanceGap: 5 }, [{ ...result, index: 0 }], 1, now);
    expect(() => reviewExtractionCell(draft, 3, 2)).toThrow('不存在 index 3');
  });
});
