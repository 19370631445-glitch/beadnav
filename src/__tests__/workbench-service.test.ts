import { createDefaultCalibration } from '@/features/calibration/grid-geometry';
import { buildWorkbenchHighlight, coordinatesForSlot, findIndicesForSlot, getWorkbenchReadiness } from '@/features/workbench/workbench-service';
import { defaultWorkbenchPreferences, loadWorkbenchPreferences } from '@/features/workbench/workbench-preferences';
import { addPaletteEntry, applySlots, createEmptyPatternMap, deletePaletteEntry, updatePaletteEntry } from '@/features/pattern/pattern-map-service';
import type { PatternProject } from '@/types/pattern';

const calibration = { ...createDefaultCalibration(1000, 1200), rows: 4, columns: 4 };
const project: PatternProject = {
  id: 'project-1', name: '工作台测试', createdAt: '2026-01-01', updatedAt: '2026-01-01', schemaVersion: 3,
  image: { storageKey: 'image-1', originalFileName: 'a.png', mimeType: 'image/png', fileSize: 1, width: 1000, height: 1200, importedAt: '2026-01-01', source: 'library' },
  rows: 4, columns: 4, boardRows: 52, boardColumns: 52, currentBoard: { row: 1, column: 1 }, gridCalibration: calibration,
  palette: [], cells: [], completionProgress: { completedCells: 0, totalCells: 0 },
};

function mapWithTwoEntries() {
  let map = createEmptyPatternMap(project.id, 4, 4, calibration.updatedAt, '2026-01-01');
  map = addPaletteEntry(map, { id: 'h18', code: 'H18', displayColor: '#999999', expectedCount: 3, note: null }, '2026-01-01');
  map = addPaletteEntry(map, { id: 'h22', code: 'H22', displayColor: '#999999', expectedCount: null, note: null }, '2026-01-01');
  map = applySlots(map, [0, 5, 15], 1, '2026-01-01').map;
  return applySlots(map, [1, 2], 2, '2026-01-01').map;
}

describe('Phase 2B 工作台 slot 与 SVG 路径', () => {
  it('严格按 slot 筛选，显示颜色相同的 H18/H22 不会合并', () => {
    const map = mapWithTwoEntries();
    expect(findIndicesForSlot(map, 1)).toEqual([0, 5, 15]);
    expect(findIndicesForSlot(map, 2)).toEqual([1, 2]);
  });

  it('编辑 code 或删除另一色号不会改变当前 slot 的高亮关系', () => {
    let map = mapWithTwoEntries();
    map = updatePaletteEntry(map, 1, { code: 'H18-NEW' }, '2026-01-02');
    map = deletePaletteEntry(map, 2, '2026-01-02');
    expect(findIndicesForSlot(map, 1)).toEqual([0, 5, 15]);
  });

  it('空色号、单格与多格都生成单一字符串路径，而非逐格组件', () => {
    const map = mapWithTwoEntries();
    expect(buildWorkbenchHighlight(map, calibration, null).path).toBe('');
    const model = buildWorkbenchHighlight(map, calibration, 1);
    expect(model.indices).toHaveLength(3);
    expect(model.path.match(/M /g)).toHaveLength(3);
    expect(model.pathLength).toBeGreaterThan(0);
  });

  it('104×104 大图只产生一个 SVG Path 字符串', () => {
    let map = createEmptyPatternMap('large', 104, 104, calibration.updatedAt, '2026-01-01');
    map = addPaletteEntry(map, { id: 'x', code: 'X', displayColor: '#111111', expectedCount: null, note: null }, '2026-01-01');
    map = applySlots(map, Array.from({ length: 10816 }, (_, index) => index), 1, '2026-01-01').map;
    const largeCalibration = { ...calibration, rows: 104, columns: 104 };
    const model = buildWorkbenchHighlight(map, largeCalibration, 1);
    expect(model.indices).toHaveLength(10816);
    expect(typeof model.path).toBe('string');
    expect(model.path.match(/M /g)).toHaveLength(10816);
  });

  it('坐标列表支持行优先与列优先排序', () => {
    const map = mapWithTwoEntries();
    expect(coordinatesForSlot(map, 1, 'row').map((cell) => [cell.row, cell.column])).toEqual([[0, 0], [1, 1], [3, 3]]);
    expect(coordinatesForSlot(map, 1, 'column').map((cell) => [cell.row, cell.column])).toEqual([[0, 0], [1, 1], [3, 3]]);
  });

  it('不完整项目返回可操作的入口提示', () => {
    expect(getWorkbenchReadiness({ ...project, image: null }, null)).toMatchObject({ ready: false, action: 'import' });
    expect(getWorkbenchReadiness(project, null)).toMatchObject({ ready: false, action: 'annotate' });
    expect(getWorkbenchReadiness(project, mapWithTwoEntries())).toEqual({ ready: true, action: null, message: null });
  });

  it('损坏的 Web 偏好安全退回默认值', () => {
    expect(loadWorkbenchPreferences('without-browser-storage')).toEqual(defaultWorkbenchPreferences);
  });
});
