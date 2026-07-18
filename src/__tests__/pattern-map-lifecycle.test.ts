import { createDefaultCalibration } from '@/features/calibration/grid-geometry';
import { requiresPatternMapClearForCalibration } from '@/features/pattern/pattern-map-lifecycle';
import { addPaletteEntry, applySlots } from '@/features/pattern/pattern-map-service';
import { MemoryProjectPatternStorage } from '@/storage/memory-project-pattern-storage';

describe('PatternMap 校准生命周期规则', () => {
  const calibration = { ...createDefaultCalibration(1000, 1200, '2026-07-17T00:00:00.000Z'), rows: 104, columns: 104 };

  it('只修改四角、行列数不变时保留标注', () => {
    const adjustedCorners = { ...calibration, topLeft: { x: 0.12, y: 0.08 } };
    expect(requiresPatternMapClearForCalibration(adjustedCorners, 104, 104, true)).toBe(false);
  });

  it('图纸总行或列变化且已有标注时才需要确认清除', () => {
    expect(requiresPatternMapClearForCalibration(calibration, 52, 104, true)).toBe(true);
    expect(requiresPatternMapClearForCalibration(calibration, 104, 104, false)).toBe(false);
  });

  it('确认行列变化时清除独立存储；取消路径不写入也不清除', async () => {
    const storage = new MemoryProjectPatternStorage();
    let map = await storage.createEmpty('project-a', 104, 104, calibration.updatedAt);
    map = addPaletteEntry(map, { code: 'H18', displayColor: '#888', expectedCount: null, note: null });
    map = applySlots(map, [103], map.palette[0].slot).map;
    await storage.save('project-a', map);

    // 用户在确认框中取消：不触发 delete，原标注保持。
    expect(requiresPatternMapClearForCalibration(calibration, 52, 52, true)).toBe(true);
    expect((await storage.load('project-a'))?.cellPaletteSlots[103]).toBe(map.palette[0].slot);

    // 用户确认后，校准页会调用 deletePatternMap。
    await storage.delete('project-a');
    expect(await storage.load('project-a')).toBeNull();
  });
});
