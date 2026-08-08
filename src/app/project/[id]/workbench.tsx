import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, FlatList, Image, Platform, Pressable, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import Svg, { G, Path, Polygon } from 'react-native-svg';
import { AppScreen } from '@/components/ui/app-screen';
import { PrimaryButton } from '@/components/ui/primary-button';
import { colors, spacing } from '@/constants/theme';
import { calculateContainLayout, generateGridLines } from '@/features/calibration/grid-geometry';
import { clientPointToViewportPoint } from '@/features/pattern/annotation-interaction';
import { generateCellPath, generateCellsPath, getCellCenter, gridCoordinateToCell, indexToCell, mapViewportPointToGrid, type PatternViewport } from '@/features/pattern/cell-geometry';
import { toProjectErrorMessage, useProjects } from '@/features/projects/project-provider';
import { defaultWorkbenchPreferences, loadWorkbenchPreferences, saveWorkbenchPreferences, type WorkbenchPreferences } from '@/features/workbench/workbench-preferences';
import { findIndicesForSlot, getWorkbenchReadiness, type WorkbenchCoordinate } from '@/features/workbench/workbench-service';
import { calculateBoardGrid, getBoardBounds, getBoardForGlobalCell, getBoardProgress, getCellsInBoard, globalCellToBoardCell } from '@/features/workbench/board-layout';
import { completedSet, progressCounts, reconcileWorkProgress, resetCompleted, toggleCompleted } from '@/features/workbench/completion-map';
import { findNextWithBoardPriority } from '@/features/workbench/navigation-order';
import type { PatternMapV1, PatternProject, WorkProgressV1 } from '@/types/pattern';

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
  const { loadPatternMap, resolveProjectImageUri, releaseProjectImageUri, loadWorkProgress, createEmptyWorkProgress: persistEmptyProgress, saveWorkProgress } = useProjects();
  const [map, setMap] = useState<PatternMapV1 | null>(null);
  const [progress, setProgress] = useState<WorkProgressV1 | null>(null);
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
  const [lastMappingMessage, setLastMappingMessage] = useState('尚未点击图纸');
  const [autoAdvance, setAutoAdvance] = useState(true);
  const [allowNextBoard, setAllowNextBoard] = useState(false);
  const [showOnlyRemaining, setShowOnlyRemaining] = useState(false);
  const [progressSaveState, setProgressSaveState] = useState<'saved' | 'saving' | 'failed'>('saved');
  const progressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const progressSaveQueue = useRef<Promise<void>>(Promise.resolve());
  const progressRevision = useRef(0);
  const latestProgress = useRef<WorkProgressV1 | null>(null);
  const navigationHistory = useRef<number[]>([]);
  const viewportRef = useRef<View | null>(null);
  const panStart = useRef<{ x: number; y: number } | null>(null);
  const activePointer = useRef<number | null>(null);
  const loadedMapRevision = useRef<string | null>(null);

  const isWide = screenWidth >= 900;
  const desiredViewportHeight = fullscreen ? Math.max(360, screenHeight - 12) : isWide ? Math.max(600, Math.round(screenHeight * 0.74)) : Math.max(430, Math.round(screenHeight * 0.58));
  const calibration = project.gridCalibration;

  /**
   * 同一项目的进度写入串行执行。即使旧写入较慢，也不会在新 revision 之后覆盖磁盘上的新进度。
   */
  const persistProgress = useCallback((candidate: WorkProgressV1, revision: number) => {
    progressSaveQueue.current = progressSaveQueue.current.catch(() => undefined).then(async () => {
      try {
        await saveWorkProgress(project.id, candidate);
        if (revision === progressRevision.current) setProgressSaveState('saved');
      } catch {
        // 内存中的 candidate 已经显示给用户；失败只更新状态，绝不回滚完成标记。
        if (revision === progressRevision.current) setProgressSaveState('failed');
      }
    });
    return progressSaveQueue.current;
  }, [project.id, saveWorkProgress]);

  const flushLatestProgress = useCallback(() => {
    const candidate = latestProgress.current;
    if (candidate) void persistProgress(candidate, progressRevision.current);
  }, [persistProgress]);

  useEffect(() => {
    let active = true;
    let resolvedUri: string | null = null;
    const loadWorkbench = async () => {
      const preferencesForProject = loadWorkbenchPreferences(project.id);
      const [stored, uri, storedProgress] = await Promise.all([loadPatternMap(project), project.image ? resolveProjectImageUri(project.image.storageKey) : Promise.resolve(null), loadWorkProgress(project.id)]);
        resolvedUri = uri;
        if (!active) return;
        let nextProgress: WorkProgressV1 | null = null;
        if (stored) {
          nextProgress = storedProgress ?? await persistEmptyProgress(project.id, stored);
          const reconciled = reconcileWorkProgress(nextProgress, stored);
          nextProgress = reconciled.progress;
          if (reconciled.cleared || reconciled.reset) await saveWorkProgress(project.id, nextProgress);
        }
        loadedMapRevision.current = stored?.updatedAt ?? null;
        setPreferences(preferencesForProject); setMap(stored); setProgress(nextProgress); setImageUri(uri); setError(null); setSelectedCell(null);
    };
    void loadWorkbench().catch((cause) => { if (active) setError(toProjectErrorMessage(cause)); });
    return () => {
      active = false;
      if (progressTimer.current) clearTimeout(progressTimer.current);
      // 离开页面前把尚在防抖窗口内的进度加入串行写队列。
      flushLatestProgress();
      if (resolvedUri) releaseProjectImageUri(resolvedUri);
    };
  }, [flushLatestProgress, loadPatternMap, loadWorkProgress, persistEmptyProgress, project, releaseProjectImageUri, resolveProjectImageUri, saveWorkProgress]);

  /**
   * 从自动提取页返回时路由页面可能没有卸载。每次重新获得焦点均比较 revision，
   * 只有确实变更才替换内存 map，避免用旧的色号索引和 SVG Path 缓存继续渲染。
   */
  useFocusEffect(useCallback(() => {
    let active = true;
    const refreshIfChanged = async () => {
      if (loadedMapRevision.current === null) return;
      const latest = await loadPatternMap(project);
      if (!active || !latest || latest.updatedAt === loadedMapRevision.current) return;
      const storedProgress = await loadWorkProgress(project.id);
      let nextProgress = storedProgress ?? await persistEmptyProgress(project.id, latest);
      const reconciled = reconcileWorkProgress(nextProgress, latest);
      nextProgress = reconciled.progress;
      if (reconciled.cleared || reconciled.reset) await saveWorkProgress(project.id, nextProgress);
      if (!active) return;
      loadedMapRevision.current = latest.updatedAt;
      setMap(latest);
      setProgress(nextProgress);
      setSelectedCell(null);
      setError(null);
      setLastMappingMessage(`已加载最新自动提取结果（revision ${latest.updatedAt}）。`);
    };
    void refreshIfChanged().catch((cause) => { if (active) setError(toProjectErrorMessage(cause)); });
    return () => { active = false; };
  }, [loadPatternMap, loadWorkProgress, persistEmptyProgress, project, saveWorkProgress]));

  useEffect(() => { saveWorkbenchPreferences(project.id, preferences); }, [preferences, project.id]);
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') setFullscreen(false); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const readiness = getWorkbenchReadiness(project, map);
  const usableMap = readiness.ready ? map : null;
  const mapRevision = usableMap?.updatedAt ?? 'none';
  const calibrationRevision = calibration?.updatedAt ?? 'none';
  const overlayCacheRevision = `${project.id}:${mapRevision}:${calibrationRevision}`;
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
  const selectableSlots = useMemo(() => {
    if (usableMap?.palette.some((entry) => entry.slot === progress?.currentPaletteSlot)) return progress?.currentPaletteSlot ?? null;
    if (usableMap?.palette.some((entry) => entry.slot === preferences.lastSelectedSlot)) return preferences.lastSelectedSlot;
    return usableMap?.palette[0]?.slot ?? null;
  }, [preferences.lastSelectedSlot, progress?.currentPaletteSlot, usableMap]);
  const actualSelectedSlot = selectedSlot && usableMap?.palette.some((entry) => entry.slot === selectedSlot) ? selectedSlot : selectableSlots;
  const highlightCacheKey = `${overlayCacheRevision}:${actualSelectedSlot ?? 'none'}`;
  const boardGrid = useMemo(() => usableMap ? calculateBoardGrid(usableMap.rows, usableMap.columns, project.boardRows, project.boardColumns) : null, [project.boardColumns, project.boardRows, usableMap]);
  const currentBoard = useMemo(() => usableMap && progress ? getBoardBounds(Math.min(progress.currentBoardRow, (boardGrid?.boardRowCount ?? 1) - 1), Math.min(progress.currentBoardColumn, (boardGrid?.boardColumnCount ?? 1) - 1), usableMap.rows, usableMap.columns, project.boardRows, project.boardColumns) : null, [boardGrid, progress, project.boardColumns, project.boardRows, usableMap]);
  const boardIndices = useMemo(() => currentBoard && usableMap ? getCellsInBoard(currentBoard.boardRow, currentBoard.boardColumn, usableMap.rows, usableMap.columns, project.boardRows, project.boardColumns) : [], [currentBoard, project.boardColumns, project.boardRows, usableMap]);
  const completed = useMemo(() => progress ? completedSet(progress) : new Set<number>(), [progress]);
  const boardIndexSet = useMemo(() => new Set(boardIndices), [boardIndices]);
  const highlight = useMemo(() => usableMap && calibration ? (() => {
    // 显式引用 revision 作为 SVG 高亮缓存键的一部分，slot 改变后不会复用旧 path。
    void highlightCacheKey;
    // 只为当前实体板生成路径，避免切换板块时构建整张图纸的 SVG 覆盖层。
    const all = findIndicesForSlot(usableMap, actualSelectedSlot).filter((index) => boardIndexSet.has(index));
    const visible = showOnlyRemaining ? all.filter((index) => !completed.has(index)) : all;
    return { indices: visible, path: generateCellsPath(visible, usableMap.rows, usableMap.columns, calibration) };
  })() : null, [actualSelectedSlot, boardIndexSet, calibration, completed, highlightCacheKey, showOnlyRemaining, usableMap]);
  const completedPath = useMemo(() => { void overlayCacheRevision; return usableMap && calibration ? generateCellsPath([...completed].filter((index) => boardIndexSet.has(index)), usableMap.rows, usableMap.columns, calibration) : ''; }, [boardIndexSet, calibration, completed, overlayCacheRevision, usableMap]);
  const coordinates = useMemo(() => {
    if (!usableMap) return [];
    const result = findIndicesForSlot(usableMap, actualSelectedSlot)
      .filter((index) => boardIndexSet.has(index) && (!showOnlyRemaining || !completed.has(index)))
      .map((index) => ({ index, ...indexToCell(index, usableMap.columns) }));
    return result.sort((left, right) => preferences.coordinateSort === 'row'
      ? left.row - right.row || left.column - right.column
      : left.column - right.column || left.row - right.row);
  }, [actualSelectedSlot, boardIndexSet, completed, preferences.coordinateSort, showOnlyRemaining, usableMap]);
  const selectedEntry = usableMap?.palette.find((entry) => entry.slot === actualSelectedSlot) ?? null;
  const filteredPalette = useMemo(() => (usableMap?.palette ?? []).filter((entry) => entry.code.toLowerCase().includes(search.trim().toLowerCase())), [search, usableMap]);
  const selectedCellPath = selectedCell && calibration ? generateCellPath(selectedCell.row, selectedCell.column, calibration.rows, calibration.columns, calibration) : '';
  const selectedBoardCell = selectedCell && usableMap ? globalCellToBoardCell(selectedCell.row, selectedCell.column, usableMap.rows, usableMap.columns, project.boardRows, project.boardColumns) : null;
  const boardProgress = currentBoard && usableMap ? getBoardProgress(completed, currentBoard, usableMap.columns) : null;
  const wholeProgress = usableMap ? { completed: completed.size, total: usableMap.rows * usableMap.columns } : null;
  const slotCounts = usableMap && progress ? progressCounts(progress, usableMap, actualSelectedSlot) : null;

  const queueProgressSave = useCallback((candidate: WorkProgressV1) => {
    latestProgress.current = candidate;
    const revision = ++progressRevision.current;
    setProgress(candidate);
    if (progressTimer.current) clearTimeout(progressTimer.current);
    setProgressSaveState('saving');
    progressTimer.current = setTimeout(() => { void persistProgress(candidate, revision); }, 500);
  }, [persistProgress]);
  const selectIndex = useCallback((index: number, baseProgress = progress) => { if (!usableMap || !calibration || !contain) return; const cell = indexToCell(index, usableMap.columns); const board = getBoardForGlobalCell(cell.row, cell.column, usableMap.rows, usableMap.columns, project.boardRows, project.boardColumns); if (baseProgress) queueProgressSave({ ...baseProgress, currentBoardRow: board.boardRow, currentBoardColumn: board.boardColumn, selectedCellIndex: index, updatedAt: new Date().toISOString() }); const point = getCellCenter(cell.row, cell.column, calibration.rows, calibration.columns, calibration); const nextZoom = Math.max(zoom, 1.5); setZoom(nextZoom); setPan({ x: viewportSize.width / 2 - contain.offsetX - point.x * contain.displayedImageWidth * nextZoom, y: viewportSize.height / 2 - contain.offsetY - point.y * contain.displayedImageHeight * nextZoom }); setSelectedCell({ ...cell, index }); }, [calibration, contain, progress, project.boardColumns, project.boardRows, queueProgressSave, usableMap, viewportSize.height, viewportSize.width, zoom]);
  const navigate = useCallback((direction: 1 | -1) => { if (!usableMap || !progress || !actualSelectedSlot) return; if (direction < 0) { const previous = navigationHistory.current.pop(); if (previous === undefined) { setLastMappingMessage('没有可返回的导航历史。'); return; } selectIndex(previous); return; } const next = findNextWithBoardPriority(usableMap, progress, actualSelectedSlot, boardIndexSet, selectedCell?.index ?? progress.selectedCellIndex, allowNextBoard); if (next === null) { setLastMappingMessage('当前板该色号已全部完成。'); return; } const currentIndex = selectedCell?.index ?? progress.selectedCellIndex; if (currentIndex !== null && currentIndex !== next) navigationHistory.current.push(currentIndex); selectIndex(next); }, [actualSelectedSlot, allowNextBoard, boardIndexSet, progress, selectIndex, selectedCell?.index, usableMap]);
  const markSelected = useCallback((isCompleted: boolean, thenNext = false) => { if (!progress || !selectedCell) return; const candidate = toggleCompleted(progress, selectedCell.index, isCompleted); queueProgressSave(candidate); if (isCompleted && thenNext && autoAdvance) { const next = findNextWithBoardPriority(usableMap!, candidate, actualSelectedSlot!, boardIndexSet, selectedCell.index, allowNextBoard); if (next !== null) { navigationHistory.current.push(selectedCell.index); selectIndex(next, candidate); } else setLastMappingMessage('该色号已全部完成。'); } }, [actualSelectedSlot, allowNextBoard, autoAdvance, boardIndexSet, progress, queueProgressSave, selectIndex, selectedCell, usableMap]);
  const resetProgressIndices = useCallback((indices: number[], label: string) => Alert.alert(`重置${label}进度？`, '此操作会取消对应格子的完成标记，但不会修改色号标注。', [{ text: '取消', style: 'cancel' }, { text: '重置', style: 'destructive', onPress: () => queueProgressSave(resetCompleted(progress!, indices)) }]), [progress, queueProgressSave]);
  const resetAllProgress = useCallback(() => Alert.alert('重置全部进度？', '所有完成标记都会被取消。请再次确认。', [{ text: '取消', style: 'cancel' }, { text: '继续', style: 'destructive', onPress: () => Alert.alert('再次确认重置全部进度', '此操作不会修改图纸、色号或标注。', [{ text: '取消', style: 'cancel' }, { text: '重置全部', style: 'destructive', onPress: () => queueProgressSave(resetCompleted(progress!, progress!.completedCellIndices)) }]) }]), [progress, queueProgressSave]);

  const updatePreferences = (changes: Partial<WorkbenchPreferences>) => setPreferences((current) => ({ ...current, ...changes }));
  const chooseSlot = (slot: number) => { setSelectedSlot(slot); updatePreferences({ lastSelectedSlot: slot }); setSelectedCell(null); if (progress) queueProgressSave({ ...progress, currentPaletteSlot: slot, selectedCellIndex: null, updatedAt: new Date().toISOString() }); };
  const resetViewport = () => { setZoom(MIN_ZOOM); setPan({ x: 0, y: 0 }); };
  const fitWidth = () => {
    if (!contain) return;
    setZoom(Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, viewportSize.width / contain.displayedImageWidth)));
    setPan({ x: 0, y: 0 });
  };
  const focusCoordinate = (cell: WorkbenchCoordinate) => selectIndex(cell.index);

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
    selectIndex(index);
    setLastMappingMessage(`第 ${gridCell.row + 1} 行，第 ${gridCell.column + 1} 列；色号：${entry?.code ?? '未标注'}。`);
  }, [calibration, selectIndex, usableMap, viewport]);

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
  if (!readiness.ready || !imageUri || !calibration || !usableMap || !progress) return <AppScreen><Text style={styles.title}>拼豆工作台</Text><Text style={styles.hint}>{readiness.message ?? '正在加载本地图纸、标注和制作进度…'}</Text>{readiness.action ? <PrimaryButton label={readiness.action === 'import' ? '导入图纸' : readiness.action === 'calibrate' ? '校准图纸' : '标注色号'} onPress={openRequiredPage} /> : null}<PrimaryButton label="返回项目详情" variant="secondary" onPress={() => router.back()} /></AppScreen>;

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
              <Path d={completedPath} fill="rgba(25,38,70,.55)" opacity={0.72} stroke="#FFFFFF" strokeWidth={0.0015} />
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
    <View style={styles.panelHeader}><Text style={styles.panelTitle}>拼豆制作</Text><PrimaryButton label={preferences.sidebarCollapsed ? '展开' : '收起'} variant="secondary" onPress={() => updatePreferences({ sidebarCollapsed: !preferences.sidebarCollapsed })} /></View>
    {!preferences.sidebarCollapsed ? <>
      <View style={styles.infoCard}><Text style={styles.panelTitle}>实体板块</Text><Text style={styles.hint}>第 {currentBoard!.boardRow + 1} 行板，第 {currentBoard!.boardColumn + 1} 列板 · 有效 {currentBoard!.rows} × {currentBoard!.columns}</Text><View style={styles.toolbar}>{Array.from({ length: boardGrid!.boardRowCount * boardGrid!.boardColumnCount }, (_, i) => { const row = Math.floor(i / boardGrid!.boardColumnCount); const column = i % boardGrid!.boardColumnCount; return <PrimaryButton key={i} label={`${row + 1}-${column + 1}`} variant={row === currentBoard!.boardRow && column === currentBoard!.boardColumn ? 'primary' : 'secondary'} onPress={() => queueProgressSave({ ...progress!, currentBoardRow: row, currentBoardColumn: column, updatedAt: new Date().toISOString() })} />; })}</View></View>
      <TextInput value={search} onChangeText={setSearch} placeholder="搜索色号，例如 H18" style={styles.input} />
      <FlatList data={filteredPalette} keyExtractor={(entry) => String(entry.slot)} style={styles.paletteList} nestedScrollEnabled renderItem={({ item }) => { const counts = progressCounts(progress!, usableMap!, item.slot); return <Pressable onPress={() => chooseSlot(item.slot)} style={[styles.paletteItem, actualSelectedSlot === item.slot && styles.paletteItemSelected]}><View style={[styles.swatch, { backgroundColor: item.displayColor }]} /><View style={styles.paletteText}><Text style={styles.code}>{item.code}</Text><Text style={styles.hint}>总数 {counts.total} · 已完成 {counts.completed} · 剩余 {counts.remaining}</Text></View></Pressable>; }} />
      <View style={styles.infoCard}><Text style={styles.panelTitle}>制作进度</Text><Text style={styles.hint}>{selectedEntry ? `${selectedEntry.code}：总数 ${slotCounts!.total} · 已完成 ${slotCounts!.completed} · 剩余 ${slotCounts!.remaining}` : '请先选择色号。'}</Text><Text style={styles.hint}>当前板 {boardProgress!.completed}/{boardProgress!.total} · 全图 {wholeProgress!.completed}/{wholeProgress!.total} · {progressSaveState === 'saving' ? '保存中' : progressSaveState === 'failed' ? '保存失败' : '已保存'}</Text><View style={styles.toolbar}><PrimaryButton label="上一颗" variant="secondary" onPress={() => navigate(-1)} disabled={!actualSelectedSlot} /><PrimaryButton label="下一颗" variant="secondary" onPress={() => navigate(1)} disabled={!actualSelectedSlot} /><PrimaryButton label="标记完成并下一颗" onPress={() => markSelected(true, true)} disabled={!selectedCell} /><PrimaryButton label="取消完成" variant="secondary" onPress={() => markSelected(false)} disabled={!selectedCell || !completed.has(selectedCell.index)} /></View><View style={styles.toolbar}><PrimaryButton label={progress!.navigationOrder === 'row-major' ? '行优先 ✓' : '行优先'} variant="secondary" onPress={() => queueProgressSave({ ...progress!, navigationOrder: 'row-major', updatedAt: new Date().toISOString() })} /><PrimaryButton label={progress!.navigationOrder === 'serpentine' ? '蛇形 ✓' : '蛇形'} variant="secondary" onPress={() => queueProgressSave({ ...progress!, navigationOrder: 'serpentine', updatedAt: new Date().toISOString() })} /><PrimaryButton label={progress!.navigationOrder === 'column-major' ? '列优先 ✓' : '列优先'} variant="secondary" onPress={() => queueProgressSave({ ...progress!, navigationOrder: 'column-major', updatedAt: new Date().toISOString() })} /></View><View style={styles.toolbar}><PrimaryButton label={autoAdvance ? '自动前进：开' : '自动前进：关'} variant="secondary" onPress={() => setAutoAdvance((value) => !value)} /><PrimaryButton label={allowNextBoard ? '跨板导航：开' : '跨板导航：关'} variant="secondary" onPress={() => setAllowNextBoard((value) => !value)} /><PrimaryButton label={showOnlyRemaining ? '只看剩余：开' : '只看剩余：关'} variant="secondary" onPress={() => setShowOnlyRemaining((value) => !value)} /></View><View style={styles.toolbar}><PrimaryButton label="重置当前色号" variant="secondary" disabled={!actualSelectedSlot} onPress={() => resetProgressIndices(usableMap!.cellPaletteSlots.reduce<number[]>((all, slot, index) => slot === actualSelectedSlot ? [...all, index] : all, []), '当前色号')} /><PrimaryButton label="重置当前板" variant="secondary" onPress={() => resetProgressIndices(boardIndices, '当前板')} /><PrimaryButton label="重置全部进度" variant="secondary" onPress={resetAllProgress} /></View></View>
      <View style={styles.infoCard}><Text style={styles.panelTitle}>当前格子</Text><Text style={styles.hint}>{selectedCell ? `全图第 ${selectedCell.row + 1} 行，第 ${selectedCell.column + 1} 列；板内第 ${selectedBoardCell!.row + 1} 行，第 ${selectedBoardCell!.column + 1} 列` : '点击图纸或使用下一颗定位。'}</Text><Text style={styles.hint}>{lastMappingMessage}</Text></View>
      <View style={styles.controls}><PrimaryButton label={preferences.showGrid ? '隐藏网格' : '显示网格'} variant="secondary" onPress={() => updatePreferences({ showGrid: !preferences.showGrid })} /><View style={styles.sliderRow}><Text style={styles.hint}>非当前色号暗化 {Math.round(preferences.dimOpacity * 100)}%</Text><PrimaryButton label="−" variant="secondary" onPress={() => updatePreferences({ dimOpacity: Math.max(0, preferences.dimOpacity - .1) })} /><PrimaryButton label="+" variant="secondary" onPress={() => updatePreferences({ dimOpacity: Math.min(.9, preferences.dimOpacity + .1) })} /></View><View style={styles.sliderRow}><Text style={styles.hint}>当前色号高亮 {Math.round(preferences.highlightOpacity * 100)}%</Text><PrimaryButton label="−" variant="secondary" onPress={() => updatePreferences({ highlightOpacity: Math.max(.1, preferences.highlightOpacity - .1) })} /><PrimaryButton label="+" variant="secondary" onPress={() => updatePreferences({ highlightOpacity: Math.min(1, preferences.highlightOpacity + .1) })} /></View></View>
      <View style={styles.infoCard}><View style={styles.panelHeader}><Text style={styles.panelTitle}>当前板内坐标</Text><PrimaryButton label={preferences.coordinateSort === 'row' ? '按行排序' : '按列排序'} variant="secondary" onPress={() => updatePreferences({ coordinateSort: preferences.coordinateSort === 'row' ? 'column' : 'row' })} /></View><FlatList data={coordinates} keyExtractor={(item) => String(item.index)} style={styles.coordinateList} renderItem={({ item }) => <Pressable onPress={() => focusCoordinate(item)} style={styles.coordinateItem}><Text style={styles.hint}>第 {item.row + 1} 行，第 {item.column + 1} 列</Text></Pressable>} /></View>
      <PrimaryButton label="前往标注页修改色号或格子" variant="secondary" onPress={() => router.push(`/project/${project.id}/annotate` as never)} />
    </> : null}
  </View>;

  return <AppScreen scroll={!fullscreen} contentStyle={fullscreen ? styles.fullscreenPage : styles.page}><View style={[styles.header, fullscreen && styles.fullscreenHeader]}><View><Text style={styles.title}>拼豆工作台</Text><Text style={styles.hint}>制作进度独立保存；不会修改色号、格子标注或项目更新时间。</Text></View><PrimaryButton label="返回项目详情" variant="secondary" onPress={() => router.back()} /></View><View style={[styles.workspace, isWide && styles.workspaceWide, fullscreen && styles.workspaceFullscreen]}>{canvas}{panel}</View></AppScreen>;
}

const styles = StyleSheet.create({
  page: { gap: spacing.sm }, fullscreenPage: { paddingHorizontal: 0, paddingTop: 0, paddingBottom: 0 }, title: { color: colors.text, fontSize: 26, fontWeight: '800' }, hint: { color: colors.mutedText, lineHeight: 20 }, error: { color: '#B73636', lineHeight: 20 }, header: { gap: spacing.sm }, fullscreenHeader: { position: 'absolute', top: 8, left: 12, right: 12, zIndex: 40, flexDirection: 'row', justifyContent: 'space-between', backgroundColor: 'rgba(255,255,255,.94)', borderRadius: 12, padding: 8 }, workspace: { gap: spacing.md }, workspaceWide: { flexDirection: 'row', alignItems: 'flex-start' }, workspaceFullscreen: { minHeight: '100%' }, canvasShell: { flex: 1, minWidth: 0, gap: spacing.sm }, viewport: { flex: 1, position: 'relative', overflow: 'hidden', backgroundColor: '#E8EDF5', touchAction: 'none' as never }, displayLayer: { position: 'absolute', inset: 0, pointerEvents: 'none' as never }, image: { position: 'absolute' }, svg: { position: 'absolute', top: 0, left: 0 }, interactionLayer: { position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', cursor: 'grab' as never, touchAction: 'none' as never, zIndex: 10, elevation: 10 }, canvasHud: { position: 'absolute', top: 10, left: 10, gap: 4, pointerEvents: 'none' as never }, hudText: { backgroundColor: 'rgba(25,38,70,.76)', color: '#FFFFFF', borderRadius: 8, overflow: 'hidden', paddingHorizontal: 8, paddingVertical: 4, fontSize: 12 }, canvasToolbar: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 }, toolbar: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 }, panel: { width: '100%', maxWidth: 420, backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: 16, padding: spacing.sm, gap: spacing.sm }, panelCollapsed: { alignSelf: 'flex-start' }, panelHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm }, panelTitle: { color: colors.text, fontWeight: '800', fontSize: 16 }, input: { minHeight: 46, borderRadius: 12, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 12, color: colors.text }, paletteList: { maxHeight: 280 }, paletteItem: { minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: 10, borderTopWidth: 1, borderTopColor: colors.border, paddingVertical: 7, paddingHorizontal: 4, borderRadius: 10 }, paletteItemSelected: { backgroundColor: colors.primarySoft, borderColor: colors.primary, borderWidth: 1 }, swatch: { width: 30, height: 30, borderRadius: 10, borderWidth: 2, borderColor: '#25314A' }, paletteText: { flex: 1 }, code: { color: colors.text, fontWeight: '800' }, infoCard: { backgroundColor: '#F5F7FB', padding: spacing.sm, borderRadius: 12, gap: 6 }, controls: { gap: 6 }, sliderRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }, coordinateList: { maxHeight: 220 }, coordinateItem: { paddingVertical: 9, borderTopWidth: 1, borderTopColor: colors.border }, debug: { backgroundColor: '#F7F3E8', borderWidth: 1, borderColor: '#D9CFA8', borderRadius: 12, padding: spacing.sm, gap: 4 },
});
