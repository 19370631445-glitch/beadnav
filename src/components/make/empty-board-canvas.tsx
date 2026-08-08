import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type GestureResponderEvent, Platform, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Svg, { G, Path, Rect } from 'react-native-svg';
import { PrimaryButton } from '@/components/ui/primary-button';
import { colors } from '@/constants/theme';
import { calculateContainLayout } from '@/features/calibration/grid-geometry';
import { emptyBoardCellCenter, emptyBoardCellPath, emptyBoardPointToGlobalIndex, type EmptyBoardRenderModel } from '@/features/make/empty-board-service';
import type { BoardBounds } from '@/features/workbench/board-layout';
import type { PaletteEntry } from '@/types/pattern';

interface EmptyBoardCanvasProps {
  bounds: BoardBounds;
  physicalBoardRows: number;
  physicalBoardColumns: number;
  patternColumns: number;
  palette: PaletteEntry[];
  model: EmptyBoardRenderModel;
  selectedSlot: number | null;
  selectedIndex: number | null;
  onCellPress(index: number): void;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 10;
const NAVIGATION_ZOOM = 3;

/**
 * 空板只维护少量 SVG Path：网格、按 slot 合并的完成层、当前色号提示层和单个目标。
 * memo 避免颜色任务列表的筛选/排序让 104×104 板重复生成 SVG。
 */
export const EmptyBoardCanvas = memo(function EmptyBoardCanvas({
  bounds,
  physicalBoardRows,
  physicalBoardColumns,
  patternColumns,
  palette,
  model,
  selectedSlot,
  selectedIndex,
  onCellPress,
}: EmptyBoardCanvasProps) {
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const [viewportSize, setViewportSize] = useState({ width: Math.max(320, screenWidth - 48), height: Math.max(420, screenHeight * .68) });
  const [zoom, setZoom] = useState(MIN_ZOOM);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [navigationMarkerVisible, setNavigationMarkerVisible] = useState(true);
  const viewportRef = useRef<View | null>(null);
  const pointer = useRef<{ id: number; startX: number; startY: number; lastX: number; lastY: number; moved: boolean } | null>(null);
  const nativePointer = useRef<{ startX: number; startY: number; lastX: number; lastY: number; moved: boolean } | null>(null);
  const contain = useMemo(
    () => calculateContainLayout(viewportSize.width, viewportSize.height, physicalBoardColumns, physicalBoardRows),
    [physicalBoardColumns, physicalBoardRows, viewportSize],
  );
  const selectedEntry = selectedSlot === null ? null : palette.find((entry) => entry.slot === selectedSlot) ?? null;
  const desiredHeight = Math.max(420, Math.round(screenHeight * .7));

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const element = viewportRef.current as unknown as HTMLElement | null;
    if (!element?.addEventListener) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      const point = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      const nextZoom = clampZoom(zoom * (event.deltaY < 0 ? 1.14 : 1 / 1.14));
      const imageX = (point.x - contain.offsetX - pan.x) / zoom;
      const imageY = (point.y - contain.offsetY - pan.y) / zoom;
      setPan({ x: point.x - contain.offsetX - imageX * nextZoom, y: point.y - contain.offsetY - imageY * nextZoom });
      setZoom(nextZoom);
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [contain.offsetX, contain.offsetY, pan.x, pan.y, zoom]);

  const returnToTarget = useCallback(() => {
    if (selectedIndex === null) return;
    const center = emptyBoardCellCenter(selectedIndex, bounds, physicalBoardRows, physicalBoardColumns, patternColumns);
    if (!center) return;
    setZoom(NAVIGATION_ZOOM);
    setPan({
      x: viewportSize.width / 2 - contain.offsetX - center.x * contain.displayedImageWidth * NAVIGATION_ZOOM,
      y: viewportSize.height / 2 - contain.offsetY - center.y * contain.displayedImageHeight * NAVIGATION_ZOOM,
    });
  }, [bounds, contain.displayedImageHeight, contain.displayedImageWidth, contain.offsetX, contain.offsetY, patternColumns, physicalBoardColumns, physicalBoardRows, selectedIndex, viewportSize.height, viewportSize.width]);

  useEffect(() => {
    if (selectedIndex === null) return undefined;
    let pulseTimer: ReturnType<typeof setInterval> | null = null;
    const startTimer = setTimeout(() => {
      returnToTarget();
      setNavigationMarkerVisible(true);
      let pulseCount = 0;
      pulseTimer = setInterval(() => {
        pulseCount += 1;
        setNavigationMarkerVisible((visible) => !visible);
        if (pulseCount >= 6 && pulseTimer) {
          clearInterval(pulseTimer);
          setNavigationMarkerVisible(true);
        }
      }, 160);
    }, 0);
    return () => {
      clearTimeout(startTimer);
      if (pulseTimer) clearInterval(pulseTimer);
    };
  }, [returnToTarget, selectedIndex]);

  const resetView = () => { setZoom(MIN_ZOOM); setPan({ x: 0, y: 0 }); };
  const zoomAtCenter = (next: number) => {
    const point = { x: viewportSize.width / 2, y: viewportSize.height / 2 };
    const nextZoom = clampZoom(next);
    const imageX = (point.x - contain.offsetX - pan.x) / zoom;
    const imageY = (point.y - contain.offsetY - pan.y) / zoom;
    setPan({ x: point.x - contain.offsetX - imageX * nextZoom, y: point.y - contain.offsetY - imageY * nextZoom });
    setZoom(nextZoom);
  };

  const pressAt = (localX: number, localY: number) => {
    const normalizedX = (localX - contain.offsetX - pan.x) / zoom / contain.displayedImageWidth;
    const normalizedY = (localY - contain.offsetY - pan.y) / zoom / contain.displayedImageHeight;
    const index = emptyBoardPointToGlobalIndex(normalizedX, normalizedY, bounds, physicalBoardRows, physicalBoardColumns, patternColumns);
    if (index !== null) onCellPress(index);
  };

  const onPointerDown = (event: unknown) => {
    const native = (event as { nativeEvent: { pointerId?: number; clientX?: number; clientY?: number } }).nativeEvent;
    const target = (event as { currentTarget?: { setPointerCapture?: (id: number) => void } }).currentTarget;
    const id = native.pointerId ?? 1;
    target?.setPointerCapture?.(id);
    pointer.current = { id, startX: native.clientX ?? 0, startY: native.clientY ?? 0, lastX: native.clientX ?? 0, lastY: native.clientY ?? 0, moved: false };
  };
  const onPointerMove = (event: unknown) => {
    const current = pointer.current;
    if (!current) return;
    const native = (event as { nativeEvent: { pointerId?: number; clientX?: number; clientY?: number } }).nativeEvent;
    if ((native.pointerId ?? 1) !== current.id) return;
    const x = native.clientX ?? current.lastX;
    const y = native.clientY ?? current.lastY;
    const moved = current.moved || Math.hypot(x - current.startX, y - current.startY) > 4;
    if (moved) setPan((value) => ({ x: value.x + x - current.lastX, y: value.y + y - current.lastY }));
    pointer.current = { ...current, lastX: x, lastY: y, moved };
  };
  const onPointerUp = (event: unknown) => {
    const current = pointer.current;
    if (!current) return;
    const native = (event as { nativeEvent: { clientX?: number; clientY?: number } }).nativeEvent;
    const target = (event as { currentTarget?: { getBoundingClientRect?: () => DOMRect; releasePointerCapture?: (id: number) => void } }).currentTarget;
    target?.releasePointerCapture?.(current.id);
    pointer.current = null;
    if (current.moved) return;
    const rect = target?.getBoundingClientRect?.();
    if (!rect) return;
    pressAt((native.clientX ?? current.lastX) - rect.left, (native.clientY ?? current.lastY) - rect.top);
  };

  const onNativeResponderGrant = (event: GestureResponderEvent) => {
    const { locationX, locationY } = event.nativeEvent;
    nativePointer.current = { startX: locationX, startY: locationY, lastX: locationX, lastY: locationY, moved: false };
  };
  const onNativeResponderMove = (event: GestureResponderEvent) => {
    const current = nativePointer.current;
    if (!current) return;
    const { locationX, locationY } = event.nativeEvent;
    const moved = current.moved || Math.hypot(locationX - current.startX, locationY - current.startY) > 4;
    if (moved) setPan((value) => ({ x: value.x + locationX - current.lastX, y: value.y + locationY - current.lastY }));
    nativePointer.current = { ...current, lastX: locationX, lastY: locationY, moved };
  };
  const onNativeResponderRelease = (event: GestureResponderEvent) => {
    const current = nativePointer.current;
    nativePointer.current = null;
    if (!current || current.moved) return;
    pressAt(event.nativeEvent.locationX, event.nativeEvent.locationY);
  };

  const transform = `translate(${contain.offsetX + pan.x} ${contain.offsetY + pan.y}) scale(${contain.displayedImageWidth * zoom} ${contain.displayedImageHeight * zoom})`;
  const selectedPath = selectedIndex === null ? '' : emptyBoardCellPath(selectedIndex, bounds, physicalBoardRows, physicalBoardColumns, patternColumns);

  return (
    <View style={styles.shell}>
      <View style={styles.toolbar}>
        <PrimaryButton label="适应屏幕" variant="secondary" onPress={resetView} />
        <PrimaryButton label="−" variant="secondary" onPress={() => zoomAtCenter(zoom / 1.25)} />
        <Text style={styles.zoom}>{Math.round(zoom * 100)}%</Text>
        <PrimaryButton label="+" variant="secondary" onPress={() => zoomAtCenter(zoom * 1.25)} />
        <PrimaryButton label="重置视图" variant="secondary" onPress={resetView} />
        <PrimaryButton label="回到当前目标" variant="secondary" onPress={returnToTarget} disabled={selectedIndex === null} />
      </View>
      <View
        ref={viewportRef}
        style={[styles.viewport, { height: desiredHeight }]}
        onLayout={(event) => setViewportSize({ width: event.nativeEvent.layout.width, height: event.nativeEvent.layout.height })}
      >
        <Svg width={viewportSize.width} height={viewportSize.height} style={styles.svg} pointerEvents="none">
          <G transform={transform}>
            <Rect x={0} y={0} width={1} height={1} fill="#FFFFFF" stroke="#2D3D5F" strokeWidth={.006 / zoom} />
            {model.completedLayers.map((layer) => {
              const entry = palette.find((item) => item.slot === layer.slot);
              return <Path key={layer.slot} d={layer.path} fill={entry?.displayColor ?? '#777777'} stroke="#FFFFFF" strokeWidth={.0012 / zoom} />;
            })}
            <Path d={model.pendingSelectedPath} fill={selectedEntry?.displayColor ?? colors.primary} opacity={.48} stroke="#3A4D73" strokeWidth={.0018 / zoom} />
            <Path d={model.minorGridPath} fill="none" stroke="#CBD3E0" strokeWidth={.0007 / zoom} />
            <Path d={model.majorGridPath} fill="none" stroke="#77839A" strokeWidth={.0018 / zoom} />
            {selectedPath ? <Path d={selectedPath} fill="#FFD84D" fillOpacity={navigationMarkerVisible ? .3 : .12} stroke="#D82D2D" opacity={navigationMarkerVisible ? 1 : .7} strokeWidth={.006 / zoom} /> : null}
          </G>
        </Svg>
        <View
          style={styles.interaction}
          {...(Platform.OS === 'web'
            ? ({ onPointerDown, onPointerMove, onPointerUp, onPointerCancel: () => { pointer.current = null; } } as object)
            : {
                onStartShouldSetResponder: () => true,
                onMoveShouldSetResponder: () => true,
                onResponderGrant: onNativeResponderGrant,
                onResponderMove: onNativeResponderMove,
                onResponderRelease: onNativeResponderRelease,
                onResponderTerminate: () => { nativePointer.current = null; },
              })}
        />
        <View style={styles.hud} pointerEvents="none">
          <Text style={styles.hudText}>{selectedEntry ? `${selectedEntry.code} · 待完成 ${model.pendingSelectedIndices.length}` : '请选择色号'}</Text>
          {selectedIndex !== null ? <Text style={styles.hudText}>目标：第 {Math.floor(selectedIndex / patternColumns) + 1} 行 · 第 {selectedIndex % patternColumns + 1} 列</Text> : null}
          <Text style={styles.hudText}>实体板 {physicalBoardRows} × {physicalBoardColumns}</Text>
        </View>
      </View>
    </View>
  );
});

const clampZoom = (value: number) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, value));

const styles = StyleSheet.create({
  shell: { gap: 8 },
  toolbar: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' },
  zoom: { minWidth: 54, color: colors.text, textAlign: 'center', fontWeight: '800' },
  viewport: { position: 'relative', overflow: 'hidden', backgroundColor: '#E8EDF5', touchAction: 'none' as never, borderRadius: 14, borderWidth: 1, borderColor: colors.border },
  svg: { position: 'absolute', left: 0, top: 0, zIndex: 1 },
  interaction: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, zIndex: 2, cursor: 'grab' as never, touchAction: 'none' as never },
  hud: { position: 'absolute', left: 10, top: 10, zIndex: 3, gap: 4 },
  hudText: { color: '#FFFFFF', backgroundColor: 'rgba(29,42,70,.78)', borderRadius: 7, overflow: 'hidden', paddingHorizontal: 8, paddingVertical: 4, fontSize: 12 },
});
