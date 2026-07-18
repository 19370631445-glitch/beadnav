import { createDefaultCalibration } from '@/features/calibration/grid-geometry';
import { bilinearPoint, cellToIndex, findCellAtViewportPoint, generateCellsPath, getCellPolygon, indexToCell, viewportPointToGridCoordinate } from '@/features/pattern/cell-geometry';
import { addPaletteEntry, applySlots, countPatternMap, createEmptyPatternMap, deletePaletteEntry, hasPaletteData, replayOperation, switchPaletteProfile, updatePaletteEntry } from '@/features/pattern/pattern-map-service';
import { PatternMapDataError, validatePatternMap } from '@/features/pattern/pattern-map-validation';
import { MemoryProjectPatternStorage } from '@/storage/memory-project-pattern-storage';
import { CUSTOM_PALETTE_PROFILE_ID, MARD_221_EXAMPLE_CODES, MARD_221_PALETTE_PROFILE_ID } from '@/features/pattern/palette-profiles';
import { applyProjectChanges, createProjectRecord } from '@/storage/project-record';

const time = '2026-07-17T00:00:00.000Z';
const calibration = { ...createDefaultCalibration(1000, 1000, time), rows: 4, columns: 5 };

describe('单元格几何映射', () => {
  it('使用 row * columns + column 作为稳定索引', () => { expect(cellToIndex(3, 4, 5)).toBe(19); expect(indexToCell(19, 5)).toEqual({ row: 3, column: 4 }); });
  it('拒绝非法单元格坐标', () => { expect(() => cellToIndex(-1, 0, 5)).toThrow(); expect(() => indexToCell(-1, 5)).toThrow(); });
  it('双线性映射在矩形中得到预期坐标', () => { const point = bilinearPoint(calibration, .5, .5); expect(point.x).toBeCloseTo(.5); expect(point.y).toBeCloseTo(.5); });
  it('逆映射支持梯形四边形', () => { const trapezoid = { ...calibration, topLeft: { x: .2, y: .1 }, topRight: { x: .8, y: .1 }, bottomRight: { x: .95, y: .9 }, bottomLeft: { x: .05, y: .9 } }; const target = bilinearPoint(trapezoid, .7, .25); const result = viewportPointToGridCoordinate(target, { originX: 0, originY: 0, zoom: 1, panX: 0, panY: 0, containOffsetX: 0, containOffsetY: 0, displayedImageWidth: 1, displayedImageHeight: 1 }, trapezoid); expect(result?.u).toBeCloseTo(.7, 4); expect(result?.v).toBeCloseTo(.25, 4); });
  it('逆映射支持轻微透视造成的非平行四边形', () => { const perspective = { ...calibration, topLeft: { x: .16, y: .08 }, topRight: { x: .87, y: .14 }, bottomRight: { x: .93, y: .91 }, bottomLeft: { x: .04, y: .83 } }; const target = bilinearPoint(perspective, .34, .71); const screen = { x: 11 + 19 + 21 + target.x * 420 * 1.6, y: 7 - 8 + 13 + target.y * 360 * 1.6 }; const recovered = viewportPointToGridCoordinate(screen, { originX: 11, originY: 7, zoom: 1.6, panX: 19, panY: -8, containOffsetX: 21, containOffsetY: 13, displayedImageWidth: 420, displayedImageHeight: 360 }, perspective); expect(recovered?.u).toBeCloseTo(.34, 4); expect(recovered?.v).toBeCloseTo(.71, 4); });
  it('退化四边形无法收敛时安全返回 null', () => { const degenerate = { ...calibration, topLeft: { x: .5, y: .1 }, topRight: { x: .5, y: .3 }, bottomRight: { x: .5, y: .9 }, bottomLeft: { x: .5, y: .7 } }; expect(viewportPointToGridCoordinate({ x: .5, y: .02 }, { originX: 0, originY: 0, zoom: 1, panX: 0, panY: 0, containOffsetX: 0, containOffsetY: 0, displayedImageWidth: 1, displayedImageHeight: 1 }, degenerate)).toBeNull(); });
  it('点击四边形外返回 null，边界仍落在最后一格', () => { const viewport = { originX: 0, originY: 0, zoom: 1, panX: 0, panY: 0, containOffsetX: 0, containOffsetY: 0, displayedImageWidth: 1, displayedImageHeight: 1 }; expect(findCellAtViewportPoint({ x: .01, y: .5 }, viewport, calibration)).toBeNull(); expect(findCellAtViewportPoint({ x: .97, y: .97 }, viewport, calibration)).toEqual({ row: 3, column: 4 }); });
  it('缩放和平移后的点击仍映射正确', () => { const source = bilinearPoint(calibration, .3, .6); const point = { x: 20 + 30 + source.x * 100 * 2, y: 10 - 15 + source.y * 100 * 2 }; const viewport = { originX: 20, originY: 10, zoom: 2, panX: 30, panY: -15, containOffsetX: 0, containOffsetY: 0, displayedImageWidth: 100, displayedImageHeight: 100 }; expect(findCellAtViewportPoint(point, viewport, calibration)).toEqual({ row: 2, column: 1 }); });
  it('一个单元格为四边形，批量路径不是组件列表', () => { expect(getCellPolygon(1, 2, 4, 5, calibration)).toHaveLength(4); expect(generateCellsPath([0, 1, 2], 4, 5, calibration).match(/M /g)).toHaveLength(3); });
});

describe('PatternMap 色号与标注', () => {
  const base = () => createEmptyPatternMap('project-a', 2, 3, time, time);
  it('创建紧凑空 map，数组长度严格等于 rows * columns', () => { expect(base().cellPaletteSlots).toEqual([0, 0, 0, 0, 0, 0]); });
  it('色号会 trim、转大写，且不按显示颜色合并', () => { let map = addPaletteEntry(base(), { code: ' h18 ', displayColor: '#aaa', expectedCount: null, note: null }, time); map = addPaletteEntry(map, { code: 'H22', displayColor: '#aaa', expectedCount: null, note: null }, time); expect(map.palette.map((entry) => entry.code)).toEqual(['H18', 'H22']); expect(() => addPaletteEntry(map, { code: 'h18', displayColor: '#bbb', expectedCount: null, note: null }, time)).toThrow('已存在'); });
  it('slot 不因编辑和删除其他色号而重排', () => { let map = addPaletteEntry(base(), { code: 'H18', displayColor: '#aaa', expectedCount: null, note: null }, time); map = addPaletteEntry(map, { code: 'H22', displayColor: '#aaa', expectedCount: null, note: null }, time); const secondSlot = map.palette[1].slot; map = updatePaletteEntry(map, map.palette[0].slot, { code: 'H7' }, time); map = deletePaletteEntry(map, map.palette[0].slot, time); expect(map.palette[0].slot).toBe(secondSlot); });
  it('画笔拖动会去重、擦除与撤销重做按操作工作', () => { let map = addPaletteEntry(base(), { code: 'H18', displayColor: '#aaa', expectedCount: null, note: null }, time); const slot = map.palette[0].slot; const applied = applySlots(map, [0, 1, 1, 2], slot, time); expect(applied.operation?.changedCells).toEqual([0, 1, 2]); map = applied.map; expect(countPatternMap(map).annotated).toBe(3); map = replayOperation(map, applied.operation!, 'undo', time); expect(countPatternMap(map).annotated).toBe(0); map = replayOperation(map, applied.operation!, 'redo', time); expect(countPatternMap(map).bySlot.get(slot)).toBe(3); const erased = applySlots(map, [1], 0, time); expect(countPatternMap(erased.map).annotated).toBe(2); });
  it('删除正在使用的色号只清除该 slot 的格子', () => { let map = addPaletteEntry(base(), { code: 'H18', displayColor: '#aaa', expectedCount: null, note: null }, time); map = addPaletteEntry(map, { code: 'H22', displayColor: '#aaa', expectedCount: null, note: null }, time); const [first, second] = map.palette; map = applySlots(map, [0], first.slot, time).map; map = applySlots(map, [1], second.slot, time).map; map = deletePaletteEntry(map, first.slot, time); expect(map.cellPaletteSlots).toEqual([0, second.slot, 0, 0, 0, 0]); });
  it('编辑 code 后格子仍通过稳定 slot 关联到同一色号', () => { let map = addPaletteEntry(base(), { code: 'H18', displayColor: '#aaa', expectedCount: null, note: null }, time); const entry = map.palette[0]; map = applySlots(map, [4], entry.slot, time).map; map = updatePaletteEntry(map, entry.slot, { code: 'H22', displayColor: '#aaa' }, time); expect(map.cellPaletteSlots[4]).toBe(entry.slot); expect(map.palette.find((item) => item.slot === entry.slot)?.code).toBe('H22'); });
  it('色号的预计数量和备注可编辑，非法预计数量会被拒绝', () => { let map = addPaletteEntry(base(), { code: 'H18', displayColor: '#aaa', expectedCount: 120, note: '第一批' }, time); const slot = map.palette[0].slot; map = updatePaletteEntry(map, slot, { expectedCount: 130, note: '复核后' }, time); expect(map.palette[0]).toMatchObject({ expectedCount: 130, note: '复核后' }); expect(() => updatePaletteEntry(map, slot, { expectedCount: 0 }, time)).toThrow('预计数量'); });
  it('104×104 仅生成需要高亮的单一路径，不创建 10816 个单元组件', () => { const large = { ...calibration, rows: 104, columns: 104 }; const path = generateCellsPath([0, 10815], 104, 104, large); expect(path.match(/M /g)).toHaveLength(2); expect(path).not.toContain('<'); });
  it('运行时校验拒绝损坏 JSON', () => { const broken = { ...base(), cellPaletteSlots: [0] }; expect(() => validatePatternMap(broken)).toThrow(PatternMapDataError); });
  it('拒绝档案与 PaletteEntry 不一致的数据，避免静默混用同名色号', () => { const map = addPaletteEntry(base(), { code: 'H18', displayColor: '#aaa', expectedCount: null, note: null }, time); const broken = structuredClone(map); broken.palette[0].paletteProfileId = MARD_221_PALETTE_PROFILE_ID; expect(() => validatePatternMap(broken)).toThrow(PatternMapDataError); });
});

describe('PatternMap 存储契约', () => {
  it('Memory 存储保存、恢复、删除独立 map', async () => { const storage = new MemoryProjectPatternStorage(); await storage.initialize(); const map = await storage.createEmpty('project-a', 2, 2, time); const next = addPaletteEntry(map, { code: 'H18', displayColor: '#aaa', expectedCount: null, note: null }, time); await storage.save('project-a', next); expect((await storage.load('project-a'))?.palette[0].code).toBe('H18'); await storage.delete('project-a'); expect(await storage.exists('project-a')).toBe(false); });
  it('拒绝把另一个项目的 map 写入当前项目', async () => { const storage = new MemoryProjectPatternStorage(); const map = createEmptyPatternMap('one', 1, 1, time, time); await expect(storage.save('two', map)).rejects.toThrow('不属于当前项目'); });
});

describe('色卡档案切换', () => {
  const base = () => createEmptyPatternMap('project-a', 2, 3, time, time);

  it('空图纸可直接切换，且不影响图纸行列或校准引用', () => {
    const map = base(); const switched = switchPaletteProfile(map, MARD_221_PALETTE_PROFILE_ID, time);
    expect(switched.paletteProfileId).toBe(MARD_221_PALETTE_PROFILE_ID);
    expect(switched.palette).toEqual([]); expect(switched.cellPaletteSlots).toEqual([0, 0, 0, 0, 0, 0]);
    expect(switched.rows).toBe(map.rows); expect(switched.columns).toBe(map.columns); expect(switched.calibrationUpdatedAt).toBe(map.calibrationUpdatedAt);
  });

  it('有色号或标注时可识别为需要确认的切换', () => {
    let map = addPaletteEntry(base(), { code: 'H18', displayColor: '#808080', expectedCount: null, note: null }, time);
    expect(hasPaletteData(map)).toBe(true);
    map = applySlots(map, [0], map.palette[0].slot, time).map;
    expect(hasPaletteData(map)).toBe(true);
  });

  it('取消切换时原 map 完全不变；确认候选会清空色号和标注', () => {
    let map = addPaletteEntry(base(), { code: 'H18', displayColor: '#808080', expectedCount: null, note: null }, time);
    map = applySlots(map, [0, 1], map.palette[0].slot, time).map;
    const canceled = map;
    expect(canceled).toBe(map); expect(canceled.palette).toHaveLength(1); expect(canceled.cellPaletteSlots[0]).toBeGreaterThan(0);
    const confirmed = switchPaletteProfile(map, MARD_221_PALETTE_PROFILE_ID, time);
    expect(confirmed.palette).toEqual([]); expect(confirmed.cellPaletteSlots.every((slot) => slot === 0)).toBe(true);
    expect(map.palette).toHaveLength(1); expect(map.cellPaletteSlots[0]).toBeGreaterThan(0);
  });

  it('保存候选失败不会改变原 map，避免半完成状态', async () => {
    const storage = new MemoryProjectPatternStorage(); const map = addPaletteEntry(base(), { code: 'H18', displayColor: '#808080', expectedCount: null, note: null }, time);
    const candidate = switchPaletteProfile(map, MARD_221_PALETTE_PROFILE_ID, time);
    await expect(storage.save('another-project', candidate)).rejects.toThrow();
    expect(map.paletteProfileId).toBe(CUSTOM_PALETTE_PROFILE_ID); expect(map.palette).toHaveLength(1); expect(map.cellPaletteSlots).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it('MARD 221 示例只作为快捷示例，仍允许添加其他色号', () => {
    const map = createEmptyPatternMap('mard', 1, 1, time, time, MARD_221_PALETTE_PROFILE_ID);
    const next = addPaletteEntry(map, { code: 'H6', displayColor: '#808080', expectedCount: null, note: null }, time);
    expect(MARD_221_EXAMPLE_CODES).toEqual(['H7', 'H18', 'H22', 'C12', 'M15']);
    expect(next.palette[0]).toMatchObject({ code: 'H6', paletteProfileId: MARD_221_PALETTE_PROFILE_ID });
  });

  it('不同档案可独立拥有同名 code，且条目记录各自 profile', () => {
    const custom = addPaletteEntry(base(), { code: 'H18', displayColor: '#808080', expectedCount: null, note: null }, time);
    const mard = addPaletteEntry(createEmptyPatternMap('mard', 1, 1, time, time, MARD_221_PALETTE_PROFILE_ID), { code: 'h18', displayColor: '#808080', expectedCount: null, note: null }, time);
    expect(custom.palette[0].paletteProfileId).toBe(CUSTOM_PALETTE_PROFILE_ID);
    expect(mard.palette[0].paletteProfileId).toBe(MARD_221_PALETTE_PROFILE_ID);
    expect(custom.palette[0].code).toBe(mard.palette[0].code);
  });

  it('旧 PatternMap 缺少档案字段时安全迁移为自定义，不误认作 MARD', () => {
    const modern = addPaletteEntry(base(), { code: 'H18', displayColor: '#808080', expectedCount: null, note: null }, time);
    const legacy = structuredClone(modern) as unknown as Record<string, unknown>;
    delete legacy.paletteProfileId;
    delete (legacy.palette as Record<string, unknown>[])[0].paletteProfileId;
    const migrated = validatePatternMap(legacy);
    expect(migrated.paletteProfileId).toBe(CUSTOM_PALETTE_PROFILE_ID);
    expect(migrated.palette[0].paletteProfileId).toBe(CUSTOM_PALETTE_PROFILE_ID);
  });
});

describe('项目元数据与标注隔离', () => {
  it('修改实体板尺寸不会改变独立 PatternMap 的标注', () => {
    const project = createProjectRecord({ id: 'project-a', name: '测试', boardRows: 29, boardColumns: 29 }, { now: () => time, createId: () => 'unused' });
    let map = addPaletteEntry(createEmptyPatternMap(project.id, 2, 2, time, time), { code: 'H18', displayColor: '#aaa', expectedCount: null, note: null }, time);
    map = applySlots(map, [3], map.palette[0].slot, time).map;
    const resized = applyProjectChanges(project, { boardRows: 104, boardColumns: 104 }, () => '2026-07-18T00:00:00.000Z');
    expect(resized.boardRows).toBe(104);
    expect(resized.boardColumns).toBe(104);
    expect(map.cellPaletteSlots).toEqual([0, 0, 0, map.palette[0].slot]);
  });
});
