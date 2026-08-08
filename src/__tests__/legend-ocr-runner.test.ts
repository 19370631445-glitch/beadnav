import { createOcrStartPlan, shouldStopForFailures, validateOcrCrop } from '@/features/extraction/legend-ocr-runner';
import type { ReadablePngCrop } from '@/features/extraction/legend-crop';
import { updateLegendMapping } from '@/features/extraction/legend-draft-service';
import { createEmptyPatternMap, addPaletteEntry } from '@/features/pattern/pattern-map-service';

const crop = (overrides: Partial<ReadablePngCrop['metadata']> = {}): ReadablePngCrop => ({ blob: new Blob(['png'], { type: 'image/png' }), dataUrl: 'data:image/png;base64,AA==', metadata: { width: 120, height: 96, mimeType: 'image/png', byteSize: 3, ...overrides } });
const input = (number: number, value: ReadablePngCrop | null) => ({ swatchId: `swatch-${number}`, candidateNumber: number, crop: value });

describe('Phase 3B OCR 启动链路', () => {
  it('未确认文字预览时给出明确的提前返回原因', () => expect(createOcrStartPlan([input(1, crop())], false, true, false).reason).toContain('确认'));
  it('没有候选时给出明确原因而不是静默返回', () => expect(createOcrStartPlan([], true, true, false).reason).toContain('没有检测'));
  it('运行中的任务不能重复启动', () => expect(createOcrStartPlan([input(1, crop())], true, true, true).reason).toContain('正在运行'));
  it('不支持 Worker、Canvas 或 Blob 时明确失败', () => expect(createOcrStartPlan([input(1, crop())], true, false, false).reason).toContain('不支持'));
  it('部分 preview-invalid 时仍保留有效候选，并报告跳过项', () => { const plan = createOcrStartPlan([input(1, crop()), input(2, null)], true, true, false); expect(plan.reason).toBeNull(); expect(plan.valid).toHaveLength(1); expect(plan.skipped).toEqual([{ swatchId: 'swatch-2', candidateNumber: 2, reason: '缺少 OCR PNG 元数据' }]); });
  it('全部无效时禁止启动并显示没有有效图片', () => expect(createOcrStartPlan([input(1, null)], true, true, false).reason).toContain('没有可识别'));
  it('PNG 类型、尺寸和 Blob 大小逐项校验', () => { expect(validateOcrCrop(crop().metadata)).toBeNull(); expect(validateOcrCrop(crop({ mimeType: 'image/jpeg' }).metadata)).toContain('image/png'); expect(validateOcrCrop(crop({ width: 0 }).metadata)).toContain('尺寸'); expect(validateOcrCrop(crop({ byteSize: 0 }).metadata)).toContain('为空'); });
  it('连续三项失败停止批次，单项失败不会立刻停止', () => { expect(shouldStopForFailures(1)).toBe(false); expect(shouldStopForFailures(2)).toBe(false); expect(shouldStopForFailures(3)).toBe(true); });
  it('每个可识别输入保留候选编号，页面可显示当前识别项', () => { const plan = createOcrStartPlan([input(7, crop())], true, true, false); expect(plan.valid[0]).toMatchObject({ swatchId: 'swatch-7', candidateNumber: 7 }); });

  it('人工确认保存稳定 slot，而不是 code、displayColor 或数组下标', () => {
    let map = createEmptyPatternMap('p', 1, 1, 'now', 'now'); map = addPaletteEntry(map, { code: 'H18', displayColor: '#eeeeee', expectedCount: null, note: null }, 'now');
    const draft = { version: 1 as const, projectId: 'p', sourceImageFingerprint: 'x', paletteUpdatedAt: 'x', legendBounds: { x: 0, y: 0, width: 1, height: 1 }, detectedSwatches: [], ocrCandidates: [], filteredCandidates: [], detectionReviewedAt: null, confirmedMappings: [{ swatchId: 's', paletteSlot: null, state: 'pending' as const, sampleMode: 'append' as const, confirmedAt: null }], createdAt: 'now', updatedAt: 'now' };
    const confirmed = updateLegendMapping(draft, 's', { paletteSlot: map.palette[0].slot, state: 'confirmed' }, 'later');
    expect(confirmed.confirmedMappings[0]).toMatchObject({ paletteSlot: 1, state: 'confirmed', confirmedAt: 'later' });
  });

  it('清除确认会回到 pending 且清空 confirmedAt，不会保留已确认状态', () => {
    const draft = { version: 1 as const, projectId: 'p', sourceImageFingerprint: 'x', paletteUpdatedAt: 'x', legendBounds: { x: 0, y: 0, width: 1, height: 1 }, detectedSwatches: [], ocrCandidates: [], filteredCandidates: [], detectionReviewedAt: null, confirmedMappings: [{ swatchId: 's', paletteSlot: 2, state: 'confirmed' as const, sampleMode: 'append' as const, confirmedAt: 'before' }], createdAt: 'now', updatedAt: 'now' };
    expect(updateLegendMapping(draft, 's', { paletteSlot: null, state: 'pending' }, 'later').confirmedMappings[0]).toMatchObject({ paletteSlot: null, state: 'pending', confirmedAt: null });
  });
});
