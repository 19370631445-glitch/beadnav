import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Image, Platform, Pressable, StyleSheet, Text, TextInput, View, useWindowDimensions, type GestureResponderEvent } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import Svg, { G, Path, Polygon } from 'react-native-svg';
import { AppScreen } from '@/components/ui/app-screen';
import { PrimaryButton } from '@/components/ui/primary-button';
import { colors, spacing } from '@/constants/theme';
import { toProjectErrorMessage, useProjects } from '@/features/projects/project-provider';
import { calculateContainLayout, generateGridLines } from '@/features/calibration/grid-geometry';
import { findCellAtViewportPoint, generateCellPath, generateCellsPath, gridCoordinateToCell, mapViewportPointToGrid, type PatternViewport } from '@/features/pattern/cell-geometry';
import { beginPointerSession, canHandlePointer, clientPointToViewportPoint, createIdlePointerSession, finishPointerSession, rememberPointerIndex, slotForAnnotationMode, type AnnotationInteractionMode } from '@/features/pattern/annotation-interaction';
import { CUSTOM_PALETTE_PROFILE_ID, MARD_221_EXAMPLE_CODES, MARD_221_PALETTE_PROFILE_ID, getPaletteProfile } from '@/features/pattern/palette-profiles';
import { addPaletteEntry, applySlots, countPatternMap, deletePaletteEntry, findPaletteEntryByCode, hasPaletteData, replayOperation, switchPaletteProfile, updatePaletteEntry, type AnnotationOperation } from '@/features/pattern/pattern-map-service';
import { PatternMapSaveCoordinator } from '@/features/pattern/pattern-map-save-coordinator';
import { LatestAsyncRevision } from '@/features/pattern/latest-async-revision';
import { validateAnnotationRuntime } from '@/features/pattern/annotation-runtime-validation';
import type { PaletteEntry, PatternMapV1, PatternProject } from '@/types/pattern';

const FALLBACK_VIEWPORT_HEIGHT = 600;
const MIN_ZOOM = 1;
const MAX_ZOOM = 5;
type AnnotationMode = AnnotationInteractionMode;

interface AnnotationHitDebug {
  pointerReceived: boolean;
  pointerId: number | null;
  clientX: number | null;
  clientY: number | null;
  screenX: number;
  screenY: number;
  imageX: number | null;
  imageY: number | null;
  normalizedImageX: number | null;
  normalizedImageY: number | null;
  u: number | null;
  v: number | null;
  row: number | null;
  column: number | null;
  index: number | null;
  previousSlot: number | null;
  nextSlot: number | null;
  applySlotsExecuted: boolean;
  slotsReferenceChanged: boolean | null;
  mapReferenceChanged: boolean | null;
  countsBefore: number | null;
  countsAfter: number | null;
  reason: string;
}

interface DomBounds {
  top: number;
  left: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
  zIndex: string;
}

interface PointerMarker {
  x: number;
  y: number;
  color: '#2D9B55' | '#D79A00' | '#D14343';
}

export default function AnnotateScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { projects } = useProjects();
  const project = projects.find((item) => item.id === id);
  if (!project) return <AppScreen><Text style={styles.error}>项目不存在或已删除。</Text></AppScreen>;
  if (!project.image || !project.gridCalibration) return <AppScreen><Text style={styles.title}>标注色号</Text><Text style={styles.error}>请先导入图纸并完成网格校准。</Text></AppScreen>;
  return <AnnotationEditor key={project.id} project={project} />;
}

function AnnotationEditor({ project }: { project: PatternProject }) {
  const router = useRouter();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const { resolveProjectImageUri, releaseProjectImageUri, loadPatternMap, createEmptyPatternMap, savePatternMap } = useProjects();
  const [imageUri, setImageUri] = useState<string | null>(null);
  const [loadedImageSize, setLoadedImageSize] = useState<{ width: number; height: number } | null>(null);
  const [map, setMap] = useState<PatternMapV1 | null>(null);
  const mapRef = useRef<PatternMapV1 | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<'loading' | 'saved' | 'unsaved' | 'saving' | 'failed'>('loading');
  const [mode, setMode] = useState<AnnotationMode>('select');
  const [brushSlot, setBrushSlot] = useState<number | null>(null);
  const [selected, setSelected] = useState<{ row: number; column: number } | null>(null);
  const [undo, setUndo] = useState<AnnotationOperation[]>([]);
  const [redo, setRedo] = useState<AnnotationOperation[]>([]);
  const undoRef = useRef<AnnotationOperation[]>([]);
  const redoRef = useRef<AnnotationOperation[]>([]);
  const [viewportSize, setViewportSize] = useState({ width: 0, height: FALLBACK_VIEWPORT_HEIGHT });
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [code, setCode] = useState('');
  const [displayColor, setDisplayColor] = useState('#6875D8');
  const [expectedCount, setExpectedCount] = useState('');
  const [note, setNote] = useState('');
  const [editingSlot, setEditingSlot] = useState<number | null>(null);
  const [editingCode, setEditingCode] = useState('');
  const [editingColor, setEditingColor] = useState('');
  const [editingExpectedCount, setEditingExpectedCount] = useState('');
  const [editingNote, setEditingNote] = useState('');
  const [hovered, setHovered] = useState<{ row: number; column: number } | null>(null);
  const [strokeCount, setStrokeCount] = useState(0);
  const [saveRevision, setSaveRevision] = useState(0);
  const [debugOpen, setDebugOpen] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [pointerDown, setPointerDown] = useState(false);
  const [activePointerId, setActivePointerId] = useState<number | null>(null);
  const [lastHit, setLastHit] = useState<AnnotationHitDebug | null>(null);
  const [viewportBounds, setViewportBounds] = useState<DomBounds | null>(null);
  const [interactionBounds, setInteractionBounds] = useState<DomBounds | null>(null);
  const [lastPointerTarget, setLastPointerTarget] = useState('无');
  const [lastClientPoint, setLastClientPoint] = useState<{ x: number; y: number } | null>(null);
  const [pointerMarker, setPointerMarker] = useState<PointerMarker | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveCoordinator = useRef(new PatternMapSaveCoordinator<PatternMapV1>((candidate) => savePatternMap(project.id, candidate)));
  const stroke = useRef(new Map<number, number>());
  const panPointer = useRef<{ x: number; y: number } | null>(null);
  const pointerSession = useRef(createIdlePointerSession());
  const captureTarget = useRef<{ releasePointerCapture?: (id: number) => void } | null>(null);
  const pointerMarkerTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadRevision = useRef(new LatestAsyncRevision());

  useEffect(() => {
    const coordinator = saveCoordinator.current;
    const revision = loadRevision.current.begin();
    let active = true; let uri: string | null = null;
    void Promise.all([resolveProjectImageUri(project.image!.storageKey), loadPatternMap(project)]).then(async ([resolved, stored]) => {
      uri = resolved;
      const next = stored ?? await createEmptyPatternMap(project);
      if (!active || !loadRevision.current.isCurrent(revision)) return;
      mapRef.current = next; setMap(next); setImageUri(resolved); setSaveState('saved'); setIsDirty(false);
    }).catch((error) => { if (active) { setMessage(toProjectErrorMessage(error)); setSaveState('failed'); } });
    return () => {
      active = false;
      if (saveTimer.current) clearTimeout(saveTimer.current);
      if (pointerMarkerTimer.current) clearTimeout(pointerMarkerTimer.current);
      const activePointerId = pointerSession.current.activePointerId;
      if (activePointerId !== null) {
        try { captureTarget.current?.releasePointerCapture?.(activePointerId); } catch { /* 组件卸载时捕获可能已经释放。 */ }
      }
      captureTarget.current = null;
      pointerSession.current = finishPointerSession();
      // 离开页面前把最后一份本地草稿排到写入队列末尾，避免 700ms 防抖尚未触发就丢失标注。
      if (mapRef.current) void coordinator.enqueue(mapRef.current).completed.catch(() => undefined);
      if (uri) releaseProjectImageUri(uri);
    };
  }, [createEmptyPatternMap, loadPatternMap, project, releaseProjectImageUri, resolveProjectImageUri]);

  // 从自动提取页返回时，读取已校验落盘的新版 map；本页未保存草稿时才替换，避免覆盖用户正在画的内容。
  useFocusEffect(useCallback(() => {
    let active = true;
    const refreshIfChanged = async () => {
      const current = mapRef.current;
      if (!current || isDirty) return;
      const latest = await loadPatternMap(project);
      if (!active || !latest || latest.updatedAt === current.updatedAt) return;
      mapRef.current = latest;
      setMap(latest);
      setUndo([]);
      setRedo([]);
      undoRef.current = [];
      redoRef.current = [];
      setSelected(null);
      setMessage(`已加载自动提取写入的最新 PatternMap（revision ${latest.updatedAt}）。`);
    };
    void refreshIfChanged().catch((error) => { if (active) setMessage(toProjectErrorMessage(error)); });
    return () => { active = false; };
  }, [isDirty, loadPatternMap, project]));

  const persist = useCallback(async (candidate: PatternMapV1) => {
    const { revision, completed } = saveCoordinator.current.enqueue(candidate);
    setSaveRevision(revision);
    setSaveState('saving');
    try {
      await completed;
      // 只有最新 revision 才能改变状态，避免旧保存结束后伪装成“已保存”。
      if (revision === saveCoordinator.current.latestRevision) { setSaveState('saved'); setIsDirty(false); }
    } catch (error) {
      if (revision === saveCoordinator.current.latestRevision) {
        setMessage(`保存失败：${toProjectErrorMessage(error)}`);
        setSaveState('failed');
      }
      throw error;
    }
  }, []);

  const queueSave = useCallback((candidate: PatternMapV1) => {
    mapRef.current = candidate; setMap(candidate); setIsDirty(true); setSaveState('unsaved');
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => { void persist(candidate).catch(() => undefined); }, 700);
  }, [persist]);

  const saveNow = useCallback((candidate: PatternMapV1) => {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    return persist(candidate);
  }, [persist]);

  const calibration = project.gridCalibration!;
  const isWideCanvas = screenWidth >= 900;
  const viewportHeight = fullscreen
    ? Math.max(420, screenHeight - 12)
    : isWideCanvas ? Math.max(600, Math.round(screenHeight * 0.74)) : Math.max(430, Math.round(screenHeight * 0.58));
  const contain = useMemo(() => calculateContainLayout(Math.max(1, viewportSize.width), viewportSize.height, project.image!.width, project.image!.height), [project.image, viewportSize]);
  const viewport: PatternViewport = useMemo(() => ({ originX: 0, originY: 0, zoom, panX: pan.x, panY: pan.y, containOffsetX: contain.offsetX, containOffsetY: contain.offsetY, displayedImageWidth: contain.displayedImageWidth, displayedImageHeight: contain.displayedImageHeight }), [contain, pan, zoom]);
  const transform = `translate(${contain.offsetX + pan.x} ${contain.offsetY + pan.y}) scale(${contain.displayedImageWidth * zoom} ${contain.displayedImageHeight * zoom})`;
  const gridPath = useMemo(() => generateGridLines(calibration).map((line) => `M ${line.start.x} ${line.start.y} L ${line.end.x} ${line.end.y}`).join(' '), [calibration]);
  const activeIndices = useMemo(() => map && brushSlot ? map.cellPaletteSlots.reduce<number[]>((indexes, slot, index) => { if (slot === brushSlot) indexes.push(index); return indexes; }, []) : [], [brushSlot, map]);
  const activePath = useMemo(() => map ? generateCellsPath(activeIndices, map.rows, map.columns, calibration) : '', [activeIndices, calibration, map]);
  const selectedPath = selected ? generateCellPath(selected.row, selected.column, calibration.rows, calibration.columns, calibration) : '';
  const counts = map ? countPatternMap(map) : null;
  const selectedEntry = map && selected ? map.palette.find((entry) => entry.slot === map.cellPaletteSlots[selected.row * map.columns + selected.column]) : null;
  const brushEntry = map?.palette.find((entry) => entry.slot === brushSlot) ?? null;
  const runtimeIssue = map ? validateAnnotationRuntime(map, calibration, project.image!) : null;
  const loadedImageIssue = loadedImageSize && (loadedImageSize.width !== project.image!.width || loadedImageSize.height !== project.image!.height) ? `实际加载 ${loadedImageSize.width}×${loadedImageSize.height} 与项目图片元数据 ${project.image!.width}×${project.image!.height} 不一致。` : null;
  const annotationDataIssue = runtimeIssue ?? loadedImageIssue;

  /** Web 端直接读取最终 DOM，便于确认透明交互层没有越过视口边界。 */
  const refreshDomDebug = useCallback((clientX?: number, clientY?: number) => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const toBounds = (element: Element | null): DomBounds | null => {
      if (!(element instanceof HTMLElement)) return null;
      const rect = element.getBoundingClientRect();
      return { top: rect.top, left: rect.left, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height, zIndex: window.getComputedStyle(element).zIndex };
    };
    setViewportBounds(toBounds(document.querySelector('[data-testid="annotation-viewport"]')));
    setInteractionBounds(toBounds(document.querySelector('[data-testid="annotation-interaction-layer"]')));
    if (clientX !== undefined && clientY !== undefined) {
      setLastClientPoint({ x: clientX, y: clientY });
      const target = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
      setLastPointerTarget(target ? `${target.tagName.toLowerCase()}#${target.id || '无'}[${target.getAttribute('data-testid') ?? '无'}]` : '无');
    }
  }, []);

  const recordOperation = useCallback((operation: AnnotationOperation) => {
    const next = [...undoRef.current, operation].slice(-50);
    undoRef.current = next; redoRef.current = []; setUndo(next); setRedo([]);
  }, []);

  const showPointerMarker = useCallback((x: number, y: number, color: PointerMarker['color']) => {
    if (pointerMarkerTimer.current) clearTimeout(pointerMarkerTimer.current);
    setPointerMarker({ x, y, color });
    pointerMarkerTimer.current = setTimeout(() => setPointerMarker(null), 500);
  }, []);

  const handleCell = useCallback((x: number, y: number, pointerId: number | null = null, clientX: number | null = null, clientY: number | null = null): 'mapped' | 'unmapped' | 'write-failed' => {
    const currentMap = mapRef.current;
    const mapping = mapViewportPointToGrid({ x, y }, viewport, calibration);
    const cell = currentMap && mapping.coordinate ? gridCoordinateToCell(mapping.coordinate, currentMap.rows, currentMap.columns) : null;
    const slot = slotForAnnotationMode(mode, brushSlot);
    const index = cell && currentMap ? cell.row * currentMap.columns + cell.column : null;
    const previousSlot = index !== null && currentMap ? currentMap.cellPaletteSlots[index] : null;
    const base: AnnotationHitDebug = {
      pointerReceived: pointerId !== null, pointerId, clientX, clientY, screenX: x, screenY: y,
      imageX: mapping.imagePoint?.x ?? null, imageY: mapping.imagePoint?.y ?? null,
      normalizedImageX: mapping.normalizedImagePoint?.x ?? null, normalizedImageY: mapping.normalizedImagePoint?.y ?? null,
      u: mapping.coordinate?.u ?? null, v: mapping.coordinate?.v ?? null, row: cell?.row ?? null, column: cell?.column ?? null,
      index, previousSlot, nextSlot: slot, applySlotsExecuted: false, slotsReferenceChanged: null, mapReferenceChanged: null,
      countsBefore: currentMap ? countPatternMap(currentMap).annotated : null, countsAfter: null, reason: '',
    };
    const ignore = (reason: string): 'unmapped' => { setLastHit({ ...base, reason }); setHovered(cell); return 'unmapped'; };
    if (!currentMap) return ignore('PatternMap 未加载');
    if (annotationDataIssue) return ignore(`数据不一致：${annotationDataIssue}`);
    if (mapping.reason) return ignore(describeMappingFailure(mapping.reason));
    if (!cell || index === null) return ignore('校准四边形外或格子索引无效');
    setHovered(cell); setSelected(cell);
    if (slot === null) return ignore(mode === 'brush' ? '没有有效画笔 slot' : `${mode} 模式不写入格子`);
    if (slot > 0 && !brushEntry) return ignore('当前画笔 slot 不存在于色号列表');
    const remembered = rememberPointerIndex(pointerSession.current, index);
    pointerSession.current = remembered.session;
    if (!remembered.isNew || stroke.current.has(index)) return ignore('同一次拖动已处理过该格');
    try {
      const result = applySlots(currentMap, [index], slot);
      if (!result.operation) return ignore('目标格已是当前 slot，无需写入');
      const countsAfter = countPatternMap(result.map).annotated;
      setLastHit({ ...base, applySlotsExecuted: true, slotsReferenceChanged: result.map.cellPaletteSlots !== currentMap.cellPaletteSlots, mapReferenceChanged: result.map !== currentMap, countsAfter, reason: '已写入本地 draft' });
      stroke.current.set(index, result.operation.previousSlots[0]);
      setStrokeCount(stroke.current.size);
      queueSave(result.map);
      return 'mapped';
    } catch (error) {
      const reason = `applySlots 失败：${toProjectErrorMessage(error)}`;
      setLastHit({ ...base, reason }); setMessage(reason); return 'write-failed';
    }
  }, [annotationDataIssue, brushEntry, brushSlot, calibration, mode, queueSave, viewport]);

  const finishStroke = useCallback(() => {
    if (!stroke.current.size) return;
    const changedCells = [...stroke.current.keys()]; const previousSlots = [...stroke.current.values()];
    const nextSlot = slotForAnnotationMode(mode, brushSlot) ?? 0;
    recordOperation({ changedCells, previousSlots, nextSlots: changedCells.map(() => nextSlot), timestamp: new Date().toISOString() });
    stroke.current.clear();
    setStrokeCount(0);
  }, [brushSlot, mode, recordOperation]);

  const updateHoveredCell = (x: number, y: number) => setHovered(findCellAtViewportPoint({ x, y }, viewport, calibration));
  const startAt = (x: number, y: number) => { stroke.current.clear(); setStrokeCount(0); panPointer.current = { x, y }; updateHoveredCell(x, y); if (mode !== 'pan') handleCell(x, y); };
  const moveAt = (x: number, y: number) => {
    updateHoveredCell(x, y);
    if (mode === 'pan') { const previous = panPointer.current; panPointer.current = { x, y }; if (previous && zoom > MIN_ZOOM) setPan((current) => ({ x: current.x + x - previous.x, y: current.y + y - previous.y })); return; }
    handleCell(x, y);
  };
  const beginPointer = (pointerId: number) => { pointerSession.current = beginPointerSession(pointerId); setPointerDown(true); setActivePointerId(pointerId); };
  const finishPointer = () => {
    const capturedPointerId = pointerSession.current.activePointerId;
    if (capturedPointerId !== null) {
      try { captureTarget.current?.releasePointerCapture?.(capturedPointerId); } catch { /* cancel/lost capture 后可能已自动释放。 */ }
    }
    captureTarget.current = null;
    finishStroke(); pointerSession.current = finishPointerSession(); setPointerDown(false); setActivePointerId(null);
  };
  const startTouch = (event: GestureResponderEvent) => { beginPointer(-1); startAt(event.nativeEvent.locationX, event.nativeEvent.locationY); };
  const moveTouch = (event: GestureResponderEvent) => { if (canHandlePointer(pointerSession.current, -1)) moveAt(event.nativeEvent.locationX, event.nativeEvent.locationY); };
  const finishTouch = () => { if (canHandlePointer(pointerSession.current, -1)) finishPointer(); };
  const pointerIdOf = (event: unknown) => (event as { nativeEvent: { pointerId?: number } }).nativeEvent.pointerId ?? 1;
  const startWebPointer = (event: unknown) => {
    if (Platform.OS !== 'web') return;
    const pointerId = pointerIdOf(event); const target = (event as { currentTarget?: { setPointerCapture?: (id: number) => void; releasePointerCapture?: (id: number) => void; getBoundingClientRect?: () => { left: number; top: number; width: number; height: number } } }).currentTarget;
    target?.setPointerCapture?.(pointerId); captureTarget.current = target ?? null;
    const native = (event as { nativeEvent: { clientX?: number; clientY?: number } }).nativeEvent;
    refreshDomDebug(native.clientX, native.clientY);
    const clientX = native.clientX ?? 0; const clientY = native.clientY ?? 0;
    const interaction = target?.getBoundingClientRect?.();
    const local = interaction ? clientPointToViewportPoint({ x: clientX, y: clientY }, interaction) : { point: null, reason: 'invalid_interaction_bounds' as const };
    beginPointer(pointerId);
    if (!local.point) {
      setLastHit({ pointerReceived: true, pointerId, clientX, clientY, screenX: 0, screenY: 0, imageX: null, imageY: null, normalizedImageX: null, normalizedImageY: null, u: null, v: null, row: null, column: null, index: null, previousSlot: null, nextSlot: slotForAnnotationMode(mode, brushSlot), applySlotsExecuted: false, slotsReferenceChanged: null, mapReferenceChanged: null, countsBefore: mapRef.current ? countPatternMap(mapRef.current).annotated : null, countsAfter: null, reason: local.reason === 'outside_interaction_bounds' ? 'interaction layer 外' : 'interaction layer 尺寸无效' });
      showPointerMarker(0, 0, '#D79A00'); return;
    }
    stroke.current.clear(); setStrokeCount(0); panPointer.current = local.point;
    const result = mode === 'pan' ? (setLastHit({ pointerReceived: true, pointerId, clientX, clientY, screenX: local.point.x, screenY: local.point.y, imageX: null, imageY: null, normalizedImageX: null, normalizedImageY: null, u: null, v: null, row: null, column: null, index: null, previousSlot: null, nextSlot: null, applySlotsExecuted: false, slotsReferenceChanged: null, mapReferenceChanged: null, countsBefore: mapRef.current ? countPatternMap(mapRef.current).annotated : null, countsAfter: null, reason: '平移模式不写入格子' }), 'unmapped' as const) : handleCell(local.point.x, local.point.y, pointerId, clientX, clientY);
    showPointerMarker(local.point.x, local.point.y, result === 'mapped' ? '#2D9B55' : result === 'write-failed' ? '#D14343' : '#D79A00');
  };
  const moveWebPointer = (event: unknown) => {
    if (Platform.OS !== 'web') return;
    const pointerId = pointerIdOf(event);
    const native = (event as { nativeEvent: { clientX?: number; clientY?: number } }).nativeEvent;
    const target = (event as { currentTarget?: { getBoundingClientRect?: () => { left: number; top: number; width: number; height: number } } }).currentTarget;
    const bounds = target?.getBoundingClientRect?.(); const local = bounds ? clientPointToViewportPoint({ x: native.clientX ?? 0, y: native.clientY ?? 0 }, bounds) : { point: null };
    if (!local.point) return;
    if (canHandlePointer(pointerSession.current, pointerId)) {
      if (mode === 'pan') moveAt(local.point.x, local.point.y);
      else handleCell(local.point.x, local.point.y, pointerId, native.clientX ?? null, native.clientY ?? null);
    } else updateHoveredCell(local.point.x, local.point.y);
  };
  const finishWebPointer = (event: unknown) => {
    if (Platform.OS !== 'web') return;
    const pointerId = pointerIdOf(event);
    if (!canHandlePointer(pointerSession.current, pointerId)) return;
    finishPointer();
  };
  const switchMode = (nextMode: AnnotationMode) => { if (pointerSession.current.isPointerDown) finishPointer(); setMode(nextMode); };

  const selectBrush = (entry: PaletteEntry) => { switchMode('brush'); setBrushSlot(entry.slot); setMessage(`当前画笔：${entry.code}`); };
  const parseExpectedCount = (value: string): number | null => {
    if (!value.trim()) return null;
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed <= 0) throw new Error('预计数量必须是正整数或留空。');
    return parsed;
  };
  const addColor = (inputCode = code, inputColor = displayColor, inputNote: string | null = note, inputExpectedCount = expectedCount) => {
    if (!map) return;
    const existing = inputCode.trim() ? findPaletteEntryByCode(map, inputCode) : null;
    if (existing) { selectBrush(existing); setMessage(`${existing.code} 已存在，已设为当前画笔。`); return; }
    try { const next = addPaletteEntry(map, { code: inputCode, displayColor: inputColor, expectedCount: parseExpectedCount(inputExpectedCount), note: inputNote }); queueSave(next); selectBrush(next.palette.at(-1)!); setCode(''); setExpectedCount(''); setNote(''); }
    catch (error) { setMessage(toProjectErrorMessage(error)); }
  };
  const beginEditColor = (entry: PaletteEntry) => { setEditingSlot(entry.slot); setEditingCode(entry.code); setEditingColor(entry.displayColor); setEditingExpectedCount(entry.expectedCount?.toString() ?? ''); setEditingNote(entry.note ?? ''); setMessage(null); };
  const saveColorEdit = () => {
    if (!map || editingSlot === null) return;
    try {
      const next = updatePaletteEntry(map, editingSlot, { code: editingCode, displayColor: editingColor, expectedCount: parseExpectedCount(editingExpectedCount), note: editingNote });
      queueSave(next);
      setEditingSlot(null);
    } catch (error) { setMessage(toProjectErrorMessage(error)); }
  };
  const requestDeleteColor = (entry: PaletteEntry) => {
    if (!map) return;
    const used = counts?.bySlot.get(entry.slot) ?? 0;
    const action = () => { const next = deletePaletteEntry(map, entry.slot); queueSave(next); if (brushSlot === entry.slot) { setBrushSlot(null); setMode('select'); } };
    if (!used) { action(); return; }
    Alert.alert('删除正在使用的色号？', `“${entry.code}”已标注 ${used} 个格子。删除后这些格子会恢复为未标注。`, [{ text: '取消', style: 'cancel' }, { text: '删除并清除格子', style: 'destructive', onPress: action }]);
  };

  const commitProfileSwitch = async (profileId: string) => {
    if (!map || profileId === map.paletteProfileId) return;
    const candidate = switchPaletteProfile(map, profileId);
    if (saveTimer.current) clearTimeout(saveTimer.current);
    setSaveState('saving'); setMessage(null);
    try {
      // 先保存候选 map，再更新 UI；失败时旧色号、格子和档案都不会被替换。
      await saveNow(candidate);
      mapRef.current = candidate; setMap(candidate); setBrushSlot(null); setSelected(null); switchMode('select');
      undoRef.current = []; redoRef.current = []; setUndo([]); setRedo([]); setSaveState('saved');
    } catch (error) { setMessage(`切换色卡档案失败：${toProjectErrorMessage(error)}`); setSaveState('failed'); }
  };
  const requestProfileSwitch = (profileId: string) => {
    if (!map || profileId === map.paletteProfileId) return;
    const profile = getPaletteProfile(profileId); if (!profile) return;
    if (!hasPaletteData(map)) { void commitProfileSwitch(profileId); return; }
    Alert.alert('切换色卡档案？', `将切换为“${profile.brand}${profile.series ? ` ${profile.series}` : ''}”。切换后将清除当前色号列表和所有格子标注。`, [{ text: '取消', style: 'cancel' }, { text: '清除并切换', style: 'destructive', onPress: () => void commitProfileSwitch(profileId) }]);
  };

  const undoLast = useCallback(() => { const operation = undoRef.current.at(-1); if (!operation || !mapRef.current) return; const next = replayOperation(mapRef.current, operation, 'undo'); queueSave(next); const nextUndo = undoRef.current.slice(0, -1); const nextRedo = [...redoRef.current, operation]; undoRef.current = nextUndo; redoRef.current = nextRedo; setUndo(nextUndo); setRedo(nextRedo); }, [queueSave]);
  const redoLast = useCallback(() => { const operation = redoRef.current.at(-1); if (!operation || !mapRef.current) return; const next = replayOperation(mapRef.current, operation, 'redo'); queueSave(next); const nextRedo = redoRef.current.slice(0, -1); const nextUndo = [...undoRef.current, operation]; undoRef.current = nextUndo; redoRef.current = nextRedo; setUndo(nextUndo); setRedo(nextRedo); }, [queueSave]);

  useEffect(() => { if (Platform.OS !== 'web') return; const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { setFullscreen(false); return; } if (!event.ctrlKey) return; if (event.key.toLowerCase() === 'z') { event.preventDefault(); if (event.shiftKey) redoLast(); else undoLast(); } else if (event.key.toLowerCase() === 'y') { event.preventDefault(); redoLast(); } }; window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey); }, [redoLast, undoLast]);
  useEffect(() => { if (Platform.OS !== 'web') return; const frame = requestAnimationFrame(() => refreshDomDebug()); return () => cancelAnimationFrame(frame); }, [refreshDomDebug, viewportSize]);
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    // 仅观察真实 DOM 命中结果，不拦截、不阻止任何按钮或输入框的默认事件。
    const inspectTarget = (event: PointerEvent) => refreshDomDebug(event.clientX, event.clientY);
    document.addEventListener('pointerdown', inspectTarget, true);
    return () => document.removeEventListener('pointerdown', inspectTarget, true);
  }, [refreshDomDebug]);
  const wheel = (event: unknown) => { if (Platform.OS !== 'web') return; const native = (event as { nativeEvent: { deltaY: number } }).nativeEvent; setZoom((value) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, value + (native.deltaY < 0 ? .15 : -.15)))); };

  if (!map || !imageUri || !counts) return <AppScreen><Text style={styles.title}>标注色号</Text><Text style={styles.hint}>{message ?? '正在准备本地图纸…'}</Text></AppScreen>;
  const profile = getPaletteProfile(map.paletteProfileId)!;
  const fitWidth = () => { if (!contain.displayedImageWidth) return; setZoom(Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, viewportSize.width / contain.displayedImageWidth))); setPan({ x: 0, y: 0 }); };
  return <AppScreen scroll={!fullscreen} contentStyle={fullscreen ? styles.fullscreenPage : styles.page}>
    <View style={styles.header}><Text style={styles.title}>标注色号</Text><Pressable onPress={() => void saveNow(mapRef.current ?? map).catch(() => undefined)}><Text style={styles.save}>{saveState === 'saved' ? '已保存' : saveState === 'saving' ? '保存中…' : saveState === 'failed' ? '保存失败，点此重试' : '未保存'}</Text></Pressable></View>
    <Text style={styles.hint}>图纸 {calibration.rows} × {calibration.columns}；坐标从第 1 行、第 1 列开始。</Text>
    {annotationDataIssue ? <Text accessibilityRole="alert" style={styles.error}>标注数据不一致：{annotationDataIssue}</Text> : null}
    <View style={[styles.workspace, isWideCanvas && !fullscreen && styles.workspaceWide]}>
    <View style={styles.canvasColumn}>
    <View testID="annotation-viewport" style={[styles.viewport, { height: viewportHeight }, fullscreen && styles.fullscreenViewport]} onLayout={(event) => { setViewportSize({ width: event.nativeEvent.layout.width, height: event.nativeEvent.layout.height }); refreshDomDebug(); }} {...({ onWheel: wheel } as object)}>
      <View style={styles.transformLayer}>
        <Image source={{ uri: imageUri }} resizeMode="contain" onLoad={(event) => { const source = (event.nativeEvent as { source?: { width?: number; height?: number }; width?: number; height?: number }).source; const width = source?.width ?? (event.nativeEvent as { width?: number }).width; const height = source?.height ?? (event.nativeEvent as { height?: number }).height; if (width && height) setLoadedImageSize({ width, height }); }} style={[styles.image, { left: contain.offsetX + pan.x, top: contain.offsetY + pan.y, width: contain.displayedImageWidth * zoom, height: contain.displayedImageHeight * zoom }]} />
        <Svg width={viewportSize.width} height={viewportSize.height} style={[styles.svg, styles.displayOnly]}><G transform={transform}><Path d={gridPath} stroke="rgba(20,48,95,.48)" strokeWidth={0.0015} fill="none" /><Path d={activePath} fill={(map.palette.find((entry) => entry.slot === brushSlot)?.displayColor ?? '#6875D8')} opacity={0.42} /><Path d={selectedPath} fill="none" stroke="#F14343" strokeWidth={0.006} /><Polygon points={[calibration.topLeft, calibration.topRight, calibration.bottomRight, calibration.bottomLeft].map((point) => `${point.x},${point.y}`).join(' ')} fill="none" stroke="#173F93" strokeWidth={0.004} /></G></Svg>
      </View>
      <View
        testID="annotation-interaction-layer"
        style={[styles.interactionLayer, mode === 'pan' && styles.interactionPan]}
        {...(Platform.OS === 'web'
          ? ({ onPointerDown: startWebPointer, onPointerMove: moveWebPointer, onPointerUp: finishWebPointer, onPointerCancel: finishWebPointer, onLostPointerCapture: finishWebPointer } as object)
          : ({ onTouchStart: startTouch, onTouchMove: moveTouch, onTouchEnd: finishTouch, onTouchCancel: finishTouch } as object))}
      />
      {pointerMarker ? <View style={[styles.pointerMarker, { left: pointerMarker.x - 9, top: pointerMarker.y - 9, borderColor: pointerMarker.color }]} /> : null}
    </View>
    <View testID="annotation-zoom-toolbar" style={styles.toolbar}><PrimaryButton label="缩小" variant="secondary" onPress={() => setZoom((value) => Math.max(MIN_ZOOM, value - .25))} /><PrimaryButton label="放大" variant="secondary" onPress={() => setZoom((value) => Math.min(MAX_ZOOM, value + .25))} /><PrimaryButton label="适应屏幕" variant="secondary" onPress={() => { setZoom(MIN_ZOOM); setPan({ x: 0, y: 0 }); }} /><PrimaryButton label="适应宽度" variant="secondary" onPress={fitWidth} /><PrimaryButton label="100%" variant="secondary" onPress={() => { setZoom(1); setPan({ x: 0, y: 0 }); }} /><PrimaryButton label={fullscreen ? '退出全屏' : '全屏画布'} variant="secondary" onPress={() => setFullscreen((value) => !value)} /><PrimaryButton label="撤销" variant="secondary" onPress={undoLast} disabled={!undo.length} /><PrimaryButton label="重做" variant="secondary" onPress={redoLast} disabled={!redo.length} /></View>
    <View style={styles.info}><Text style={styles.infoTitle}>{selected ? `第 ${selected.row + 1} 行，第 ${selected.column + 1} 列` : '点击图纸查看格子信息'}</Text><Text style={styles.hint}>{selected ? `内部索引：${selected.row * map.columns + selected.column} · 当前色号：${selectedEntry?.code ?? '未标注'}` : `已标注 ${counts.annotated} · 未标注 ${counts.unannotated}`}</Text></View>
    </View>
    <View style={[styles.controlColumn, fullscreen && styles.fullscreenControls]}>
    <View testID="annotation-mode-toolbar" style={styles.toolbar}><PrimaryButton label="选择" variant={mode === 'select' ? 'primary' : 'secondary'} onPress={() => switchMode('select')} /><PrimaryButton label="画笔" variant={mode === 'brush' ? 'primary' : 'secondary'} onPress={() => brushSlot ? switchMode('brush') : setMessage('请先选择一个色号作为画笔。')} /><PrimaryButton label="擦除" variant={mode === 'erase' ? 'primary' : 'secondary'} onPress={() => switchMode('erase')} /><PrimaryButton label="平移" variant={mode === 'pan' ? 'primary' : 'secondary'} onPress={() => switchMode('pan')} /></View>
    {__DEV__ ? <View style={styles.debug}>
      <Pressable accessibilityRole="button" onPress={() => setDebugOpen((open) => !open)}><Text style={styles.infoTitle}>标注调试信息 {debugOpen ? '收起' : '展开'}</Text></Pressable>
      {debugOpen ? <View style={styles.debugDetails}>
        <Text style={styles.debugText}>PatternMap 已加载：是 · {map.rows} × {map.columns} · slots 长度：{map.cellPaletteSlots.length}</Text>
        <Text style={styles.debugText}>校准：{calibration.rows}×{calibration.columns} · 校准原图：{calibration.sourceImageWidth}×{calibration.sourceImageHeight} · 当前原图：{project.image!.width}×{project.image!.height}</Text>
        <Text style={styles.debugText}>实际加载原图：{loadedImageSize ? `${loadedImageSize.width}×${loadedImageSize.height}` : '尚未回报'} · 一致性校验：{annotationDataIssue ?? '通过'} · 四角：TL({calibration.topLeft.x.toFixed(3)},{calibration.topLeft.y.toFixed(3)}) BR({calibration.bottomRight.x.toFixed(3)},{calibration.bottomRight.y.toFixed(3)})</Text>
        <Text style={styles.debugText}>色号数：{map.palette.length} · 档案：{map.paletteProfileId} · 画笔 entry id：{brushEntry?.id ?? '无'} · slot：{brushSlot ?? '无'}</Text>
        <Text style={styles.debugText}>zoom {zoom.toFixed(2)} · pan ({pan.x.toFixed(1)}, {pan.y.toFixed(1)}) · 交互模式：{mode}</Text>
        <Text style={styles.debugText}>pointerDown：{String(pointerDown)} · activePointerId：{activePointerId ?? '无'} · 收到事件：{String(lastHit?.pointerReceived ?? false)} · pointerId：{lastHit?.pointerId ?? '无'}</Text>
        <Text style={styles.debugText}>client：{lastHit?.clientX != null ? `${lastHit.clientX.toFixed(1)}, ${lastHit.clientY?.toFixed(1)}` : '未收到'} → viewport 局部：{lastHit ? `${lastHit.screenX.toFixed(1)}, ${lastHit.screenY.toFixed(1)}` : '未收到'}</Text>
        <Text style={styles.debugText}>contain：{contain.displayedImageWidth.toFixed(1)}×{contain.displayedImageHeight.toFixed(1)} · offset ({contain.offsetX.toFixed(1)}, {contain.offsetY.toFixed(1)})</Text>
        <Text style={styles.debugText}>图片坐标：{lastHit?.imageX != null && lastHit.imageY != null ? `${lastHit.imageX.toFixed(2)}, ${lastHit.imageY.toFixed(2)}` : '无'} · 归一化：{lastHit?.normalizedImageX != null ? `${lastHit.normalizedImageX.toFixed(4)}, ${lastHit.normalizedImageY?.toFixed(4)}` : '无'} · u/v：{lastHit?.u != null && lastHit.v != null ? `${lastHit.u.toFixed(4)}, ${lastHit.v.toFixed(4)}` : '无'}</Text>
        <Text style={styles.debugText}>当前格：{lastHit?.row != null && lastHit.column != null ? `${lastHit.row + 1}, ${lastHit.column + 1}` : '无'} · index：{lastHit?.index ?? '无'} · 旧 slot：{lastHit?.previousSlot ?? '无'} · 新 slot：{lastHit?.nextSlot ?? '无'}</Text>
        <Text style={styles.debugText}>applySlots：{String(lastHit?.applySlotsExecuted ?? false)} · slots 新引用：{String(lastHit?.slotsReferenceChanged ?? false)} · PatternMap 新引用：{String(lastHit?.mapReferenceChanged ?? false)} · 已标注：{lastHit?.countsBefore ?? counts.annotated} → {lastHit?.countsAfter ?? counts.annotated}</Text>
        <Text style={styles.debugText}>最近忽略/处理原因：{lastHit?.reason ?? '尚未点击图纸'}</Text>
        <Text style={styles.debugText}>选中格：{selected ? `${selected.row + 1}, ${selected.column + 1}` : '无'} · 鼠标格：{hovered ? `${hovered.row + 1}, ${hovered.column + 1}` : '四边形外'} · 本次拖动格数：{strokeCount}</Text>
        <Text style={styles.debugText}>undo：{undo.length} · dirty：{String(isDirty)} · 已标注 {counts.annotated} · 未标注 {counts.unannotated} · 保存 revision：{saveRevision} · 状态：{saveState}</Text>
        <Text style={styles.debugText}>viewport DOM：{formatBounds(viewportBounds)}</Text>
        <Text style={styles.debugText}>interaction DOM：{formatBounds(interactionBounds)}</Text>
        <Text style={styles.debugText}>最近 client 点：{lastClientPoint ? `${lastClientPoint.x.toFixed(1)}, ${lastClientPoint.y.toFixed(1)}` : '无'} · elementFromPoint：{lastPointerTarget}</Text>
        <Text style={styles.debugText}>最近错误：{message ?? '无'}</Text>
      </View> : null}
    </View> : null}
    <View testID="annotation-palette-profile" style={styles.palette}>
      <Text style={styles.infoTitle}>色卡档案：{profile.brand}{profile.series ? ` ${profile.series}` : ''}</Text>
      <Text style={styles.hint}>切换档案不会影响图纸、校准、总行列数、实体板尺寸或项目名称。</Text>
      <View style={styles.toolbar}><PrimaryButton label="MARD 221" variant={map.paletteProfileId === MARD_221_PALETTE_PROFILE_ID ? 'primary' : 'secondary'} onPress={() => requestProfileSwitch(MARD_221_PALETTE_PROFILE_ID)} /><PrimaryButton label="自定义" variant={map.paletteProfileId === CUSTOM_PALETTE_PROFILE_ID ? 'primary' : 'secondary'} onPress={() => requestProfileSwitch(CUSTOM_PALETTE_PROFILE_ID)} /></View>
      {map.paletteProfileId === MARD_221_PALETTE_PROFILE_ID ? <View style={styles.examples}><Text style={styles.hint}>开发示例（不是完整色卡；可继续添加任意 MARD 色号）：</Text><View style={styles.toolbar}>{MARD_221_EXAMPLE_CODES.map((exampleCode) => <PrimaryButton key={exampleCode} label={`+ ${exampleCode}`} variant="secondary" onPress={() => addColor(exampleCode, '#808080', '开发示例；显示颜色可手动修改，不代表官方色值。', '')} />)}</View></View> : null}
    </View>
    <View style={styles.palette}>
      <Text style={styles.infoTitle}>色号与画笔</Text>
      <View style={styles.addRow}><TextInput value={code} onChangeText={setCode} placeholder="例如 H18" autoCapitalize="characters" style={styles.codeInput} /><TextInput value={displayColor} onChangeText={setDisplayColor} placeholder="#6875D8" style={styles.colorInput} /><PrimaryButton label="添加" onPress={() => addColor()} /></View>
      <View style={styles.addRow}><TextInput value={expectedCount} onChangeText={setExpectedCount} placeholder="预计数量（可空）" keyboardType="number-pad" style={styles.expectedInput} /><TextInput value={note} onChangeText={setNote} placeholder="备注（可空）" style={styles.noteInput} /></View>
      {map.palette.length ? map.palette.map((entry) => <View key={entry.slot} style={styles.paletteRow}><Pressable onPress={() => selectBrush(entry)} style={[styles.swatch, { backgroundColor: entry.displayColor }, brushSlot === entry.slot && styles.swatchSelected]} /><View style={styles.paletteText}><Text style={styles.code}>{entry.code}</Text><Text style={styles.hint}>{entry.paletteProfileId === MARD_221_PALETTE_PROFILE_ID ? 'MARD 221 · ' : '自定义 · '}已标注 {counts.bySlot.get(entry.slot) ?? 0}{entry.expectedCount ? ` · 预计 ${entry.expectedCount}` : ''}</Text>{entry.note ? <Text style={styles.hint}>{entry.note}</Text> : null}{editingSlot === entry.slot ? <View style={styles.editRow}><TextInput value={editingCode} onChangeText={setEditingCode} autoCapitalize="characters" style={styles.codeInput} /><TextInput value={editingColor} onChangeText={setEditingColor} style={styles.colorInput} /><TextInput value={editingExpectedCount} onChangeText={setEditingExpectedCount} placeholder="预计数量（可空）" keyboardType="number-pad" style={styles.expectedInput} /><TextInput value={editingNote} onChangeText={setEditingNote} placeholder="备注（可空）" style={styles.noteInput} /><PrimaryButton label="保存" variant="secondary" onPress={saveColorEdit} /><PrimaryButton label="取消" variant="secondary" onPress={() => setEditingSlot(null)} /></View> : null}</View><PrimaryButton label="编辑" variant="secondary" onPress={() => beginEditColor(entry)} /><PrimaryButton label="删除" variant="secondary" onPress={() => requestDeleteColor(entry)} /></View>) : <Text style={styles.hint}>添加明确色号后，再选择它作为画笔。</Text>}
    </View>
    {message ? <Text accessibilityRole="alert" style={styles.error}>{message}</Text> : null}
    <PrimaryButton label="返回项目详情" variant="secondary" onPress={() => router.back()} />
    </View>
    </View>
  </AppScreen>;
}

function formatBounds(bounds: DomBounds | null): string {
  if (!bounds) return '尚未读取';
  return `L${bounds.left.toFixed(0)} T${bounds.top.toFixed(0)} R${bounds.right.toFixed(0)} B${bounds.bottom.toFixed(0)} W${bounds.width.toFixed(0)} H${bounds.height.toFixed(0)} z${bounds.zIndex}`;
}

function describeMappingFailure(reason: 'invalid_viewport' | 'outside_image_bounds' | 'outside_calibration_quadrilateral' | 'inverse_mapping_failed'): string {
  if (reason === 'invalid_viewport') return '视口或 contain 尺寸无效';
  if (reason === 'outside_image_bounds') return '图片显示区域外';
  if (reason === 'outside_calibration_quadrilateral') return '校准四边形外';
  return '逆双线性映射失败';
}

const styles = StyleSheet.create({
  page: { gap: spacing.sm }, fullscreenPage: { paddingHorizontal: 0, paddingTop: 0, paddingBottom: 0 }, workspace: { gap: spacing.md }, workspaceWide: { flexDirection: 'row', alignItems: 'flex-start' }, canvasColumn: { flex: 1, minWidth: 0, gap: spacing.sm }, controlColumn: { width: '100%', maxWidth: 410, gap: spacing.sm }, fullscreenControls: { maxWidth: 360, position: 'absolute', right: 10, top: 10, zIndex: 30, backgroundColor: 'rgba(255,255,255,.95)', padding: spacing.sm, borderRadius: 14 }, fullscreenViewport: { width: '100%' }, header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, title: { fontSize: 26, fontWeight: '800', color: colors.text }, save: { color: colors.primary, fontWeight: '700' }, hint: { color: colors.mutedText, lineHeight: 20 }, error: { color: '#B73636', lineHeight: 20 }, viewport: { position: 'relative', width: '100%', flexShrink: 0, overflow: 'hidden', backgroundColor: '#E8EDF5', touchAction: 'none' as never }, transformLayer: { position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', pointerEvents: 'none' as never }, image: { position: 'absolute' }, svg: { position: 'absolute', left: 0, top: 0 }, displayOnly: { pointerEvents: 'none' as never }, interactionLayer: { position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', zIndex: 10, elevation: 10, backgroundColor: 'transparent', pointerEvents: 'auto' as never, cursor: 'crosshair' as never, touchAction: 'none' as never }, interactionPan: { cursor: 'grab' as never }, pointerMarker: { position: 'absolute', width: 18, height: 18, borderRadius: 9, borderWidth: 4, backgroundColor: 'rgba(255,255,255,.82)', zIndex: 20, elevation: 20, pointerEvents: 'none' as never }, toolbar: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, info: { backgroundColor: colors.primarySoft, padding: spacing.sm, borderRadius: 14, gap: 4 }, infoTitle: { color: colors.text, fontWeight: '800' }, debug: { backgroundColor: '#F7F3E8', borderColor: '#D9CFA8', borderWidth: 1, borderRadius: 14, padding: spacing.sm, gap: 6 }, debugDetails: { gap: 3 }, debugText: { color: colors.text, fontSize: 12, lineHeight: 18 }, palette: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: 16, padding: spacing.sm, gap: spacing.sm }, examples: { gap: 6 }, addRow: { flexDirection: 'row', gap: 8, alignItems: 'center' }, editRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 }, codeInput: { flex: 1, minHeight: 48, borderColor: colors.border, borderWidth: 1, borderRadius: 12, paddingHorizontal: 10, color: colors.text }, colorInput: { width: 100, minHeight: 48, borderColor: colors.border, borderWidth: 1, borderRadius: 12, paddingHorizontal: 10, color: colors.text }, expectedInput: { width: 132, minHeight: 48, borderColor: colors.border, borderWidth: 1, borderRadius: 12, paddingHorizontal: 10, color: colors.text }, noteInput: { flex: 1, minHeight: 48, borderColor: colors.border, borderWidth: 1, borderRadius: 12, paddingHorizontal: 10, color: colors.text }, paletteRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingTop: 8, borderTopColor: colors.border, borderTopWidth: 1 }, swatch: { width: 36, height: 36, borderRadius: 12, borderColor: '#1B2740', borderWidth: 2 }, swatchSelected: { borderColor: '#F14343', borderWidth: 4 }, paletteText: { flex: 1 }, code: { color: colors.text, fontWeight: '800', fontSize: 16 },
});
