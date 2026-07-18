import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Image, Platform, Pressable, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import Svg, { G, Path, Polygon } from 'react-native-svg';
import { AppScreen } from '@/components/ui/app-screen';
import { PrimaryButton } from '@/components/ui/primary-button';
import { colors, spacing } from '@/constants/theme';
import { calculateContainLayout, generateGridLines } from '@/features/calibration/grid-geometry';
import { clientPointToViewportPoint } from '@/features/pattern/annotation-interaction';
import { generateCellPath, getCellCenter, gridCoordinateToCell, mapViewportPointToGrid, type PatternViewport } from '@/features/pattern/cell-geometry';
import { toProjectErrorMessage, useProjects } from '@/features/projects/project-provider';
import { defaultWorkbenchPreferences, loadWorkbenchPreferences, saveWorkbenchPreferences, type WorkbenchPreferences } from '@/features/workbench/workbench-preferences';
import { buildWorkbenchHighlight, coordinatesForSlot, getWorkbenchReadiness, type WorkbenchCoordinate } from '@/features/workbench/workbench-service';
import type { PatternMapV1, PatternProject } from '@/types/pattern';

const MIN_ZOOM = 1;
const MAX_ZOOM = 5;

export default function WorkbenchScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { projects } = useProjects();
  const project = projects.find((item) => item.id === id);
  if (!project) return <AppScreen><Text style={styles.error}>找不到这个项目，可能已经被删除。</Text></AppScreen>;
  return <WorkbenchEditor key={project.id} project={project} />;
}

function WorkbenchEditor({ project }: { project: PatternProject }) {
  const router = useRouter();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const { loadPatternMap, resolveProjectImageUri, releaseProjectImageUri } = useProjects();
  const [map, setMap] = useState<PatternMapV1 | null>(null);
  const [imageUri, setImageUri] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });
  const [zoom, setZoom] = useState(MIN_ZOOM);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [selectedSlot, setSelectedSlot] = useState<number | null>(null);
  const [selectedCell, setSelectedCell] = useState<WorkbenchCoordinate | null>(null);
  const [search, setSearch] = useState('');
  const [preferences, setPreferences] = useState<WorkbenchPreferences>(defaultWorkbenchPreferences);
  const [fullscreen, setFullscreen] = useState(false);
  const [debugOpen, setDebugOpen] = useState(false);
  const [lastMappingMessage, setLastMappingMessage] = useState('尚未点击图纸');
  const viewportRef = useRef<View | null>(null);
  const panStart = useRef<{ x: number; y: number } | null>(null);
  const activePointer = useRef<number | null>(null);

  const isWide = screenWidth >= 900;
  const desiredViewportHeight = fullscreen ? Math.max(360, screenHeight - 12) : isWide ? Math.max(600, Math.round(screenHeight * 0.74)) : Math.max(430, Math.round(screenHeight * 0.58));
  const calibration = project.gridCalibration;

  useEffect(() => {
    let active = true;
    let resolvedUri: string | null = null;
    const loadWorkbench = async () => {
      const preferencesForProject = loadWorkbenchPreferences(project.id);
      const [stored, uri] = await Promise.all([loadPatternMap(project), project.image ? resolveProjectImageUri(project.image.storageKey) : Promise.resolve(null)]);
        resolvedUri = uri;
        if (!active) return;
        setPreferences(preferencesForProject); setMap(stored); setImageUri(uri); setError(null); setSelectedCell(null);
    };
    void loadWorkbench().catch((cause) => { if (active) setError(toProjectErrorMessage(cause)); });
    return () => { active = false; if (resolvedUri) releaseProjectImageUri(resolvedUri); };
  }, [loadPatternMap, project, releaseProjectImageUri, resolveProjectImageUri]);

  useEffect(() => { saveWorkbenchPreferences(project.id, preferences); }, [preferences, project.id]);
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') setFullscreen(false); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const readiness = getWorkbenchReadiness(project, map);
  const usableMap = readiness.ready ? map : null;
  const contain = useMemo(() => project.image && viewportSize.width > 0 && viewportSize.height > 0
    ? calculateContainLayout(viewportSize.width, viewportSize.height, project.image.width, project.image.height)
    : null, [project.image, viewportSize]);
  const viewport = useMemo<PatternViewport | null>(() => contain ? {
    originX: 0, originY: 0, zoom, panX: pan.x, panY: pan.y,
    containOffsetX: contain.offsetX, containOffsetY: contain.offsetY,
    displayedImageWidth: contain.displayedImageWidth, displayedImageHeight: contain.displayedImageHeight,
  } : null, [contain, pan, zoom]);
  const transform = contain ? `translate(${contain.offsetX + pan.x} ${contain.offsetY + pan.y}) scale(${contain.displayedImageWidth * zoom} ${contain.displayedImageHeight * zoom})` : '';
  const gridPath = useMemo(() => calibration ? generateGridLines(calibration).map((line) => `M ${line.start.x} ${line.start.y} L ${line.end.x} ${line.end.y}`).join(' ') : '', [calibration]);
  const selectableSlots = useMemo(() => usableMap?.palette.some((entry) => entry.slot === preferences.lastSelectedSlot) ? preferences.lastSelectedSlot : usableMap?.palette[0]?.slot ?? null, [preferences.lastSelectedSlot, usableMap]);
  const actualSelectedSlot = selectedSlot && usableMap?.palette.some((entry) => entry.slot === selectedSlot) ? selectedSlot : selectableSlots;
  const highlight = useMemo(() => usableMap && calibration ? buildWorkbenchHighlight(usableMap, calibration, actualSelectedSlot) : null, [actualSelectedSlot, calibration, usableMap]);
  const coordinates = useMemo(() => usableMap ? coordinatesForSlot(usableMap, actualSelectedSlot, preferences.coordinateSort) : [], [actualSelectedSlot, preferences.coordinateSort, usableMap]);
  const selectedEntry = usableMap?.palette.find((entry) => entry.slot === actualSelectedSlot) ?? null;
  const filteredPalette = useMemo(() => (usableMap?.palette ?? []).filter((entry) => entry.code.toLowerCase().includes(search.trim().toLowerCase())), [search, usableMap]);
  const selectedCellPath = selectedCell && calibration ? generateCellPath(selectedCell.row, selectedCell.column, calibration.rows, calibration.columns, calibration) : '';

  const updatePreferences = (changes: Partial<WorkbenchPreferences>) => setPreferences((current) => ({ ...current, ...changes }));
  const chooseSlot = (slot: number) => { setSelectedSlot(slot); updatePreferences({ lastSelectedSlot: slot }); setSelectedCell(null); };
  const resetViewport = () => { setZoom(MIN_ZOOM); setPan({ x: 0, y: 0 }); };
  const fitWidth = () => {
    if (!contain) return;
    setZoom(Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, viewportSize.width / contain.displayedImageWidth)));
    setPan({ x: 0, y: 0 });
  };
  const focusCoordinate = (cell: WorkbenchCoordinate) => {
    if (!calibration || !contain) return;
    const point = getCellCenter(cell.row, cell.column, calibration.rows, calibration.columns, calibration);
    const nextZoom = Math.max(zoom, 1.5);
    setZoom(nextZoom);
    setPan({ x: viewportSize.width / 2 - contain.offsetX - point.x * contain.displayedImageWidth * nextZoom, y: viewportSize.height / 2 - contain.offsetY - point.y * contain.displayedImageHeight * nextZoom });
    setSelectedCell(cell);
  };

  const onPointerDown = useCallback((event: unknown) => {
    if (!viewportRef.current || !viewport || !calibration || !usableMap || Platform.OS !== 'web') return;
    const native = (event as { nativeEvent: { clientX?: number; clientY?: number; pointerId?: number } }).nativeEvent;
    const target = (event as { currentTarget?: { getBoundingClientRect?: () => { left: number; top: number; width: number; height: number }; setPointerCapture?: (pointerId: number) => void } }).currentTarget;
    const pointerId = native.pointerId ?? 1;
    const bounds = target?.getBoundingClientRect?.();
    const local = bounds ? clientPointToViewportPoint({ x: native.clientX ?? 0, y: native.clientY ?? 0 }, bounds) : { point: null, reason: 'invalid_interaction_bounds' as const };
    if (!local.point) { setLastMappingMessage('点击位置不在画布交互区域内。'); return; }
    target?.setPointerCapture?.(pointerId);
    activePointer.current = pointerId;
    panStart.current = local.point;
    const mapping = mapViewportPointToGrid(local.point, viewport, calibration);
    const gridCell = mapping.coordinate ? gridCoordinateToCell(mapping.coordinate, usableMap.rows, usableMap.columns) : null;
    if (!gridCell) { setLastMappingMessage(mapping.reason === 'outside_image_bounds' ? '点击位于图片灰色留白区。' : mapping.reason === 'outside_calibration_quadrilateral' ? '点击位于校准四边形外。' : '无法将点击映射到图纸格子。'); return; }
    const index = gridCell.row * usableMap.columns + gridCell.column;
    const entry = usableMap.palette.find((item) => item.slot === usableMap.cellPaletteSlots[index]);
    setSelectedCell({ ...gridCell, index });
    setLastMappingMessage(`第 ${gridCell.row + 1} 行，第 ${gridCell.column + 1} 列；色号：${entry?.code ?? '未标注'}。`);
  }, [calibration, usableMap, viewport]);

  const onPointerMove = useCallback((event: unknown) => {
    if (Platform.OS !== 'web' || activePointer.current === null || !panStart.current || zoom <= MIN_ZOOM) return;
    const native = (event as { nativeEvent: { clientX?: number; clientY?: number; pointerId?: number } }).nativeEvent;
    if ((native.pointerId ?? 1) !== activePointer.current) return;
    const target = (event as { currentTarget?: { getBoundingClientRect?: () => { left: number; top: number; width: number; height: number } } }).currentTarget;
    const bounds = target?.getBoundingClientRect?.();
    const local = bounds ? clientPointToViewportPoint({ x: native.clientX ?? 0, y: native.clientY ?? 0 }, bounds) : { point: null };
    if (!local.point) return;
    const previous = panStart.current;
    panStart.current = local.point;
    setPan((current) => ({ x: current.x + local.point!.x - previous.x, y: current.y + local.point!.y - previous.y }));
  }, [zoom]);

  const finishPointer = () => { activePointer.current = null; panStart.current = null; };
  const openRequiredPage = () => {
    if (readiness.action === 'import') router.push(`/project/${project.id}` as never);
    else if (readiness.action === 'calibrate') router.push(`/project/${project.id}/calibrate` as never);
    else router.push(`/project/${project.id}/annotate` as never);
  };

  if (error) return <AppScreen><Text style={styles.error}>无法读取本地图纸数据：{error}</Text><PrimaryButton label="返回项目详情" variant="secondary" onPress={() => router.back()} /></AppScreen>;
  if (!readiness.ready || !imageUri || !calibration || !usableMap) return <AppScreen><Text style={styles.title}>拼豆工作台</Text><Text style={styles.hint}>{readiness.message ?? '正在加载本地图纸与标注数据…'}</Text>{readiness.action ? <PrimaryButton label={readiness.action === 'import' ? '导入图纸' : readiness.action === 'calibrate' ? '校准图纸' : '标注色号'} onPress={openRequiredPage} /> : null}<PrimaryButton label="返回项目详情" variant="secondary" onPress={() => router.back()} /></AppScreen>;

  const canvas = <View style={[styles.canvasShell, { height: desiredViewportHeight }]}>
    <View ref={viewportRef} style={styles.viewport} onLayout={(event) => setViewportSize({ width: event.nativeEvent.layout.width, height: event.nativeEvent.layout.height })} {...({ onWheel: (event: { nativeEvent: { deltaY: number } }) => { if (Platform.OS === 'web') setZoom((value) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, value + (event.nativeEvent.deltaY < 0 ? .18 : -.18)))); } } as object)}>
      {contain ? <>
        <View style={styles.displayLayer} pointerEvents="none">
          <Image source={{ uri: imageUri }} resizeMode="contain" style={[styles.image, { left: contain.offsetX + pan.x, top: contain.offsetY + pan.y, width: contain.displayedImageWidth * zoom, height: contain.displayedImageHeight * zoom }]} />
          <Svg width={viewportSize.width} height={viewportSize.height} style={styles.svg} pointerEvents="none">
            <G transform={transform}>
              <Polygon points={[calibration.topLeft, calibration.topRight, calibration.bottomRight, calibration.bottomLeft].map((point) => `${point.x},${point.y}`).join(' ')} fill="#142A5A" opacity={preferences.dimOpacity} />
              {preferences.showGrid ? <Path d={gridPath} stroke="rgba(255,255,255,.48)" strokeWidth={0.0013} fill="none" /> : null}
              <Path d={highlight?.path ?? ''} fill={selectedEntry?.displayColor ?? '#6875D8'} opacity={preferences.highlightOpacity} stroke="#FFFFFF" strokeWidth={0.0018} />
              {selectedCellPath ? <Path d={selectedCellPath} fill="none" stroke="#F14343" strokeWidth={0.006} /> : null}
              <Polygon points={[calibration.topLeft, calibration.topRight, calibration.bottomRight, calibration.bottomLeft].map((point) => `${point.x},${point.y}`).join(' ')} fill="none" stroke="#FFFFFF" strokeWidth={0.004} />
            </G>
          </Svg>
        </View>
        <View style={styles.interactionLayer} {...(Platform.OS === 'web' ? { onPointerDown, onPointerMove, onPointerUp: finishPointer, onPointerCancel: finishPointer, onLostPointerCapture: finishPointer } : {})} />
      </> : <Text style={styles.hint}>正在测量画布…</Text>}
      <View style={styles.canvasHud} pointerEvents="box-none"><Text style={styles.hudText}>{selectedEntry ? `${selectedEntry.code} · ${highlight?.indices.length ?? 0} 格` : '未选择色号'}</Text><Text style={styles.hudText}>缩放 {Math.round(zoom * 100)}%</Text></View>
    </View>
    <View style={styles.canvasToolbar}>
      <PrimaryButton label="适应屏幕" variant="secondary" onPress={resetViewport} />
      <PrimaryButton label="适应宽度" variant="secondary" onPress={fitWidth} />
      <PrimaryButton label="100%" variant="secondary" onPress={() => { setZoom(1); setPan({ x: 0, y: 0 }); }} />
      <PrimaryButton label="−" variant="secondary" onPress={() => setZoom((value) => Math.max(MIN_ZOOM, value - .25))} />
      <PrimaryButton label="+" variant="secondary" onPress={() => setZoom((value) => Math.min(MAX_ZOOM, value + .25))} />
      <PrimaryButton label={fullscreen ? '退出全屏' : '全屏画布'} variant="secondary" onPress={() => setFullscreen((value) => !value)} />
    </View>
  </View>;

  const panel = <View style={[styles.panel, preferences.sidebarCollapsed && styles.panelCollapsed]}>
    <View style={styles.panelHeader}><View><Text style={styles.panelTitle}>按色号高亮</Text><Text style={styles.hint}>{usableMap.rows} × {usableMap.columns} · 已标注 {usableMap.cellPaletteSlots.filter((slot) => slot > 0).length} 格</Text></View><PrimaryButton label={preferences.sidebarCollapsed ? '展开' : '收起'} variant="secondary" onPress={() => updatePreferences({ sidebarCollapsed: !preferences.sidebarCollapsed })} /></View>
    {!preferences.sidebarCollapsed ? <>
      <TextInput value={search} onChangeText={setSearch} placeholder="搜索色号，例如 H18" style={styles.input} />
      <FlatList data={filteredPalette} keyExtractor={(entry) => String(entry.slot)} style={styles.paletteList} nestedScrollEnabled renderItem={({ item }) => { const actual = usableMap.cellPaletteSlots.filter((slot) => slot === item.slot).length; const difference = item.expectedCount === null ? null : actual - item.expectedCount; return <Pressable onPress={() => chooseSlot(item.slot)} style={[styles.paletteItem, actualSelectedSlot === item.slot && styles.paletteItemSelected]}><View style={[styles.swatch, { backgroundColor: item.displayColor }]} /><View style={styles.paletteText}><Text style={styles.code}>{item.code}</Text><Text style={styles.hint}>实际 {actual}{item.expectedCount === null ? ' · 预计未填写' : ` · 预计 ${item.expectedCount} · 差异 ${difference! >= 0 ? '+' : ''}${difference}`}</Text></View></Pressable>; }} />
      <View style={styles.infoCard}><Text style={styles.panelTitle}>当前格子</Text><Text style={styles.hint}>{selectedCell ? `第 ${selectedCell.row + 1} 行，第 ${selectedCell.column + 1} 列，index ${selectedCell.index}` : '点击图纸查看准确行列坐标。'}</Text><Text style={styles.hint}>{lastMappingMessage}</Text></View>
      <View style={styles.controls}><Text style={styles.panelTitle}>显示</Text><PrimaryButton label={preferences.showGrid ? '隐藏网格' : '显示网格'} variant="secondary" onPress={() => updatePreferences({ showGrid: !preferences.showGrid })} /><View style={styles.sliderRow}><Text style={styles.hint}>背景变暗 {Math.round(preferences.dimOpacity * 100)}%</Text><PrimaryButton label="减" variant="secondary" onPress={() => updatePreferences({ dimOpacity: Math.max(0, preferences.dimOpacity - .1) })} /><PrimaryButton label="加" variant="secondary" onPress={() => updatePreferences({ dimOpacity: Math.min(1, preferences.dimOpacity + .1) })} /></View><View style={styles.sliderRow}><Text style={styles.hint}>高亮透明 {Math.round(preferences.highlightOpacity * 100)}%</Text><PrimaryButton label="减" variant="secondary" onPress={() => updatePreferences({ highlightOpacity: Math.max(0, preferences.highlightOpacity - .1) })} /><PrimaryButton label="加" variant="secondary" onPress={() => updatePreferences({ highlightOpacity: Math.min(1, preferences.highlightOpacity + .1) })} /></View></View>
      <View style={styles.infoCard}><View style={styles.panelHeader}><Text style={styles.panelTitle}>当前色号坐标</Text><PrimaryButton label={preferences.coordinateSort === 'row' ? '按行排序' : '按列排序'} variant="secondary" onPress={() => updatePreferences({ coordinateSort: preferences.coordinateSort === 'row' ? 'column' : 'row' })} /></View><FlatList data={coordinates} keyExtractor={(item) => String(item.index)} style={styles.coordinateList} renderItem={({ item }) => <Pressable onPress={() => focusCoordinate(item)} style={styles.coordinateItem}><Text style={styles.hint}>第 {item.row + 1} 行，第 {item.column + 1} 列</Text></Pressable>} /></View>
      <PrimaryButton label="前往标注页修改色号或格子" variant="secondary" onPress={() => router.push(`/project/${project.id}/annotate` as never)} />
      {__DEV__ ? <View style={styles.debug}><Pressable onPress={() => setDebugOpen((value) => !value)}><Text style={styles.panelTitle}>性能调试 {debugOpen ? '收起' : '展开'}</Text></Pressable>{debugOpen ? <Text style={styles.hint}>Path 格子数 {highlight?.indices.length ?? 0} · 生成 {highlight?.elapsedMs.toFixed(2) ?? 0}ms · 字符长度 {highlight?.pathLength ?? 0} · 缓存命中：zoom/pan 改变时 useMemo 不重建</Text> : null}</View> : null}
    </> : null}
  </View>;

  return <AppScreen scroll={!fullscreen} contentStyle={fullscreen ? styles.fullscreenPage : styles.page}><View style={[styles.header, fullscreen && styles.fullscreenHeader]}><View><Text style={styles.title}>拼豆工作台</Text><Text style={styles.hint}>只读查看：不会修改色号、格子标注或项目更新时间。</Text></View><PrimaryButton label="返回项目详情" variant="secondary" onPress={() => router.back()} /></View><View style={[styles.workspace, isWide && styles.workspaceWide, fullscreen && styles.workspaceFullscreen]}>{canvas}{panel}</View></AppScreen>;
}

const styles = StyleSheet.create({
  page: { gap: spacing.sm }, fullscreenPage: { paddingHorizontal: 0, paddingTop: 0, paddingBottom: 0 }, title: { color: colors.text, fontSize: 26, fontWeight: '800' }, hint: { color: colors.mutedText, lineHeight: 20 }, error: { color: '#B73636', lineHeight: 20 }, header: { gap: spacing.sm }, fullscreenHeader: { position: 'absolute', top: 8, left: 12, right: 12, zIndex: 40, flexDirection: 'row', justifyContent: 'space-between', backgroundColor: 'rgba(255,255,255,.94)', borderRadius: 12, padding: 8 }, workspace: { gap: spacing.md }, workspaceWide: { flexDirection: 'row', alignItems: 'flex-start' }, workspaceFullscreen: { minHeight: '100%' }, canvasShell: { flex: 1, minWidth: 0, gap: spacing.sm }, viewport: { flex: 1, position: 'relative', overflow: 'hidden', backgroundColor: '#E8EDF5', touchAction: 'none' as never }, displayLayer: { position: 'absolute', inset: 0, pointerEvents: 'none' as never }, image: { position: 'absolute' }, svg: { position: 'absolute', top: 0, left: 0 }, interactionLayer: { position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', cursor: 'grab' as never, touchAction: 'none' as never, zIndex: 10, elevation: 10 }, canvasHud: { position: 'absolute', top: 10, left: 10, gap: 4, pointerEvents: 'none' as never }, hudText: { backgroundColor: 'rgba(25,38,70,.76)', color: '#FFFFFF', borderRadius: 8, overflow: 'hidden', paddingHorizontal: 8, paddingVertical: 4, fontSize: 12 }, canvasToolbar: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 }, panel: { width: '100%', maxWidth: 420, backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: 16, padding: spacing.sm, gap: spacing.sm }, panelCollapsed: { alignSelf: 'flex-start' }, panelHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm }, panelTitle: { color: colors.text, fontWeight: '800', fontSize: 16 }, input: { minHeight: 46, borderRadius: 12, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 12, color: colors.text }, paletteList: { maxHeight: 280 }, paletteItem: { minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: 10, borderTopWidth: 1, borderTopColor: colors.border, paddingVertical: 7, paddingHorizontal: 4, borderRadius: 10 }, paletteItemSelected: { backgroundColor: colors.primarySoft, borderColor: colors.primary, borderWidth: 1 }, swatch: { width: 30, height: 30, borderRadius: 10, borderWidth: 2, borderColor: '#25314A' }, paletteText: { flex: 1 }, code: { color: colors.text, fontWeight: '800' }, infoCard: { backgroundColor: '#F5F7FB', padding: spacing.sm, borderRadius: 12, gap: 6 }, controls: { gap: 6 }, sliderRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }, coordinateList: { maxHeight: 220 }, coordinateItem: { paddingVertical: 9, borderTopWidth: 1, borderTopColor: colors.border }, debug: { backgroundColor: '#F7F3E8', borderWidth: 1, borderColor: '#D9CFA8', borderRadius: 12, padding: spacing.sm, gap: 4 },
});
