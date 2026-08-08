import { buildBoardGridPaths, buildEmptyBoardRenderModel, emptyBoardPointToGlobalIndex } from '@/features/make/empty-board-service';
import { addPaletteEntry, applySlots, createEmptyPatternMap } from '@/features/pattern/pattern-map-service';
import { getBoardBounds } from '@/features/workbench/board-layout';
import { createEmptyWorkProgress, toggleCompleted } from '@/features/workbench/completion-map';
import { MemoryProjectProgressStorage } from '@/storage/memory-project-progress-storage';

const now = '2026-07-30T14:00:00.000Z';
function fixture() {
  let map = createEmptyPatternMap('make-project', 104, 104, now, now);
  map = addPaletteEntry(map, { code: 'H18', displayColor: '#eeeeee', expectedCount: null, note: null }, now);
  map = addPaletteEntry(map, { code: 'H22', displayColor: '#eeeeee', expectedCount: null, note: null }, now);
  map = applySlots(map, [0, 1, 105], 1, now).map;
  map = applySlots(map, [2, 106], 2, now).map;
  return map;
}

describe('Phase 4.1 空板拼豆制作', () => {
  it('104×104 空板使用网格和合并路径，不生成 10816 个格子模型', () => {
    const map = fixture();
    const progress = createEmptyWorkProgress('make-project', map, now);
    const model = buildEmptyBoardRenderModel(map, progress.completedCellIndices, getBoardBounds(0, 0, 104, 104, 104, 104), 104, 104, 1);
    expect(model.completedLayers).toHaveLength(0);
    expect(model.pendingSelectedIndices).toEqual([0, 1, 105]);
    expect((model.minorGridPath.match(/M /g) ?? []).length + (model.majorGridPath.match(/M /g) ?? []).length).toBe(210);
  });

  it('未完成格保持空白，当前 H18 只高亮 H18 的稳定 slot 位置', () => {
    const map = fixture();
    const progress = createEmptyWorkProgress('make-project', map, now);
    const model = buildEmptyBoardRenderModel(map, progress.completedCellIndices, getBoardBounds(0, 0, 104, 104, 104, 104), 104, 104, 1);
    expect(model.pendingSelectedIndices).toEqual([0, 1, 105]);
    expect(model.pendingSelectedIndices).not.toContain(2);
    expect(model.selectedCompleted).toBe(0);
  });

  it('完成 H18 后切换 H22，H18 完成层仍保留且 H22 独立高亮', () => {
    const map = fixture();
    let progress = createEmptyWorkProgress('make-project', map, now);
    progress = toggleCompleted(progress, 0, true, '2026-07-30T14:01:00.000Z');
    const h22 = buildEmptyBoardRenderModel(map, progress.completedCellIndices, getBoardBounds(0, 0, 104, 104, 104, 104), 104, 104, 2);
    expect(h22.completedLayers).toEqual([expect.objectContaining({ slot: 1, count: 1 })]);
    expect(h22.pendingSelectedIndices).toEqual([2, 106]);
  });

  it('H18/H22 即使 displayColor 相同也按 slot 形成不同完成层', () => {
    const map = fixture();
    let progress = createEmptyWorkProgress('make-project', map, now);
    progress = toggleCompleted(toggleCompleted(progress, 0, true, now), 2, true, now);
    const model = buildEmptyBoardRenderModel(map, progress.completedCellIndices, getBoardBounds(0, 0, 104, 104, 104, 104), 104, 104, null);
    expect(model.completedLayers.map((layer) => layer.slot).sort()).toEqual([1, 2]);
  });

  it('52×52 与自定义实体板按板内坐标映射回全图 index', () => {
    const bounds = getBoardBounds(1, 1, 104, 104, 52, 52);
    expect(emptyBoardPointToGlobalIndex(.01, .01, bounds, 52, 52, 104)).toBe(52 * 104 + 52);
    expect(emptyBoardPointToGlobalIndex(.999, .999, bounds, 52, 52, 104)).toBe(103 * 104 + 103);
    expect(buildBoardGridPaths(40, 60).majorGridPath).toContain('M 1 0 L 1 1');
  });

  it('完成状态只写入 WorkProgress，保存并重新读取后恢复且 PatternMap 不变', async () => {
    const map = fixture();
    const originalSlots = [...map.cellPaletteSlots];
    const storage = new MemoryProjectProgressStorage();
    await storage.initialize();
    let progress = await storage.createEmpty('make-project', map);
    progress = toggleCompleted(progress, 0, true, now);
    await storage.save('make-project', progress);
    const reloaded = await storage.load('make-project');
    expect(reloaded?.completedCellIndices).toEqual([0]);
    expect(map.cellPaletteSlots).toEqual(originalSlots);
  });
});
