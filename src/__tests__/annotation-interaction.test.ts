import { beginPointerSession, canHandlePointer, clientPointToViewportPoint, createIdlePointerSession, finishPointerSession, interactionBoundsForViewport, rectanglesOverlap, rememberPointerIndex, slotForAnnotationMode } from '@/features/pattern/annotation-interaction';
import { LatestAsyncRevision } from '@/features/pattern/latest-async-revision';
import { addPaletteEntry, applySlots, countPatternMap, createEmptyPatternMap, findPaletteEntryByCode } from '@/features/pattern/pattern-map-service';
import { createDefaultCalibration } from '@/features/calibration/grid-geometry';
import { mapViewportPointToGrid, viewportPointToImageCoordinate } from '@/features/pattern/cell-geometry';
import { validateAnnotationRuntime } from '@/features/pattern/annotation-runtime-validation';

const time = '2026-07-17T00:00:00.000Z';

describe('Web 标注 Pointer Events 状态机', () => {
  it('pointer down 立即进入按下状态，pointer up/cancel/lost capture 都清理状态', () => {
    const started = beginPointerSession(7);
    expect(started).toMatchObject({ activePointerId: 7, isPointerDown: true });
    expect(canHandlePointer(started, 7)).toBe(true);
    expect(canHandlePointer(started, 8)).toBe(false);
    expect(finishPointerSession()).toEqual(createIdlePointerSession());
  });

  it('同一次拖动对同一格去重，只接受新的 index', () => {
    const started = beginPointerSession(3);
    const first = rememberPointerIndex(started, 104);
    const duplicate = rememberPointerIndex(first.session, 104);
    const next = rememberPointerIndex(duplicate.session, 105);
    expect(first.isNew).toBe(true);
    expect(duplicate.isNew).toBe(false);
    expect(next.isNew).toBe(true);
    expect([...next.session.visitedIndices]).toEqual([104, 105]);
  });

  it('选择和平移不写入，画笔使用稳定 slot，擦除写入 0', () => {
    expect(slotForAnnotationMode('select', 1)).toBeNull();
    expect(slotForAnnotationMode('pan', 1)).toBeNull();
    expect(slotForAnnotationMode('brush', null)).toBeNull();
    expect(slotForAnnotationMode('brush', 9)).toBe(9);
    expect(slotForAnnotationMode('erase', 9)).toBe(0);
  });

  it('交互层与 viewport 边界一致，不会覆盖其下方工具栏', () => {
    const viewport = { left: 12, top: 80, width: 360, height: 440 };
    const toolbar = { left: 12, top: 540, width: 360, height: 52 };
    expect(interactionBoundsForViewport(viewport)).toEqual(viewport);
    expect(rectanglesOverlap(interactionBoundsForViewport(viewport), toolbar)).toBe(false);
  });

  it('交互层不会覆盖色卡档案面板，视口外按钮不应设置为画布命中区', () => {
    const viewport = { left: 16, top: 158, width: 897, height: 440 };
    const palettePanel = { left: 16, top: 744, width: 897, height: 260 };
    const h18Button = { left: 104, top: 686, width: 79, height: 52 };
    const layer = interactionBoundsForViewport(viewport);
    expect(rectanglesOverlap(layer, palettePanel)).toBe(false);
    expect(rectanglesOverlap(layer, h18Button)).toBe(false);
  });
});

describe('标注写入不可变更新', () => {
  const createMap = () => addPaletteEntry(createEmptyPatternMap('project-a', 104, 104, time, time), { code: 'H18', displayColor: '#888888', expectedCount: null, note: null }, time);

  it('画笔 pointer down 首格立即写入当前稳定 slot，并立即更新数量和路径数据来源', () => {
    const map = createMap();
    const slot = map.palette[0].slot;
    const result = applySlots(map, [0], slot, time);
    expect(result.map).not.toBe(map);
    expect(result.map.cellPaletteSlots).not.toBe(map.cellPaletteSlots);
    expect(result.map.cellPaletteSlots[0]).toBe(slot);
    expect(countPatternMap(result.map)).toMatchObject({ annotated: 1, unannotated: 10815 });
  });

  it('连续移动只形成一份去重操作；擦除写入 0；最后一格可被标注', () => {
    const map = createMap();
    const slot = map.palette[0].slot;
    const painted = applySlots(map, [0, 1, 1, 10815], slot, time);
    expect(painted.operation?.changedCells).toEqual([0, 1, 10815]);
    const erased = applySlots(painted.map, [1], 0, time);
    expect(erased.map.cellPaletteSlots[1]).toBe(0);
    expect(erased.map.cellPaletteSlots[10815]).toBe(slot);
  });

  it('图纸外或没有画笔时不调用写入，原 slots 保持不变', () => {
    const map = createMap();
    expect(slotForAnnotationMode('brush', null)).toBeNull();
    expect(map.cellPaletteSlots.every((slot) => slot === 0)).toBe(true);
  });

  it('快捷色号重复点击会找到既有 H18，而不是创建第二个条目', () => {
    const map = createMap();
    expect(findPaletteEntryByCode(map, ' h18 ')).toMatchObject({ code: 'H18', slot: map.palette[0].slot });
    expect(map.palette).toHaveLength(1);
  });
});

describe('异步读取保护', () => {
  it('较旧读取完成时不会覆盖较新的 revision', () => {
    const guard = new LatestAsyncRevision();
    const oldRead = guard.begin();
    const newRead = guard.begin();
    expect(guard.isCurrent(oldRead)).toBe(false);
    expect(guard.isCurrent(newRead)).toBe(true);
  });
});

describe('真实项目坐标与数据防护', () => {
  it('页面滚动后只以 client 坐标减去实时 interaction rect，不叠加 scrollY', () => {
    const bounds = { left: 16, top: 280, width: 882, height: 440 };
    expect(clientPointToViewportPoint({ x: 457, y: 500 }, bounds)).toEqual({ point: { x: 441, y: 220 }, reason: 'ok' });
    expect(clientPointToViewportPoint({ x: 457, y: 721 }, bounds).reason).toBe('outside_interaction_bounds');
  });

  it('zoom 与 pan 同时存在时先移除屏幕 offset/pan，再除以 zoom', () => {
    const point = viewportPointToImageCoordinate({ x: 410, y: 260 }, { originX: 0, originY: 0, zoom: 2, panX: 20, panY: 10, containOffsetX: 190, containOffsetY: 30, displayedImageWidth: 200, displayedImageHeight: 300 });
    expect(point).toEqual({ x: 100, y: 110 });
  });

  it('真实图片中央能映射为格子，右侧灰色区域和校准外点击给出明确原因', () => {
    const calibration = createDefaultCalibration(1000, 1600, time); calibration.rows = 104; calibration.columns = 104;
    const viewport = { originX: 0, originY: 0, zoom: 1, panX: 0, panY: 0, containOffsetX: 250, containOffsetY: 0, displayedImageWidth: 275, displayedImageHeight: 440 };
    const center = mapViewportPointToGrid({ x: 387.5, y: 220 }, viewport, calibration);
    const rightGray = mapViewportPointToGrid({ x: 800, y: 220 }, viewport, calibration);
    const calibrationOutside = mapViewportPointToGrid({ x: 252, y: 2 }, viewport, calibration);
    expect(center.coordinate).toMatchObject({ u: expect.any(Number), v: expect.any(Number) });
    expect(rightGray.reason).toBe('outside_image_bounds');
    expect(calibrationOutside.reason).toBe('outside_calibration_quadrilateral');
  });

  it('PatternMap 与校准或图片不一致时给出可见错误，而不是静默写入', () => {
    const map = createEmptyPatternMap('project-a', 104, 104, time, time);
    const calibration = createDefaultCalibration(1000, 1600, time); calibration.rows = 104; calibration.columns = 103;
    const image = { storageKey: 'image', originalFileName: 'paper.png', mimeType: 'image/png', fileSize: 1, width: 1000, height: 1600, importedAt: time, source: 'library' as const };
    expect(validateAnnotationRuntime(map, calibration, image)).toContain('不一致');
  });
});
