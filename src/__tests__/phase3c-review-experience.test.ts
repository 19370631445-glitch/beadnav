import { createExtractionDraft, reviewExtractionCell } from '@/features/extraction/extraction-draft-service';
import { calculateExtractionReviewProgress, saveAndVerifyExtractionReview } from '@/features/extraction/extraction-review-service';
import { classifySample, defaultExtractionThresholds } from '@/features/extraction/extraction-engine';
import { centerReviewPoint, createReviewPatternViewport, findReviewCellAtPoint, zoomReviewAtPoint } from '@/features/extraction/review-viewport';
import { addPaletteEntry, createEmptyPatternMap } from '@/features/pattern/pattern-map-service';
import type { ColorReferenceProfileV1, GridCalibration } from '@/types/pattern';

const now = '2026-07-30T12:00:00.000Z';
const calibration: GridCalibration = {
  version: 1,
  topLeft: { x: 0, y: 0 },
  topRight: { x: 1, y: 0 },
  bottomRight: { x: 1, y: 1 },
  bottomLeft: { x: 0, y: 1 },
  sourceImageWidth: 1000,
  sourceImageHeight: 1000,
  rows: 100,
  columns: 100,
  createdAt: now,
  updatedAt: now,
};
const contain = { offsetX: 100, offsetY: 0, displayedImageWidth: 600, displayedImageHeight: 600 };

function draftFixture() {
  let map = createEmptyPatternMap('review-project', 2, 2, now, now);
  map = addPaletteEntry(map, { code: 'H18', displayColor: '#eee', expectedCount: null, note: null }, now);
  map = addPaletteEntry(map, { code: 'H22', displayColor: '#eee', expectedCount: null, note: null }, now);
  const profile: ColorReferenceProfileV1 = {
    version: 1,
    projectId: 'review-project',
    paletteProfileId: 'custom',
    samplingRadius: 2,
    createdAt: now,
    updatedAt: now,
    samplesByPaletteSlot: {
      '1': [{ color: { r: 240, g: 240, b: 240 }, paletteSlot: 1, capturedAt: now }],
      '2': [{ color: { r: 242, g: 242, b: 242 }, paletteSlot: 2, capturedAt: now }],
    },
  };
  const result = classifySample({ r: 241, g: 241, b: 241 }, map.palette, profile, { ...defaultExtractionThresholds, minDistanceGap: 5 });
  const cells = Array.from({ length: 4 }, (_, index) => ({ ...result, index }));
  return { map, draft: createExtractionDraft('review-project', map, 'image-a', profile, { ...defaultExtractionThresholds, minDistanceGap: 5 }, cells, 1, now) };
}

describe('Phase 3C 审查查看器与保存反馈', () => {
  it('点击不确定格后计算出的视图会将该格中心自动定位到画布中心', () => {
    const transform = centerReviewPoint({ x: .525, y: .525 }, { width: 800, height: 600 }, { width: 600, height: 600 }, { x: 100, y: 0 }, 5);
    const viewport = createReviewPatternViewport(transform, contain);
    expect(findReviewCellAtPoint({ x: 400, y: 300 }, viewport, calibration, 100, 100)?.index).toBe(52 * 100 + 52);
  });

  it('围绕指针缩放后，点击仍映射到缩放前的同一个 index', () => {
    const initial = createReviewPatternViewport({ zoom: 1, panX: 0, panY: 0 }, contain);
    const point = { x: 430, y: 330 };
    const before = findReviewCellAtPoint(point, initial, calibration, 100, 100);
    const zoomed = zoomReviewAtPoint({ zoom: 1, panX: 0, panY: 0 }, 4, point, { x: contain.offsetX, y: contain.offsetY });
    const after = findReviewCellAtPoint(point, createReviewPatternViewport(zoomed, contain), calibration, 100, 100);
    expect(after?.index).toBe(before?.index);
  });

  it('画布平移后使用去除 pan 的统一坐标转换命中正确 index', () => {
    const viewport = createReviewPatternViewport({ zoom: 3, panX: -420, panY: -300 }, contain);
    const sourcePoint = { x: contain.offsetX - 420 + .755 * contain.displayedImageWidth * 3, y: -300 + .255 * contain.displayedImageHeight * 3 };
    expect(findReviewCellAtPoint(sourcePoint, viewport, calibration, 100, 100)).toMatchObject({ row: 25, column: 75, index: 2575 });
  });

  it('确认颜色后 correction record 和已处理统计立即增加', () => {
    const { draft } = draftFixture();
    const reviewed = reviewExtractionCell(draft, 0, 2, '2026-07-30T12:01:00.000Z');
    expect(reviewed.corrections).toHaveLength((draft.corrections?.length ?? 0) + 1);
    expect(calculateExtractionReviewProgress(reviewed)).toMatchObject({ confirmed: 1, processed: 1, pending: 3 });
  });

  it('底层保存失败会向页面抛出明确错误，供失败状态显示', async () => {
    const { draft } = draftFixture();
    const reviewed = reviewExtractionCell(draft, 0, 2, '2026-07-30T12:01:00.000Z');
    await expect(saveAndVerifyExtractionReview('review-project', reviewed, 0, {
      save: async () => { throw new Error('IndexedDB write failed'); },
      load: async () => null,
    })).rejects.toThrow('IndexedDB write failed');
  });

  it('保存后重新读取可恢复人工修正并通过 revision、slot 和记录数量校验', async () => {
    const { draft } = draftFixture();
    const reviewed = reviewExtractionCell(draft, 0, 2, '2026-07-30T12:01:00.000Z');
    let stored = null as typeof reviewed | null;
    const reloaded = await saveAndVerifyExtractionReview('review-project', reviewed, 0, {
      save: async (_projectId, value) => { stored = JSON.parse(JSON.stringify(value)) as typeof reviewed; },
      load: async () => stored,
    });
    expect(reloaded.cells[0].reviewPaletteSlot).toBe(2);
    expect(reloaded.corrections?.[0].userConfirmedSlot).toBe(2);
  });
});
