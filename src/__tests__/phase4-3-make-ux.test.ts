import { buildEmptyBoardRenderModel, emptyBoardCellPath } from '@/features/make/empty-board-service';
import { defaultMakePreferences, normalizeMakePreferences, saveMakePreferences, loadMakePreferences } from '@/features/make/make-preferences';
import { MakeProgressSaveCoordinator, type MakeSaveSnapshot } from '@/features/make/make-progress-save-coordinator';
import {
  MAKE_UNDO_LIMIT,
  applyMakeCellPress,
  boardForMakeIndex,
  buildMakeColorTasks,
  buildMakeProgressSummary,
  completeMakeCellWithHistory,
  filterAndSortMakeTasks,
  jumpToMakeCell,
  makeBoardLabel,
  recommendNextMakeTask,
  undoLastMakeCompletion,
} from '@/features/make/make-task-service';
import { addPaletteEntry, applySlots, createEmptyPatternMap } from '@/features/pattern/pattern-map-service';
import { calculateBoardGrid, getBoardBounds } from '@/features/workbench/board-layout';
import { createEmptyWorkProgress, toggleCompleted } from '@/features/workbench/completion-map';
import { validateProgress } from '@/storage/project-progress-storage.web';

const now = '2026-08-08T08:00:00.000Z';

function fixture() {
  let map = createEmptyPatternMap('phase-4-3', 4, 4, now, now);
  map = addPaletteEntry(map, { code: 'H18', displayColor: '#eeeeee', expectedCount: null, note: null }, now);
  map = addPaletteEntry(map, { code: 'H22', displayColor: '#eeeeee', expectedCount: null, note: null }, now);
  map = addPaletteEntry(map, { code: 'C21', displayColor: '#f6f6f6', expectedCount: null, note: null }, now);
  map = applySlots(map, [0, 1, 4, 5, 8], 1, now).map;
  map = applySlots(map, [2, 6, 10], 2, now).map;
  map = applySlots(map, [3], 3, now).map;
  return map;
}

describe('Phase 4.3 空板制作体验', () => {
  it('颜色列表按稳定 slot 统计总数、完成数和当前板剩余', () => {
    const map = fixture();
    let progress = createEmptyWorkProgress(map.projectId, map, now);
    progress = toggleCompleted(progress, 0, true, now);
    const tasks = buildMakeColorTasks(map, progress.completedCellIndices, getBoardBounds(0, 0, 4, 4, 2, 2));
    expect(tasks.find((task) => task.entry.slot === 1)).toMatchObject({ total: 5, completed: 1, remaining: 4, currentBoardTotal: 4, currentBoardRemaining: 3, status: 'in-progress' });
  });

  it('未开始、当前板完成和全部完成状态可区分', () => {
    const map = fixture();
    let progress = createEmptyWorkProgress(map.projectId, map, now);
    for (const index of [0, 1, 4, 5]) progress = toggleCompleted(progress, index, true, now);
    const tasks = buildMakeColorTasks(map, progress.completedCellIndices, getBoardBounds(0, 0, 4, 4, 2, 2));
    expect(tasks.find((task) => task.entry.slot === 1)?.status).toBe('current-board-complete');
    expect(tasks.find((task) => task.entry.slot === 2)?.status).toBe('not-started');
  });

  it('全部完成筛选只返回已完成色号', () => {
    const map = fixture();
    let progress = createEmptyWorkProgress(map.projectId, map, now);
    progress = toggleCompleted(progress, 3, true, now);
    const tasks = buildMakeColorTasks(map, progress.completedCellIndices, getBoardBounds(0, 0, 4, 4, 4, 4));
    expect(filterAndSortMakeTasks(tasks, 'completed', 'current-order').map((task) => task.entry.code)).toEqual(['C21']);
  });

  it('进行中筛选包含当前板完成但全图未完成的任务', () => {
    const map = fixture();
    let progress = createEmptyWorkProgress(map.projectId, map, now);
    for (const index of [0, 1, 4, 5]) progress = toggleCompleted(progress, index, true, now);
    const tasks = buildMakeColorTasks(map, progress.completedCellIndices, getBoardBounds(0, 0, 4, 4, 2, 2));
    expect(filterAndSortMakeTasks(tasks, 'in-progress', 'current-order').map((task) => task.entry.code)).toContain('H18');
  });

  it('剩余数量排序使用 slot 作为稳定 tie-breaker', () => {
    const tasks = buildMakeColorTasks(fixture(), createEmptyWorkProgress('phase-4-3', fixture(), now).completedCellIndices, getBoardBounds(0, 0, 4, 4, 4, 4));
    expect(filterAndSortMakeTasks(tasks, 'all', 'remaining').map((task) => task.entry.slot)).toEqual([1, 2, 3]);
  });

  it('code 排序不依赖 displayColor', () => {
    const map = fixture();
    const tasks = buildMakeColorTasks(map, createEmptyWorkProgress(map.projectId, map, now).completedCellIndices, getBoardBounds(0, 0, 4, 4, 4, 4));
    expect(filterAndSortMakeTasks(tasks, 'all', 'code').map((task) => task.entry.code)).toEqual(['C21', 'H18', 'H22']);
  });

  it('当前色号完成后推荐当前板仍有格且全局剩余最多的色号', () => {
    const map = fixture();
    const tasks = buildMakeColorTasks(map, createEmptyWorkProgress(map.projectId, map, now).completedCellIndices, getBoardBounds(0, 0, 4, 4, 4, 4));
    expect(recommendNextMakeTask(tasks, 1)?.entry.code).toBe('H22');
  });

  it('推荐数量相同时按 slot 决定，不按相似显示颜色合并', () => {
    const map = fixture();
    const tasks = buildMakeColorTasks(map, createEmptyWorkProgress(map.projectId, map, now).completedCellIndices, getBoardBounds(0, 0, 4, 4, 4, 4));
    tasks.find((task) => task.entry.slot === 2)!.remaining = 1;
    expect(recommendNextMakeTask(tasks, 1)?.entry.slot).toBe(2);
  });

  it('所有颜色完成时不再推荐', () => {
    const map = fixture();
    let progress = createEmptyWorkProgress(map.projectId, map, now);
    map.cellPaletteSlots.forEach((slot, index) => { if (slot > 0) progress = toggleCompleted(progress, index, true, now); });
    expect(recommendNextMakeTask(buildMakeColorTasks(map, progress.completedCellIndices, getBoardBounds(0, 0, 4, 4, 4, 4)), null)).toBeNull();
  });

  it('整体和当前板进度不把 slot 0 算作需要制作的豆', () => {
    const map = fixture();
    const progress = toggleCompleted(createEmptyWorkProgress(map.projectId, map, now), 0, true, now);
    const summary = buildMakeProgressSummary(buildMakeColorTasks(map, progress.completedCellIndices, getBoardBounds(0, 0, 4, 4, 2, 2)), 1);
    expect(summary.overall).toMatchObject({ completed: 1, total: 9 });
    expect(summary.currentBoard.total).toBe(4);
  });

  it('完成一颗会加入撤销历史且不修改 PatternMap', () => {
    const map = fixture();
    const original = [...map.cellPaletteSlots];
    const progress = completeMakeCellWithHistory(createEmptyWorkProgress(map.projectId, map, now), 0, now);
    expect(progress.makeUndoHistory).toEqual([0]);
    expect(progress.completedCellIndices).toEqual([0]);
    expect(map.cellPaletteSlots).toEqual(original);
  });

  it('同一格重复完成不会产生重复历史', () => {
    const initial = createEmptyWorkProgress('phase-4-3', fixture(), now);
    const once = completeMakeCellWithHistory(initial, 0, now);
    expect(completeMakeCellWithHistory(once, 0, now)).toBe(once);
  });

  it('撤销历史最多保留 40 次', () => {
    const map = createEmptyPatternMap('large', 1, 50, now, now);
    let progress = createEmptyWorkProgress(map.projectId, map, now);
    for (let index = 0; index < 50; index += 1) progress = completeMakeCellWithHistory(progress, index, now);
    expect(progress.makeUndoHistory).toHaveLength(MAKE_UNDO_LIMIT);
    expect(progress.makeUndoHistory?.[0]).toBe(10);
  });

  it('撤销上一颗恢复正确格子并把目标移回该格', () => {
    let progress = createEmptyWorkProgress('phase-4-3', fixture(), now);
    progress = completeMakeCellWithHistory(progress, 0, now);
    const result = undoLastMakeCompletion(progress, now);
    expect(result.index).toBe(0);
    expect(result.progress.completedCellIndices).toEqual([]);
    expect(result.progress.selectedCellIndex).toBe(0);
  });

  it('连续撤销遵守后进先出顺序', () => {
    let progress = createEmptyWorkProgress('phase-4-3', fixture(), now);
    progress = completeMakeCellWithHistory(completeMakeCellWithHistory(progress, 0, now), 1, now);
    const first = undoLastMakeCompletion(progress, now);
    const second = undoLastMakeCompletion(first.progress, now);
    expect([first.index, second.index]).toEqual([1, 0]);
  });

  it('没有制作历史时撤销安全返回 null', () => {
    expect(undoLastMakeCompletion(createEmptyWorkProgress('phase-4-3', fixture(), now), now).index).toBeNull();
  });

  it('行列跳转使用 1-based 输入映射到全局 index', () => {
    expect(jumpToMakeCell('4', '4', 4, 4)).toEqual({ index: 15, row: 3, column: 3 });
  });

  it('越界和非整数跳转会被拒绝', () => {
    expect(() => jumpToMakeCell('0', '1', 4, 4)).toThrow('超出范围');
    expect(() => jumpToMakeCell('1.5', '2', 4, 4)).toThrow('整数');
  });

  it('跳转结果不携带或修改当前 slot', () => {
    const result = jumpToMakeCell(2, 3, 4, 4);
    expect(result).not.toHaveProperty('paletteSlot');
  });

  it('52×52 实体板会把 104×104 图案分为 2×2', () => {
    const grid = calculateBoardGrid(104, 104, 52, 52);
    expect(grid).toEqual({ boardRowCount: 2, boardColumnCount: 2 });
    expect(makeBoardLabel(1, 1, grid)).toBe('板 4：右下');
  });

  it('104×104 实体板保持一整板，不错误拆分', () => {
    const grid = calculateBoardGrid(104, 104, 104, 104);
    expect(grid).toEqual({ boardRowCount: 1, boardColumnCount: 1 });
    expect(makeBoardLabel(0, 0, grid)).toBe('板 1：整板');
  });

  it('全局 index 能定位到正确实体板', () => {
    const bounds = boardForMakeIndex(103 * 104 + 103, createEmptyPatternMap('board', 104, 104, now, now), 52, 52);
    expect(bounds).toMatchObject({ boardRow: 1, boardColumn: 1 });
  });

  it('防误触偏好默认使用模式 B', () => {
    expect(defaultMakePreferences.completionMode).toBe('button');
    expect(normalizeMakePreferences({ completionMode: 'invalid' }).completionMode).toBe('button');
  });

  it('防误触模式 B 下点击格子只选择，不会完成', () => {
    const map = fixture();
    const progress = { ...createEmptyWorkProgress(map.projectId, map, now), currentPaletteSlot: 1 };
    const result = applyMakeCellPress(map, progress, 0, 'button', now);
    expect(result).toMatchObject({ completed: false, reason: 'selected-only' });
    expect(result.progress.selectedCellIndex).toBe(0);
    expect(result.progress.completedCellIndices).toEqual([]);
  });

  it('模式 A 只完成当前 slot，其他 slot 仍只选择', () => {
    const map = fixture();
    const progress = { ...createEmptyWorkProgress(map.projectId, map, now), currentPaletteSlot: 1 };
    expect(applyMakeCellPress(map, progress, 0, 'tap', now).progress.completedCellIndices).toEqual([0]);
    const other = applyMakeCellPress(map, progress, 2, 'tap', now);
    expect(other).toMatchObject({ completed: false, reason: 'different-slot' });
    expect(other.progress.completedCellIndices).toEqual([]);
  });

  it('制作偏好可恢复防误触模式与列表设置', () => {
    const saved = saveMakePreferences('preferences-project', { completionMode: 'tap', taskFilter: 'unfinished', taskSort: 'remaining' });
    expect(saved).toEqual({ completionMode: 'tap', taskFilter: 'unfinished', taskSort: 'remaining' });
    expect(loadMakePreferences('preferences-project')).toEqual(saved);
  });

  it('旧 WorkProgress 没有撤销字段时可直接读取为空历史', () => {
    const map = fixture();
    const old = createEmptyWorkProgress(map.projectId, map, now);
    delete old.makeUndoHistory;
    expect(validateProgress(old, map.projectId).makeUndoHistory).toEqual([]);
  });

  it('损坏或已取消完成的撤销索引会在读取时被清理', () => {
    const map = fixture();
    const progress = { ...toggleCompleted(createEmptyWorkProgress(map.projectId, map, now), 0, true, now), makeUndoHistory: [0, 1, -1, 99] };
    expect(validateProgress(progress, map.projectId).makeUndoHistory).toEqual([0]);
  });

  it('保存成功后状态明确变为已保存', async () => {
    const states: MakeSaveSnapshot[] = [];
    const coordinator = new MakeProgressSaveCoordinator(async () => undefined, (state) => states.push(state));
    await coordinator.enqueue(createEmptyWorkProgress('phase-4-3', fixture(), now));
    expect(states.map((state) => state.state)).toEqual(['saving', 'saved']);
  });

  it('保存失败显示失败，重试后可以恢复已保存', async () => {
    const states: MakeSaveSnapshot[] = [];
    let attempts = 0;
    const coordinator = new MakeProgressSaveCoordinator(async () => { attempts += 1; if (attempts === 1) throw new Error('disk full'); }, (state) => states.push(state));
    await expect(coordinator.enqueue(createEmptyWorkProgress('phase-4-3', fixture(), now))).rejects.toThrow('disk full');
    await coordinator.retry();
    expect(states.map((state) => state.state)).toEqual(['saving', 'failed', 'saving', 'saved']);
  });

  it('刷新后恢复 current board、slot、selectedCellIndex 和撤销历史', () => {
    const map = fixture();
    const progress = { ...completeMakeCellWithHistory(createEmptyWorkProgress(map.projectId, map, now), 0, now), currentBoardRow: 1, currentBoardColumn: 1, currentPaletteSlot: 1, selectedCellIndex: 15 };
    expect(validateProgress(progress, map.projectId)).toMatchObject({ currentBoardRow: 1, currentBoardColumn: 1, currentPaletteSlot: 1, selectedCellIndex: 15, makeUndoHistory: [0] });
  });

  it('已完成色号重新打开后仍生成完成层并允许目标框单独绘制', () => {
    const map = fixture();
    let progress = createEmptyWorkProgress(map.projectId, map, now);
    for (const index of [0, 1, 4, 5, 8]) progress = toggleCompleted(progress, index, true, now);
    const bounds = getBoardBounds(0, 0, 4, 4, 4, 4);
    const model = buildEmptyBoardRenderModel(map, progress.completedCellIndices, bounds, 4, 4, 1);
    expect(model.completedLayers.find((layer) => layer.slot === 1)?.count).toBe(5);
    expect(emptyBoardCellPath(0, bounds, 4, 4, map.columns)).not.toBe('');
  });

  it('H18 与 H22 即使显示色相同也始终按不同 slot 统计和导航', () => {
    const map = fixture();
    const tasks = buildMakeColorTasks(map, createEmptyWorkProgress(map.projectId, map, now).completedCellIndices, getBoardBounds(0, 0, 4, 4, 4, 4));
    expect(tasks.find((task) => task.entry.code === 'H18')?.entry.slot).not.toBe(tasks.find((task) => task.entry.code === 'H22')?.entry.slot);
    expect(tasks.find((task) => task.entry.code === 'H18')?.total).toBe(5);
    expect(tasks.find((task) => task.entry.code === 'H22')?.total).toBe(3);
  });
});
