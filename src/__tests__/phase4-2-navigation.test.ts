import { completeEmptyBoardCellAndFindNext, emptyBoardCellCenter, findNextEmptyBoardCell } from '@/features/make/empty-board-service';
import { getBoardBounds } from '@/features/workbench/board-layout';
import { createEmptyWorkProgress, toggleCompleted } from '@/features/workbench/completion-map';
import { addPaletteEntry, applySlots, createEmptyPatternMap } from '@/features/pattern/pattern-map-service';
import { MemoryProjectProgressStorage } from '@/storage/memory-project-progress-storage';

const now = '2026-07-30T15:00:00.000Z';

function navigationFixture() {
  let map = createEmptyPatternMap('navigation-project', 4, 4, now, now);
  map = addPaletteEntry(map, { code: 'H18', displayColor: '#eeeeee', expectedCount: null, note: null }, now);
  map = addPaletteEntry(map, { code: 'H22', displayColor: '#eeeeee', expectedCount: null, note: null }, now);
  map = applySlots(map, [0, 1, 4, 5], 1, now).map;
  map = applySlots(map, [2, 6], 2, now).map;
  return map;
}

describe('Phase 4.2 空板制作导航', () => {
  it('行优先、蛇形和列优先均复用 WorkProgress 的导航顺序', () => {
    const map = navigationFixture();
    const bounds = getBoardBounds(0, 0, 4, 4, 2, 2);
    let progress = createEmptyWorkProgress('navigation-project', map, now);
    expect(findNextEmptyBoardCell(map, progress, 1, bounds, 0)).toBe(1);
    progress = { ...progress, navigationOrder: 'serpentine' };
    expect(findNextEmptyBoardCell(map, progress, 1, bounds, 1)).toBe(5);
    progress = { ...progress, navigationOrder: 'column-major' };
    expect(findNextEmptyBoardCell(map, progress, 1, bounds, 0)).toBe(4);
  });

  it('下一颗只在当前实体板和当前稳定 slot 内查找，不会误选同 displayColor 的 H22', () => {
    const map = navigationFixture();
    const progress = createEmptyWorkProgress('navigation-project', map, now);
    const firstBoard = getBoardBounds(0, 0, 4, 4, 2, 2);
    const secondBoard = getBoardBounds(0, 1, 4, 4, 2, 2);
    expect(findNextEmptyBoardCell(map, progress, 1, firstBoard)).toBe(0);
    expect(findNextEmptyBoardCell(map, progress, 1, secondBoard)).toBeNull();
    expect(findNextEmptyBoardCell(map, progress, 2, secondBoard)).toBe(2);
  });

  it('完成并下一颗只更新 WorkProgress，保持 PatternMap 只读', () => {
    const map = navigationFixture();
    const originalSlots = [...map.cellPaletteSlots];
    const progress = { ...createEmptyWorkProgress('navigation-project', map, now), selectedCellIndex: 0 };
    const result = completeEmptyBoardCellAndFindNext(map, progress, 1, 0, getBoardBounds(0, 0, 4, 4, 2, 2), '2026-07-30T15:01:00.000Z');
    expect(result.progress.completedCellIndices).toEqual([0]);
    expect(result.nextIndex).toBe(1);
    expect(result.progress.selectedCellIndex).toBe(1);
    expect(map.cellPaletteSlots).toEqual(originalSlots);
  });

  it('当前色号在当前板全部完成后不再返回下一颗', () => {
    const map = navigationFixture();
    let progress = createEmptyWorkProgress('navigation-project', map, now);
    for (const index of [0, 1, 4, 5]) progress = toggleCompleted(progress, index, true, now);
    const bounds = getBoardBounds(0, 0, 4, 4, 2, 2);
    expect(findNextEmptyBoardCell(map, progress, 1, bounds)).toBeNull();
  });

  it('导航目标能换算为当前实体板的归一化中心，供 SVG 自动居中', () => {
    const bounds = getBoardBounds(1, 1, 104, 104, 52, 52);
    expect(emptyBoardCellCenter(52 * 104 + 52, bounds, 52, 52, 104)).toEqual({ x: .5 / 52, y: .5 / 52 });
    expect(emptyBoardCellCenter(0, bounds, 52, 52, 104)).toBeNull();
  });

  it('导航选中格随 WorkProgress 独立持久化，刷新后可恢复', async () => {
    const map = navigationFixture();
    const storage = new MemoryProjectProgressStorage();
    await storage.initialize();
    const progress = { ...await storage.createEmpty('navigation-project', map), currentPaletteSlot: 1, selectedCellIndex: 4, navigationOrder: 'column-major' as const };
    await storage.save('navigation-project', progress);
    await expect(storage.load('navigation-project')).resolves.toMatchObject({ currentPaletteSlot: 1, selectedCellIndex: 4, navigationOrder: 'column-major' });
  });
});
