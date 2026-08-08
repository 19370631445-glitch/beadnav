import { useEffect, useMemo, useRef, useState } from 'react';
import { Image, Platform, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Svg, { G, Path, Polygon } from 'react-native-svg';
import { PrimaryButton } from '@/components/ui/primary-button';
import { colors } from '@/constants/theme';
import { calculateContainLayout } from '@/features/calibration/grid-geometry';
import {
  calculateReviewViewportHeight,
  centerReviewPoint,
  createReviewPatternViewport,
  findReviewCellAtPoint,
  REVIEW_MAX_ZOOM,
  zoomReviewAtPoint,
  type ReviewViewTransform,
} from '@/features/extraction/review-viewport';
import { generateCellsPath, getCellCenter } from '@/features/pattern/cell-geometry';
import type { GridCalibration, PatternExtractionCell } from '@/types/pattern';

interface ExtractionReviewViewportProps {
  imageUri: string;
  imageWidth: number;
  imageHeight: number;
  calibration: GridCalibration;
  rows: number;
  columns: number;
  cells: PatternExtractionCell[];
  selectedIndex: number | null;
  onSelect(index: number): void;
}

const FIT_TRANSFORM: ReviewViewTransform = { zoom: 1, panX: 0, panY: 0 };

export function ExtractionReviewViewport({
  imageUri,
  imageWidth,
  imageHeight,
  calibration,
  rows,
  columns,
  cells,
  selectedIndex,
  onSelect,
}: ExtractionReviewViewportProps) {
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const [viewportSize, setViewportSize] = useState({ width: Math.max(320, screenWidth - 64), height: Math.max(360, screenHeight * .65) });
  const [transform, setTransform] = useState<ReviewViewTransform>(FIT_TRANSFORM);
  const viewportRef = useRef<View | null>(null);
  const pointerRef = useRef<{ id: number; startX: number; startY: number; lastX: number; lastY: number; moved: boolean } | null>(null);
  const viewportHeight = calculateReviewViewportHeight(viewportSize.width, imageWidth, imageHeight, screenHeight);
  const contain = useMemo(
    () => calculateContainLayout(viewportSize.width, viewportSize.height, imageWidth, imageHeight),
    [imageHeight, imageWidth, viewportSize],
  );
  const patternViewport = useMemo(() => createReviewPatternViewport(transform, contain), [contain, transform]);

  const confidentPath = useMemo(() => generateCellsPath(
    cells.filter((cell) => cell.status === 'confident' && cell.review === 'none').map((cell) => cell.index),
    rows,
    columns,
    calibration,
  ), [calibration, cells, columns, rows]);
  const confirmedPath = useMemo(() => generateCellsPath(
    cells.filter((cell) => cell.review === 'slot').map((cell) => cell.index),
    rows,
    columns,
    calibration,
  ), [calibration, cells, columns, rows]);
  const uncertainPath = useMemo(() => generateCellsPath(
    cells.filter((cell) => cell.status === 'uncertain' && cell.review === 'none').map((cell) => cell.index),
    rows,
    columns,
    calibration,
  ), [calibration, cells, columns, rows]);
  const unassignedPath = useMemo(() => generateCellsPath(
    cells.filter((cell) => cell.review === 'unassigned' || (cell.status === 'unassigned' && cell.review === 'none')).map((cell) => cell.index),
    rows,
    columns,
    calibration,
  ), [calibration, cells, columns, rows]);

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const element = viewportRef.current as unknown as HTMLElement | null;
    if (!element?.addEventListener) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      const point = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      const factor = event.deltaY < 0 ? 1.14 : 1 / 1.14;
      setTransform((current) => zoomReviewAtPoint(current, current.zoom * factor, point, { x: contain.offsetX, y: contain.offsetY }));
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [contain.offsetX, contain.offsetY]);

  const selectAtClientPoint = (clientX: number, clientY: number, target: { getBoundingClientRect?: () => DOMRect }) => {
    const rect = target.getBoundingClientRect?.();
    if (!rect) return;
    const cell = findReviewCellAtPoint({ x: clientX - rect.left, y: clientY - rect.top }, patternViewport, calibration, rows, columns);
    if (cell) {
      const center = getCellCenter(cell.row, cell.column, rows, columns, calibration);
      setTransform(centerReviewPoint(
        center,
        viewportSize,
        { width: contain.displayedImageWidth, height: contain.displayedImageHeight },
        { x: contain.offsetX, y: contain.offsetY },
      ));
      onSelect(cell.index);
    }
  };

  const onPointerDown = (event: unknown) => {
    const native = (event as { nativeEvent: { pointerId?: number; clientX?: number; clientY?: number } }).nativeEvent;
    const target = (event as { currentTarget?: { setPointerCapture?: (id: number) => void } }).currentTarget;
    const id = native.pointerId ?? 1;
    target?.setPointerCapture?.(id);
    pointerRef.current = {
      id,
      startX: native.clientX ?? 0,
      startY: native.clientY ?? 0,
      lastX: native.clientX ?? 0,
      lastY: native.clientY ?? 0,
      moved: false,
    };
  };

  const onPointerMove = (event: unknown) => {
    const current = pointerRef.current;
    if (!current) return;
    const native = (event as { nativeEvent: { pointerId?: number; clientX?: number; clientY?: number } }).nativeEvent;
    if ((native.pointerId ?? 1) !== current.id) return;
    const x = native.clientX ?? current.lastX;
    const y = native.clientY ?? current.lastY;
    const moved = current.moved || Math.hypot(x - current.startX, y - current.startY) > 4;
    if (moved) setTransform((value) => ({ ...value, panX: value.panX + x - current.lastX, panY: value.panY + y - current.lastY }));
    pointerRef.current = { ...current, lastX: x, lastY: y, moved };
  };

  const onPointerUp = (event: unknown) => {
    const current = pointerRef.current;
    if (!current) return;
    const native = (event as { nativeEvent: { pointerId?: number; clientX?: number; clientY?: number } }).nativeEvent;
    const target = (event as { currentTarget?: { releasePointerCapture?: (id: number) => void; getBoundingClientRect?: () => DOMRect } }).currentTarget;
    target?.releasePointerCapture?.(current.id);
    pointerRef.current = null;
    if (!current.moved && target) selectAtClientPoint(native.clientX ?? current.lastX, native.clientY ?? current.lastY, target);
  };

  const fit = () => setTransform(FIT_TRANSFORM);
  const zoomAtCenter = (nextZoom: number) => setTransform((current) => zoomReviewAtPoint(
    current,
    nextZoom,
    { x: viewportSize.width / 2, y: viewportSize.height / 2 },
    { x: contain.offsetX, y: contain.offsetY },
  ));
  const actualSizeZoom = Math.max(1, Math.min(REVIEW_MAX_ZOOM, imageWidth / Math.max(1, contain.displayedImageWidth)));
  const svgTransform = `translate(${contain.offsetX + transform.panX} ${contain.offsetY + transform.panY}) scale(${contain.displayedImageWidth * transform.zoom} ${contain.displayedImageHeight * transform.zoom})`;

  return (
    <View style={styles.wrapper}>
      <View style={styles.toolbar}>
        <PrimaryButton label="适应屏幕" variant="secondary" onPress={fit} />
        <PrimaryButton label="100%" variant="secondary" onPress={() => zoomAtCenter(actualSizeZoom)} />
        <PrimaryButton label="−" variant="secondary" onPress={() => zoomAtCenter(transform.zoom / 1.25)} />
        <Text style={styles.zoom}>{Math.round(transform.zoom * 100)}%</Text>
        <PrimaryButton label="+" variant="secondary" onPress={() => zoomAtCenter(transform.zoom * 1.25)} />
        <PrimaryButton label="重置视图" variant="secondary" onPress={fit} />
      </View>
      <Text style={styles.hint}>滚轮缩放；拖动平移；单击格子后自动居中放大。Native 双指缩放接口保留在该独立查看器边界内。</Text>
      <View
        ref={viewportRef}
        style={[styles.viewport, { height: viewportHeight }]}
        onLayout={(event) => setViewportSize({ width: event.nativeEvent.layout.width, height: event.nativeEvent.layout.height })}
      >
        <View style={styles.imageLayer} pointerEvents="none">
          <Image
            source={{ uri: imageUri }}
            resizeMode="stretch"
            style={[
              styles.image,
              {
                left: contain.offsetX + transform.panX,
                top: contain.offsetY + transform.panY,
                width: contain.displayedImageWidth,
                height: contain.displayedImageHeight,
                transform: [{ scale: transform.zoom }],
                transformOrigin: '0 0' as never,
              },
            ]}
          />
        </View>
        <Svg width={viewportSize.width} height={viewportSize.height} style={styles.overlayLayer} pointerEvents="none">
          <G transform={svgTransform}>
            <Path d={confidentPath} fill="rgba(46,166,91,.38)" />
            <Path d={confirmedPath} fill="rgba(25,180,78,.68)" />
            <Path d={uncertainPath} fill="rgba(244,165,44,.56)" />
            <Path d={unassignedPath} fill="rgba(212,71,71,.48)" />
            {selectedIndex !== null ? <Path d={generateCellsPath([selectedIndex], rows, columns, calibration)} fill="none" stroke="#0A2A66" strokeWidth={.008 / transform.zoom} /> : null}
            <Polygon points={[calibration.topLeft, calibration.topRight, calibration.bottomRight, calibration.bottomLeft].map((point) => `${point.x},${point.y}`).join(' ')} fill="none" stroke="#FFFFFF" strokeWidth={.004 / transform.zoom} />
          </G>
        </Svg>
        <View
          style={styles.interactionLayer}
          {...({
            onPointerDown,
            onPointerMove,
            onPointerUp,
            onPointerCancel: () => { pointerRef.current = null; },
          } as object)}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { gap: 8 },
  toolbar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  zoom: { minWidth: 56, color: colors.text, fontWeight: '800', textAlign: 'center' },
  hint: { color: colors.mutedText, lineHeight: 20 },
  viewport: { position: 'relative', overflow: 'hidden', backgroundColor: '#E8EDF5', touchAction: 'none' as never, borderRadius: 12, borderWidth: 1, borderColor: colors.border },
  imageLayer: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, zIndex: 1 },
  image: { position: 'absolute' },
  overlayLayer: { position: 'absolute', left: 0, top: 0, zIndex: 2, pointerEvents: 'none' as never },
  interactionLayer: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, zIndex: 3, cursor: 'grab' as never, touchAction: 'none' as never },
});
