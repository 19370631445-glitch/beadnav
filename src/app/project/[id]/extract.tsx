import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Image, Platform, Pressable, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { ExtractionReviewPanel, type ReviewSaveFeedback } from '@/components/extraction/extraction-review-panel';
import { AppScreen } from '@/components/ui/app-screen';
import { PrimaryButton } from '@/components/ui/primary-button';
import { colors, spacing } from '@/constants/theme';
import { calculateContainLayout } from '@/features/calibration/grid-geometry';
import { addReferenceSample, createExtractionDraft, createReferenceProfile, isDraftReusable, reclassifyDraft, removeReferenceSample, reviewExtractionCell } from '@/features/extraction/extraction-draft-service';
import { classifySample, defaultExtractionThresholds, referenceWarnings, sampleCellInterior, sampleReferenceArea, type PixelReader } from '@/features/extraction/extraction-engine';
import { buildExtractionApplyPlan, type ExtractionApplyMode, type ExtractionApplyPlan } from '@/features/extraction/extraction-apply-service';
import { verifyExtractionApplyPersistence } from '@/features/extraction/extraction-apply-verification';
import { deltaE, rgbToLab } from '@/features/extraction/color-math';
import { runExtractionBatches } from '@/features/extraction/extraction-batch';
import { saveAndVerifyExtractionReview } from '@/features/extraction/extraction-review-service';
import { filterUsableReferenceProfile, imageFingerprint, rawReferenceProfileSummary, summarizeReferenceProfile } from '@/features/extraction/reference-profile-service';
import { clientPointToViewportPoint } from '@/features/pattern/annotation-interaction';
import { getCellPolygon, gridCoordinateToCell, indexToCell, mapViewportPointToGrid, type PatternViewport } from '@/features/pattern/cell-geometry';
import { applySlotAssignments, countPatternMap } from '@/features/pattern/pattern-map-service';
import { toProjectErrorMessage, useProjects } from '@/features/projects/project-provider';
import type { ColorReferenceProfileV1, ExtractionThresholds, PatternExtractionDraftV1, PatternMapV1, PatternProject } from '@/types/pattern';

const BATCH_SIZE = 128;

type ApplyState = 'idle' | 'summary' | 'applying' | 'success' | 'failed';

interface ApplySuccessDetails {
  changedCells: number;
  filledCells: number;
  overwrittenCells: number;
  revision: string;
  savedAt: string;
  workProgressWarning: string | null;
}

export default function ExtractScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { projects } = useProjects();
  const project = projects.find((item) => item.id === id);
  if (!project) return <AppScreen><Text style={styles.error}>找不到这个项目。</Text></AppScreen>;
  if (Platform.OS !== 'web') return <AppScreen><Text style={styles.title}>自动提取</Text><Text style={styles.hint}>当前设备暂不支持本地图纸像素读取。请在 Web 浏览器中打开此项目后使用“自动提取”。</Text></AppScreen>;
  return <ExtractionEditor key={project.id} project={project} />;
}

function ExtractionEditor({ project }: { project: PatternProject }) {
  const router = useRouter();
  const { height: screenHeight } = useWindowDimensions();
  const { loadPatternMap, resolveProjectImageUri, releaseProjectImageUri, loadColorReferenceProfile, saveColorReferenceProfile, loadExtractionDraft, saveExtractionDraft, loadPatternMapBackup, savePatternMapBackup, savePatternMap, savePatternMapWithReport } = useProjects();
  const [map, setMap] = useState<PatternMapV1 | null>(null);
  const [imageUri, setImageUri] = useState<string | null>(null);
  const [profile, setProfile] = useState<ColorReferenceProfileV1 | null>(null);
  const [draft, setDraft] = useState<PatternExtractionDraftV1 | null>(null);
  const [backupAvailable, setBackupAvailable] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [readerReady, setReaderReady] = useState(false);
  const readerRef = useRef<PixelReader | null>(null);
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 480 });
  const scanCancelled = useRef(false);
  const [scanState, setScanState] = useState<{ active: boolean; completed: number; total: number }>({ active: false, completed: 0, total: 0 });
  const [selectedSampleSlot, setSelectedSampleSlot] = useState<number | null>(null);
  const [manualSampling, setManualSampling] = useState(false);
  const [sampleCandidate, setSampleCandidate] = useState<{ slot: number; row: number; column: number; index: number; sourceX: number; sourceY: number; color: NonNullable<PatternExtractionDraftV1['cells'][number]['sampledColor']>; distanceToExisting: number | null } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [fullscreen, setFullscreen] = useState(false);
  const canvasPointer = useRef<{ id: number; x: number; y: number } | null>(null);
  const canvasRef = useRef<View | null>(null);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [reviewFeedback, setReviewFeedback] = useState<ReviewSaveFeedback>({ state: 'idle', index: null, oldSlot: null, newSlot: null, time: null, correctionDelta: 0, error: null });
  const [applyMode, setApplyMode] = useState<ExtractionApplyMode>('fill-empty');
  const [applyPlan, setApplyPlan] = useState<ExtractionApplyPlan | null>(null);
  const [applyState, setApplyState] = useState<ApplyState>('idle');
  const [applySuccess, setApplySuccess] = useState<ApplySuccessDetails | null>(null);
  const [thresholdText, setThresholdText] = useState({ maxDistance: String(defaultExtractionThresholds.maxDistance), minGap: String(defaultExtractionThresholds.minDistanceGap) });
  const calibration = project.gridCalibration;

  useEffect(() => {
    let active = true; let resolvedUri: string | null = null;
    const load = async () => {
      if (!project.image || !calibration) throw new Error('请先导入图纸并完成网格校准。');
      const [nextMap, uri, storedProfile, storedDraft, backup] = await Promise.all([loadPatternMap(project), resolveProjectImageUri(project.image.storageKey), loadColorReferenceProfile(project.id), loadExtractionDraft(project.id), loadPatternMapBackup(project.id)]);
      if (!nextMap || !nextMap.palette.length) throw new Error('请先在“标注色号”中添加需要识别的色号。');
      if (!uri) throw new Error('本地图片 Blob 丢失，无法读取图纸像素。请重新导入图片。');
      resolvedUri = uri;
      const nextProfile = storedProfile && storedProfile.paletteProfileId === nextMap.paletteProfileId ? storedProfile : createReferenceProfile(project.id, nextMap.paletteProfileId);
      if (!active) return;
      setMap(nextMap); setImageUri(uri); setProfile(nextProfile); setBackupAvailable(Boolean(backup));
      const fingerprint = sourceFingerprint(project);
      if (storedDraft && isDraftReusable(storedDraft, nextMap, fingerprint, nextProfile)) { setDraft(storedDraft); setThresholdText({ maxDistance: String(storedDraft.thresholds.maxDistance), minGap: String(storedDraft.thresholds.minDistanceGap) }); }
    };
    void load().catch((error) => { if (active) setMessage(toProjectErrorMessage(error)); });
    return () => { active = false; if (resolvedUri) releaseProjectImageUri(resolvedUri); };
  }, [calibration, loadColorReferenceProfile, loadExtractionDraft, loadPatternMap, loadPatternMapBackup, project, releaseProjectImageUri, resolveProjectImageUri]);

  // 图例页写入后，路由返回时该页面可能仍在栈内；焦点恢复必须重新读取同一 projectId 的参考色库。
  useFocusEffect(useCallback(() => {
    let active = true;
    const reloadProfile = async () => {
      const stored = await loadColorReferenceProfile(project.id);
      if (!active || !stored) return;
      setProfile((current) => current && current.updatedAt === stored.updatedAt ? current : stored);
      const autoCount = Object.values(stored.samplesByPaletteSlot).flat().filter((sample) => sample.source === 'legend-auto').length;
      if (autoCount > 0) setMessage(`已加载图例参考色 ${autoCount} 个，可直接开始扫描。`);
    };
    void reloadProfile().catch((error) => { if (active) setMessage(toProjectErrorMessage(error)); });
    return () => { active = false; };
  }, [loadColorReferenceProfile, project.id]));

  useEffect(() => {
    if (!imageUri || !project.image || Platform.OS !== 'web') return;
    let cancelled = false;
    const decode = async () => {
      try {
        const source = new globalThis.Image();
        source.onload = () => {
          if (cancelled) return;
          try {
            const canvas = document.createElement('canvas'); canvas.width = project.image!.width; canvas.height = project.image!.height;
            const context = canvas.getContext('2d', { willReadFrequently: true }); if (!context) throw new Error('浏览器无法创建 Canvas 读取器。');
            context.drawImage(source, 0, 0, canvas.width, canvas.height);
            const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
            readerRef.current = { width: canvas.width, height: canvas.height, read: (x, y) => x < 0 || y < 0 || x >= canvas.width || y >= canvas.height ? null : { r: pixels[(y * canvas.width + x) * 4], g: pixels[(y * canvas.width + x) * 4 + 1], b: pixels[(y * canvas.width + x) * 4 + 2], a: pixels[(y * canvas.width + x) * 4 + 3] } };
            setReaderReady(true);
          } catch (error) { setMessage(`无法读取图片像素：${toProjectErrorMessage(error)}`); }
        };
        source.onerror = () => setMessage('图片无法解码，请重新导入 PNG 或 JPEG。');
        source.src = imageUri;
      } catch (error) { setMessage(toProjectErrorMessage(error)); }
    };
    void decode(); return () => { cancelled = true; readerRef.current = null; setReaderReady(false); };
  }, [imageUri, project.image]);

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') setFullscreen(false); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const contain = useMemo(() => project.image && viewportSize.width > 0 ? calculateContainLayout(viewportSize.width, viewportSize.height, project.image.width, project.image.height) : null, [project.image, viewportSize]);
  const viewport = useMemo<PatternViewport | null>(() => contain ? { originX: 0, originY: 0, zoom, panX: pan.x, panY: pan.y, containOffsetX: contain.offsetX, containOffsetY: contain.offsetY, displayedImageWidth: contain.displayedImageWidth, displayedImageHeight: contain.displayedImageHeight } : null, [contain, pan, zoom]);
  const currentFingerprint = imageFingerprint(project);
  const rawReferenceProfile = useMemo(() => rawReferenceProfileSummary(profile), [profile]);
  const referenceSummary = useMemo(() => map && profile ? summarizeReferenceProfile(map.palette, profile, currentFingerprint) : [], [currentFingerprint, map, profile]);
  const usableProfile = useMemo(() => profile ? filterUsableReferenceProfile(profile, currentFingerprint) : null, [currentFingerprint, profile]);
  const referenceTotals = useMemo(() => ({
    total: referenceSummary.length,
    usable: referenceSummary.filter((item) => item.usable > 0).length,
    missing: referenceSummary.filter((item) => item.state === 'missing').length,
    auto: referenceSummary.reduce((sum, item) => sum + item.legendAuto, 0),
    manual: referenceSummary.reduce((sum, item) => sum + item.manual, 0),
    invalid: referenceSummary.reduce((sum, item) => sum + item.invalid, 0),
  }), [referenceSummary]);
  const warnings = useMemo(() => map && profile ? referenceWarnings(map.palette, profile, draft?.thresholds ?? defaultExtractionThresholds) : [], [draft?.thresholds, map, profile]);
  const selectedCell = selectedIndex === null ? null : draft?.cells.find((cell) => cell.index === selectedIndex) ?? null;
  const sampleCrop = useMemo(() => {
    if (!sampleCandidate || !calibration || !project.image) return null;
    const points = getCellPolygon(sampleCandidate.row, sampleCandidate.column, calibration.rows, calibration.columns, calibration);
    const xs = points.map((point) => point.x), ys = points.map((point) => point.y);
    const x = Math.max(0, Math.min(...xs)), y = Math.max(0, Math.min(...ys));
    const width = Math.min(1 - x, Math.max(...xs) - x), height = Math.min(1 - y, Math.max(...ys) - y);
    return width > 0 && height > 0 ? { x, y, width, height } : null;
  }, [calibration, project.image, sampleCandidate]);

  const saveProfile = useCallback(async (candidate: ColorReferenceProfileV1) => {
    // 参考色变化会改变分类结果；旧草稿只能留在存储中供失效检查，不能继续在当前界面应用。
    setProfile(candidate); setDraft(null); setSelectedIndex(null);
    await saveColorReferenceProfile(project.id, candidate);
  }, [project.id, saveColorReferenceProfile]);
  const takeReferenceSampleLegacy = (event: unknown) => {
    if (!profile || !selectedSampleSlot || !readerRef.current || !contain) { setMessage('请先选择色号，并等待图片像素读取完成。'); return; }
    const native = (event as { nativeEvent: { clientX?: number; clientY?: number } }).nativeEvent;
    const target = (event as { currentTarget?: { getBoundingClientRect?: () => { left: number; top: number } } }).currentTarget; const rect = target?.getBoundingClientRect?.();
    if (!rect) return; const x = (native.clientX ?? 0) - rect.left, y = (native.clientY ?? 0) - rect.top;
    const normalizedX = (x - contain.offsetX) / contain.displayedImageWidth, normalizedY = (y - contain.offsetY) / contain.displayedImageHeight;
    if (normalizedX < 0 || normalizedX > 1 || normalizedY < 0 || normalizedY > 1) { setMessage('请点击图片实际显示区域内的图例色块。'); return; }
    const sample = sampleReferenceArea(readerRef.current, normalizedX, normalizedY, profile.samplingRadius);
    if (!sample) { setMessage('该位置没有足够的有效像素，请避开透明区域或边框后重试。'); return; }
    void saveProfile(addReferenceSample(profile, selectedSampleSlot, sample)).catch((error) => setMessage(toProjectErrorMessage(error)));
  };
  // 兼容开发热更新期间已经绑定的旧回调；新版画布只走下方的确认式取样流程。
  void takeReferenceSampleLegacy;
  /** 可选人工补样：只生成候选，必须由用户再次确认才会写入参考色。 */
  const takeReferenceSample = (event: unknown) => {
    if (!manualSampling) return;
    if (!profile || !selectedSampleSlot || !readerRef.current || !viewport || !calibration || !map || !project.image) {
      setMessage('请选择要补充的色号，并等待图纸像素与校准数据加载完成。');
      return;
    }
    const native = (event as { nativeEvent: { clientX?: number; clientY?: number; pointerId?: number } }).nativeEvent;
    const target = (event as { currentTarget?: { getBoundingClientRect?: () => { left: number; top: number; width: number; height: number }; setPointerCapture?: (id: number) => void } }).currentTarget;
    const rect = target?.getBoundingClientRect?.();
    const local = rect ? clientPointToViewportPoint({ x: native.clientX ?? 0, y: native.clientY ?? 0 }, rect) : { point: null, reason: 'invalid_interaction_bounds' as const };
    if (!local.point) { setMessage('取样失败：点击位置不在画布交互区域内。'); return; }
    const mapped = mapViewportPointToGrid(local.point, viewport, calibration);
    const cell = mapped.coordinate ? gridCoordinateToCell(mapped.coordinate, map.rows, map.columns) : null;
    if (!cell) {
      const reason = mapped.reason === 'outside_image_bounds' ? '图片显示区域外' : mapped.reason === 'outside_calibration_quadrilateral' ? '校准四边形外' : '逆双线性映射失败';
      setMessage(`取样失败：${reason}。`);
      return;
    }
    const index = cell.row * map.columns + cell.column;
    const color = sampleCellInterior(readerRef.current, cell.row, cell.column, map.rows, map.columns, calibration);
    if (!color) { setMessage('取样失败：该格子的内部区域没有足够有效像素。'); return; }
    const existing = usableProfile?.samplesByPaletteSlot[String(selectedSampleSlot)]?.map((sample) => sample.color) ?? [];
    const distanceToExisting = existing.length ? Math.min(...existing.map((reference) => deltaE(rgbToLab(color), rgbToLab(reference)))) : null;
    setSampleCandidate({ slot: selectedSampleSlot, row: cell.row, column: cell.column, index, sourceX: Math.round(mapped.normalizedImagePoint!.x * project.image.width), sourceY: Math.round(mapped.normalizedImagePoint!.y * project.image.height), color, distanceToExisting });
    setMessage(`已读取第 ${cell.row + 1} 行、第 ${cell.column + 1} 列；请在右侧确认后才会添加人工样本。`);
  };

  const beginManualSampling = (slot: number) => {
    setSelectedSampleSlot(slot);
    setSampleCandidate(null);
    setManualSampling(true);
    setMessage(`正在为 slot ${slot} 补充人工样本：点击图案中该色号的一个格子。`);
  };
  const confirmManualSample = async () => {
    if (!profile || !sampleCandidate) return;
    try {
      await saveProfile(addReferenceSample(profile, sampleCandidate.slot, sampleCandidate.color));
      setManualSampling(false);
      setSampleCandidate(null);
      setMessage(`已保存 slot ${sampleCandidate.slot} 的人工参考样本。`);
    } catch (error) { setMessage(toProjectErrorMessage(error)); }
  };
  const cancelManualSampling = () => { setManualSampling(false); setSampleCandidate(null); setMessage('已取消人工补充取样；画布点击不会再添加样本。'); };
  const onCanvasPointerDown = (event: unknown) => {
    if (manualSampling) { takeReferenceSample(event); return; }
    if (zoom <= 1 || Platform.OS !== 'web') return;
    const native = (event as { nativeEvent: { pointerId?: number; clientX?: number; clientY?: number } }).nativeEvent;
    const target = (event as { currentTarget?: { setPointerCapture?: (id: number) => void } }).currentTarget;
    const id = native.pointerId ?? 1; target?.setPointerCapture?.(id);
    canvasPointer.current = { id, x: native.clientX ?? 0, y: native.clientY ?? 0 };
  };
  const onCanvasPointerMove = (event: unknown) => {
    const current = canvasPointer.current;
    if (!current || Platform.OS !== 'web') return;
    const native = (event as { nativeEvent: { pointerId?: number; clientX?: number; clientY?: number } }).nativeEvent;
    if ((native.pointerId ?? 1) !== current.id) return;
    const x = native.clientX ?? current.x, y = native.clientY ?? current.y;
    setPan((value) => ({ x: value.x + x - current.x, y: value.y + y - current.y }));
    canvasPointer.current = { ...current, x, y };
  };
  const endCanvasPointer = () => { canvasPointer.current = null; };

  const scan = async () => {
    if (!map || !profile || !usableProfile || !readerRef.current || !project.image || !calibration) return;
    const referenced = map.palette.filter((entry) => (usableProfile.samplesByPaletteSlot[String(entry.slot)] ?? []).length > 0);
    if (!referenced.length) { setMessage('当前没有有效参考色。请从图例页写入参考色，或选择一个色号补充人工样本。'); return; }
    const thresholds = parseThresholds(thresholdText, draft?.thresholds ?? defaultExtractionThresholds); if (!thresholds) { setMessage('距离阈值必须是非负数字。'); return; }
    setManualSampling(false); setSampleCandidate(null); setZoom(1); setPan({ x: 0, y: 0 });
    scanCancelled.current = false; const total = map.rows * map.columns; const cells = new Array(total); const started = Date.now(); setScanState({ active: true, completed: 0, total }); setMessage(null);
    const finished = await runExtractionBatches({ total, batchSize: BATCH_SIZE, isCancelled: () => scanCancelled.current, processBatch: (start, end) => { for (let index = start; index < end; index += 1) { const { row, column } = indexToCell(index, map.columns); cells[index] = { ...classifySample(sampleCellInterior(readerRef.current!, row, column, map.rows, map.columns, calibration), referenced, usableProfile, thresholds), index }; } }, onProgress: (completed) => setScanState({ active: true, completed, total }) });
    if (!finished) { setMessage('扫描已取消，未覆盖现有分析草稿。'); setScanState({ active: false, completed: 0, total: 0 }); return; }
    const candidate = createExtractionDraft(project.id, map, sourceFingerprint(project), usableProfile, thresholds, cells, Date.now() - started);
    try { await saveExtractionDraft(project.id, candidate); setDraft(candidate); setMessage(`扫描完成：${candidate.statistics.confident} 个高置信度结果。`); } catch (error) { setMessage(toProjectErrorMessage(error)); } finally { setScanState({ active: false, completed: 0, total: 0 }); }
  };
  const updateThresholds = async () => { if (!draft || !map || !profile) return; const thresholds = parseThresholds(thresholdText, draft.thresholds); if (!thresholds) { setMessage('距离阈值必须是非负数字。'); return; } const candidate = reclassifyDraft(draft, map, profile, thresholds); setDraft(candidate); await saveExtractionDraft(project.id, candidate); };
  const persistReviewCandidate = async (previous: PatternExtractionDraftV1, candidate: PatternExtractionDraftV1, targetIndex: number, oldSlot: number | null, newSlot: number | null) => {
    const correctionDelta = (candidate.corrections?.length ?? 0) - (previous.corrections?.length ?? 0);
    setDraft(candidate);
    setReviewFeedback({ state: 'saving', index: targetIndex, oldSlot, newSlot, time: candidate.updatedAt, correctionDelta, error: null });
    try {
      const verified = await saveAndVerifyExtractionReview(project.id, candidate, targetIndex, { save: saveExtractionDraft, load: loadExtractionDraft });
      setDraft(verified);
      setReviewFeedback({ state: 'saved', index: targetIndex, oldSlot, newSlot, time: candidate.updatedAt, correctionDelta, error: null });
      const code = newSlot === null ? '未识别' : map?.palette.find((entry) => entry.slot === newSlot)?.code ?? `slot ${newSlot}`;
      setMessage(`✅ 已确认第 ${Math.floor(targetIndex / previous.columns) + 1} 行、第 ${targetIndex % previous.columns + 1} 列为 ${code}；保存重读校验通过，尚未写入 PatternMap。`);
    } catch (error) {
      const reason = toProjectErrorMessage(error);
      setDraft(previous);
      setReviewFeedback({ state: 'failed', index: targetIndex, oldSlot, newSlot, time: new Date().toISOString(), correctionDelta: 0, error: reason });
      setMessage(`❌ 人工审查保存失败：${reason}`);
    }
  };
  const review = async (slot: number | null) => {
    if (!draft || selectedIndex === null) {
      setReviewFeedback({ state: 'failed', index: selectedIndex, oldSlot: null, newSlot: slot, time: new Date().toISOString(), correctionDelta: 0, error: '尚未选择需要审查的格子。' });
      return;
    }
    const original = draft.cells.find((cell) => cell.index === selectedIndex);
    if (!original) {
      setReviewFeedback({ state: 'failed', index: selectedIndex, oldSlot: null, newSlot: slot, time: new Date().toISOString(), correctionDelta: 0, error: `草稿中不存在 index ${selectedIndex}。` });
      return;
    }
    const candidate = reviewExtractionCell(draft, selectedIndex, slot);
    await persistReviewCandidate(draft, candidate, selectedIndex, original.bestPaletteSlot, slot);
  };
  const bulkReviewCluster = () => {
    if (!draft || !selectedCell?.sampledColor || selectedCell.bestPaletteSlot === null) {
      setMessage('无法批量审查：请先选择具有颜色候选的不确定格。');
      return;
    }
    const target = selectedCell.bestPaletteSlot;
    const matching = draft.cells.filter((cell) => cell.status === 'uncertain' && cell.bestPaletteSlot === target && cell.sampledColor && deltaE(rgbToLab(cell.sampledColor), rgbToLab(selectedCell.sampledColor!)) < 2);
    Alert.alert('批量审查相近采样？', `将把 ${matching.length} 个与当前样本相近的不确定格指定为该色号。`, [
      { text: '取消', style: 'cancel' },
      { text: '确认', onPress: () => { const candidate = matching.reduce((current, cell) => reviewExtractionCell(current, cell.index, target), draft); void persistReviewCandidate(draft, candidate, selectedCell.index, selectedCell.bestPaletteSlot, target); } },
    ]);
  };
  const applyLegacy = () => {
    if (!map || !draft) return;
    try {
      const plan = buildExtractionApplyPlan(map, draft, applyMode);
      Alert.alert('应用自动提取结果？', `将写入 ${plan.changedIndices.length} 格；保留 ${plan.preservedIndices.length} 格；不确定/未识别或无效结果 ${plan.skippedIndices.length} 格。仅实际改变 slot 的完成进度会被清除。`, [{ text: '取消', style: 'cancel' }, { text: '创建快照并应用', onPress: () => void applyConfirmed(plan.assignments) }]);
    } catch (error) { setMessage(toProjectErrorMessage(error)); }
  };
  const applyConfirmedLegacy = async (assignments: ReadonlyMap<number, number>) => {
    if (!map) return;
    try { const result = applySlotAssignments(map, assignments); if (!result.operation) { setMessage('没有需要写入的格子。'); return; } await savePatternMapBackup(project.id, { version: 1, projectId: project.id, previousMap: map, replacedMapUpdatedAt: result.map.updatedAt, createdAt: new Date().toISOString() }); await savePatternMap(project.id, result.map); setMap(result.map); setBackupAvailable(true); setMessage(`已原子写入 ${result.operation.changedCells.length} 格，可在此页恢复上一次自动应用。`); } catch (error) { setMessage(`应用失败，原 PatternMap 未被替换：${toProjectErrorMessage(error)}`); }
  };
  // 保留旧函数仅用于兼容已打开的开发热更新闭包；新 UI 不会调用它们。
  void applyLegacy;
  void applyConfirmedLegacy;
  /** 第一步只生成摘要，绝不写入 PatternMap。 */
  const apply = () => {
    if (!map || !draft) return;
    try {
      const nextPlan = buildExtractionApplyPlan(map, draft, applyMode);
      setApplyPlan(nextPlan);
      setApplySuccess(null);
      setApplyState('summary');
      setMessage(nextPlan.summary.actualChangedCells === 0
        ? '当前策略不会修改任何格子。请检查“仅填未标注格”是否保留了已有标注，或调整审查结果。'
        : '已生成应用摘要；请核对数量后点击最终确认。');
    } catch (error) {
      setApplyPlan(null);
      setApplyState('failed');
      setMessage(`无法生成应用摘要：${toProjectErrorMessage(error)}`);
    }
  };

  /** 第二步才创建快照、保存 PatternMap，并以重新读取结果作为成功依据。 */
  const applyConfirmed = async (_legacyAssignments?: unknown) => {
    if (!map || !applyPlan) return;
    if (applyPlan.summary.actualChangedCells === 0) {
      setApplyState('failed');
      setMessage('实际预计变化数量为 0，已阻止写入。');
      return;
    }
    if (map.updatedAt !== applyPlan.patternMapUpdatedAt) {
      setApplyState('failed');
      setMessage('PatternMap 已在查看摘要后发生变化。请重新查看应用摘要，避免覆盖较新的标注。');
      return;
    }
    setApplyState('applying');
    setMessage('正在创建快照、写入 PatternMap 并重新读取校验…');
    try {
      const revisionAt = new Date(Math.max(Date.now(), Date.parse(map.updatedAt) + 1)).toISOString();
      const result = applySlotAssignments(map, applyPlan.assignments, revisionAt);
      if (!result.operation) {
        setApplyState('failed');
        setMessage('应用计划没有产生 slot 变化，未写入 PatternMap。');
        return;
      }
      const beforeAnnotated = countPatternMap(map).annotated;
      await savePatternMapBackup(project.id, { version: 1, projectId: project.id, previousMap: map, replacedMapUpdatedAt: result.map.updatedAt, createdAt: new Date().toISOString() });
      const saveReport = await savePatternMapWithReport(project.id, result.map);
      const reloaded = await loadPatternMap(project);
      const verification = verifyExtractionApplyPersistence(result.map, reloaded, result.operation.changedCells);
      if (!verification.ok || !reloaded) {
        setApplyState('failed');
        setMessage(verification.reason ?? '保存校验失败；原应用前快照仍可恢复，请勿跳转工作台。');
        return;
      }
      setMap(reloaded);
      setBackupAvailable(true);
      setApplySuccess({ changedCells: result.operation.changedCells.length, filledCells: result.operation.previousSlots.filter((slot) => slot === 0).length, overwrittenCells: result.operation.previousSlots.filter((slot) => slot !== 0).length, revision: reloaded.updatedAt, savedAt: new Date().toLocaleString(), workProgressWarning: saveReport.workProgressWarning });
      setApplyState('success');
      setMessage(`已成功应用 ${result.operation.changedCells.length} 格；已标注数量从 ${beforeAnnotated} 变为 ${verification.annotatedCount}。`);
    } catch (error) {
      setApplyState('failed');
      setMessage(`应用失败，原 PatternMap 没有在页面中被替换：${toProjectErrorMessage(error)}`);
    }
  };

  const restoreBackup = async () => { const backup = await loadPatternMapBackup(project.id); if (!backup || !map) return; if (backup.replacedMapUpdatedAt !== map.updatedAt) { setMessage('PatternMap 在自动应用后又被修改，不能安全恢复旧快照。'); return; } try { await savePatternMap(project.id, backup.previousMap); setMap(backup.previousMap); setMessage('已恢复自动应用前的 PatternMap 快照。'); } catch (error) { setMessage(toProjectErrorMessage(error)); } };

  if (message && !map) return <AppScreen><Text style={styles.title}>自动提取</Text><Text style={styles.error}>{message}</Text><PrimaryButton label="返回项目详情" variant="secondary" onPress={() => router.back()} /></AppScreen>;
  if (!map || !profile || !imageUri || !calibration) return <AppScreen><Text style={styles.title}>自动提取</Text><Text style={styles.hint}>正在读取本地图纸和分析数据…</Text></AppScreen>;
  const samplesForSlot = (slot: number) => profile.samplesByPaletteSlot[String(slot)] ?? [];
  return <AppScreen>
    <Text style={styles.title}>自动提取</Text><Text style={styles.hint}>图例参考色绑定稳定 slot。自动结果只进入草稿，确认后才会写入 PatternMap。</Text>
    <View style={styles.card}>
      <Text style={styles.cardTitle}>1. 参考色准备情况</Text>
      <Text style={styles.hint}>色号 {referenceTotals.total} · 已有有效参考色 {referenceTotals.usable} · 缺少 {referenceTotals.missing} · 图例自动样本 {referenceTotals.auto} · 人工样本 {referenceTotals.manual} · 无效样本 {referenceTotals.invalid}</Text>
      <Text style={styles.hint}>{referenceTotals.auto > 0 ? `已加载图例参考色 ${referenceTotals.auto} 个，可直接开始扫描。` : '尚未加载图例自动样本；可返回图例页写入，或选择一个色号补充人工样本。'}</Text>
      <View style={styles.referenceDiagnostics}>
        <Text style={styles.cardTitle}>参考色加载诊断</Text>
        <Text selectable style={styles.hint}>profileRevision：{profile.updatedAt} · projectId：{profile.projectId} · paletteProfileId：{profile.paletteProfileId} · sourceImageFingerprint：{currentFingerprint ?? 'missing'}</Text>
        <Text style={styles.hint}>已加载参考色：{referenceTotals.auto + referenceTotals.manual} · 有效：{referenceSummary.reduce((sum, item) => sum + item.usable, 0)} · 无效：{referenceTotals.invalid} · legend-auto：{referenceTotals.auto} · manual：{referenceTotals.manual}</Text>
        <Text selectable style={styles.hint}>ColorReferenceProfile 原始数据：{JSON.stringify(rawReferenceProfile)}</Text>
        {referenceSummary.map((item) => <View key={`diagnostic-${item.slot}`} style={styles.referenceDiagnosticRow}><Text selectable style={styles.hint}>{item.code} · slot {item.slot} · sampleCount {item.samples.length} · valid {item.usable > 0 ? 'true' : 'false'} · sources legend-auto×{item.legendAuto} / manual×{item.manual}</Text>{item.samples.length ? item.samples.map((sample, index) => <Text selectable key={`${item.slot}-${index}`} style={sample.valid ? styles.hint : styles.error}>#{index + 1} · {sample.source} · RGB {sample.rgb ? `(${sample.rgb.r}, ${sample.rgb.g}, ${sample.rgb.b})` : 'missing'} · Lab {sample.lab ? `[${sample.lab.l.toFixed(1)}, ${sample.lab.a.toFixed(1)}, ${sample.lab.b.toFixed(1)}]` : 'missing'} · valid:{String(sample.valid)} · {sample.reason}</Text>) : <Text style={styles.error}>missing slot samples</Text>}</View>)}
      </View>
      <View style={styles.referenceList}>{map.palette.map((entry) => { const summary = referenceSummary.find((item) => item.slot === entry.slot); const state = summary?.state === 'legend-auto' ? '已有图例参考色' : summary?.state === 'manual' ? '已有人工参考色' : summary?.state === 'mixed' ? '图例 + 人工参考色' : summary?.state === 'invalid' ? '参考色失效' : '没有参考色'; return <View key={entry.slot} style={styles.referenceRow}><View style={[styles.colorDot, { backgroundColor: entry.displayColor }]} /><View style={styles.referenceBody}><Text style={styles.cardTitle}>{entry.code} · slot {entry.slot}</Text><Text style={styles.hint}>{state} · 样本 {summary?.usable ?? 0} · legend-auto × {summary?.legendAuto ?? 0} · manual × {summary?.manual ?? 0}</Text></View><PrimaryButton label="补充人工样本" variant="secondary" onPress={() => beginManualSampling(entry.slot)} />{samplesForSlot(entry.slot).map((sample, index) => <Pressable key={`${entry.slot}-${index}`} onPress={() => void saveProfile(removeReferenceSample(profile, entry.slot, index)).catch((error) => setMessage(toProjectErrorMessage(error)))} style={[styles.sample, { backgroundColor: `rgb(${sample.color.r},${sample.color.g},${sample.color.b})` }]}><Text style={styles.sampleText}>{sample.source === 'legend-auto' ? '图例 ×' : '人工 ×'}</Text></Pressable>)}</View>; })}</View>
      <View style={styles.toolbar}><PrimaryButton label="直接开始扫描" onPress={() => void scan()} disabled={!readerReady || scanState.active || referenceTotals.usable === 0} /><PrimaryButton label="重新从图例导入" variant="secondary" onPress={() => router.push(`/project/${project.id}/legend`)} /></View>
      {warnings.map((warning) => <Text key={warning} style={styles.warning}>{warning}</Text>)}
    </View>
    <View style={[styles.card, fullscreen && styles.fullscreenCard]}>
      <Text style={styles.cardTitle}>{manualSampling ? `补充人工样本：slot ${selectedSampleSlot ?? '—'}` : '图纸查看（非取样模式）'}</Text>
      <Text style={styles.hint}>{manualSampling ? '点击图案中的该颜色格子；将读取格子内部 20%–80% 区域，之后请确认添加。' : '当前仅浏览图纸。点击“补充人工样本”后才会进入取样模式。'}</Text>
      <View style={styles.toolbar}><PrimaryButton label="适应屏幕" variant="secondary" onPress={() => { setZoom(1); setPan({ x: 0, y: 0 }); }} /><PrimaryButton label="适应宽度" variant="secondary" onPress={() => { if (contain) { setZoom(Math.max(1, viewportSize.width / contain.displayedImageWidth)); setPan({ x: 0, y: 0 }); } }} /><PrimaryButton label="100%" variant="secondary" onPress={() => { setZoom(1); setPan({ x: 0, y: 0 }); }} /><PrimaryButton label="−" variant="secondary" onPress={() => setZoom((value) => Math.max(1, value - .25))} /><Text style={styles.hint}>{Math.round(zoom * 100)}%</Text><PrimaryButton label="+" variant="secondary" onPress={() => setZoom((value) => Math.min(5, value + .25))} /><PrimaryButton label={fullscreen ? '退出全屏' : '全屏'} variant="secondary" onPress={() => setFullscreen((value) => !value)} />{manualSampling ? <PrimaryButton label="取消取样" variant="secondary" onPress={cancelManualSampling} /> : null}</View>
      <View ref={canvasRef} style={[styles.previewViewport, { height: fullscreen ? Math.max(480, screenHeight - 80) : Math.max(520, Math.round(screenHeight * .72)) }]} onLayout={(event) => setViewportSize({ width: event.nativeEvent.layout.width, height: event.nativeEvent.layout.height })} {...({ onPointerDown: onCanvasPointerDown, onPointerMove: onCanvasPointerMove, onPointerUp: endCanvasPointer, onPointerCancel: endCanvasPointer, onWheel: (event: { nativeEvent?: { deltaY?: number } }) => setZoom((value) => Math.max(1, Math.min(5, value + ((event.nativeEvent?.deltaY ?? 0) < 0 ? .15 : -.15)))) } as object)}>{contain ? <><Image source={{ uri: imageUri }} resizeMode="contain" style={[styles.image, { left: contain.offsetX + pan.x, top: contain.offsetY + pan.y, width: contain.displayedImageWidth, height: contain.displayedImageHeight, transform: [{ scale: zoom }], transformOrigin: '0 0' as never }]} />{sampleCandidate ? <View style={[styles.pointerMarker, { left: contain.offsetX + pan.x + sampleCandidate.sourceX / project.image!.width * contain.displayedImageWidth * zoom - 10, top: contain.offsetY + pan.y + sampleCandidate.sourceY / project.image!.height * contain.displayedImageHeight * zoom - 10 }]} /> : null}</> : null}</View>
      {sampleCandidate ? <View style={styles.review}><Text style={styles.cardTitle}>待确认人工样本：第 {sampleCandidate.row + 1} 行，第 {sampleCandidate.column + 1} 列 · index {sampleCandidate.index}</Text><Text style={styles.hint}>原图坐标 {sampleCandidate.sourceX}, {sampleCandidate.sourceY} · 内部采样区 20%–80% · RGB ({sampleCandidate.color.r}, {sampleCandidate.color.g}, {sampleCandidate.color.b}) · Lab ({rgbToLab(sampleCandidate.color).l.toFixed(1)}, {rgbToLab(sampleCandidate.color).a.toFixed(1)}, {rgbToLab(sampleCandidate.color).b.toFixed(1)}) · 与现有参考 ΔE {sampleCandidate.distanceToExisting?.toFixed(2) ?? '—'}</Text>{sampleCrop ? <View style={styles.cropWrap}><Text style={styles.hint}>完整格子裁图（来自原图）与内部颜色采样区</Text><View style={[styles.cellCrop, { height: 180 * sampleCrop.height / sampleCrop.width }]}><Image source={{ uri: imageUri }} resizeMode="stretch" style={[styles.cropImage, { width: 180 / sampleCrop.width, height: 180 / sampleCrop.width * project.image!.height / project.image!.width, left: -sampleCrop.x * 180 / sampleCrop.width, top: -sampleCrop.y * 180 / sampleCrop.width * project.image!.height / project.image!.width }]} /><View style={[styles.sampleArea, { left: 180 * .2, top: 180 * sampleCrop.height / sampleCrop.width * .2, width: 180 * .6, height: 180 * sampleCrop.height / sampleCrop.width * .6 }]} /></View></View> : null}<View style={[styles.largeSample, { backgroundColor: `rgb(${sampleCandidate.color.r},${sampleCandidate.color.g},${sampleCandidate.color.b})` }]} /><View style={styles.toolbar}><PrimaryButton label="确认添加样本" onPress={() => void confirmManualSample()} /><PrimaryButton label="放弃本次点击" variant="secondary" onPress={() => setSampleCandidate(null)} /></View></View> : null}
    </View>
    <View style={styles.card}><Text style={styles.cardTitle}>2. 扫描与阈值</Text><View style={styles.toolbar}><TextInput value={thresholdText.maxDistance} onChangeText={(value) => setThresholdText((current) => ({ ...current, maxDistance: value }))} keyboardType="decimal-pad" style={styles.input} placeholder="最大 ΔE" /><TextInput value={thresholdText.minGap} onChangeText={(value) => setThresholdText((current) => ({ ...current, minGap: value }))} keyboardType="decimal-pad" style={styles.input} placeholder="最小差距" /><PrimaryButton label="重新预览" variant="secondary" onPress={() => void updateThresholds().catch((error) => setMessage(toProjectErrorMessage(error)))} disabled={!draft} /></View><PrimaryButton label={scanState.active ? `正在扫描 ${scanState.completed}/${scanState.total}` : readerReady ? '开始扫描 104×104 图纸' : '正在读取图片像素…'} onPress={() => void scan()} disabled={!readerReady || scanState.active} />{scanState.active ? <PrimaryButton label="取消扫描" variant="secondary" onPress={() => { scanCancelled.current = true; }} /> : null}</View>
    {draft && imageUri && project.image ? (
      <ExtractionReviewPanel
        imageUri={imageUri}
        imageWidth={project.image.width}
        imageHeight={project.image.height}
        calibration={calibration}
        map={map}
        draft={draft}
        selectedIndex={selectedIndex}
        feedback={reviewFeedback}
        onSelect={(index) => { setSelectedIndex(index); setReviewFeedback((current) => ({ ...current, state: 'idle', error: null })); }}
        onReview={review}
        onBulkReview={bulkReviewCluster}
      />
    ) : null}
    {draft ? <View style={styles.card}><Text style={styles.cardTitle}>4. 应用到 PatternMap</Text><Text style={styles.hint}>不确定和未识别格默认不覆盖。第一步只查看摘要，第二步才会创建快照并写入。</Text><View style={styles.toolbar}><PrimaryButton label={applyMode === 'fill-empty' ? '仅填未标注 ✓' : '仅填未标注'} variant="secondary" onPress={() => { setApplyMode('fill-empty'); setApplyPlan(null); }} /><PrimaryButton label={applyMode === 'overwrite-confident' ? '覆盖高置信 ✓' : '覆盖高置信'} variant="secondary" onPress={() => { setApplyMode('overwrite-confident'); setApplyPlan(null); }} /></View><PrimaryButton label="查看应用摘要" onPress={apply} />{backupAvailable ? <PrimaryButton label="恢复上一次自动应用" variant="secondary" onPress={() => void restoreBackup().catch((error) => setMessage(toProjectErrorMessage(error)))} /> : null}</View> : null}
    {applyPlan ? <View style={styles.card}>
      <Text style={styles.cardTitle}>应用摘要（尚未写入）</Text>
      <Text style={styles.hint}>扫描总格数 {applyPlan.summary.totalCells} · 高置信 {applyPlan.summary.confidentCells} · 不确定 {applyPlan.summary.uncertainCells} · 未识别 {applyPlan.summary.unassignedCells}</Text>
      <Text style={styles.hint}>将写入未标注格 {applyPlan.summary.fillEmptyCells} · 将覆盖已有格 {applyPlan.summary.overwriteCells} · 不发生变化 {applyPlan.summary.unchangedCells}</Text>
      <Text style={styles.hint}>保留已有格 {applyPlan.summary.preservedCells} · 跳过 {applyPlan.summary.skippedCells} · 实际预计变化 {applyPlan.summary.actualChangedCells}</Text>
      {applyPlan.summary.actualChangedCells === 0 ? <Text style={styles.warning}>实际预计变化数量为 0：当前策略没有可写入的高置信或人工确认结果。</Text> : null}
      <PrimaryButton label={applyState === 'applying' ? '正在应用并校验…' : `确认应用 ${applyPlan.summary.actualChangedCells} 个格子`} onPress={() => void applyConfirmed()} disabled={applyState === 'applying' || applyPlan.summary.actualChangedCells === 0} />
    </View> : null}
    {applyState === 'success' && applySuccess ? <View style={styles.card}>
      <Text style={styles.cardTitle}>已成功应用</Text>
      <Text style={styles.hint}>实际修改 {applySuccess.changedCells} 格 · 新增标注 {applySuccess.filledCells} 格 · 覆盖 {applySuccess.overwrittenCells} 格</Text>
      <Text style={styles.hint}>PatternMap 新 revision：{applySuccess.revision}</Text>
      <Text style={styles.hint}>保存完成时间：{applySuccess.savedAt}</Text>
      {applySuccess.workProgressWarning ? <Text style={styles.warning}>{applySuccess.workProgressWarning}</Text> : null}
      <View style={styles.toolbar}><PrimaryButton label="前往标注页检查" variant="secondary" onPress={() => router.push(`/project/${project.id}/annotate`)} /><PrimaryButton label="前往工作台查看" onPress={() => router.push(`/project/${project.id}/workbench`)} /></View>
    </View> : null}
    {message ? <Text accessibilityRole="alert" style={styles.message}>{message}</Text> : null}<PrimaryButton label="返回项目详情" variant="secondary" onPress={() => router.back()} />
  </AppScreen>;
}

function sourceFingerprint(project: PatternProject): string { const image = project.image!; return `${image.storageKey}|${image.fileSize}|${image.width}x${image.height}|${image.importedAt}`; }
function parseThresholds(text: { maxDistance: string; minGap: string }, fallback: ExtractionThresholds): ExtractionThresholds | null { const maxDistance = Number(text.maxDistance), minDistanceGap = Number(text.minGap); if (!Number.isFinite(maxDistance) || maxDistance < 0 || !Number.isFinite(minDistanceGap) || minDistanceGap < 0) return null; return { ...fallback, maxDistance, minDistanceGap }; }
const styles = StyleSheet.create({ title: { color: colors.text, fontSize: 27, fontWeight: '800' }, hint: { color: colors.mutedText, lineHeight: 20 }, error: { color: '#B73636', lineHeight: 20 }, message: { color: colors.primary, lineHeight: 20 }, card: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: 16, padding: spacing.md, gap: spacing.sm }, fullscreenCard: { position: 'absolute', zIndex: 20, left: 0, right: 0, top: 0, bottom: 0, borderRadius: 0 }, cardTitle: { color: colors.text, fontSize: 16, fontWeight: '800' }, toolbar: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 }, counts: { gap: 2 }, previewViewport: { minHeight: 520, position: 'relative', overflow: 'hidden', backgroundColor: '#E8EDF5', touchAction: 'none' as never }, image: { position: 'absolute' }, svg: { position: 'absolute', top: 0, left: 0, pointerEvents: 'none' as never }, samples: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 }, sample: { width: 62, height: 38, borderRadius: 8, borderWidth: 2, borderColor: '#1E2E4D', alignItems: 'center', justifyContent: 'center' }, sampleText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800', textShadowColor: '#000', textShadowRadius: 2 }, warning: { color: '#9A5A00', backgroundColor: '#FFF1D6', padding: 8, borderRadius: 8 }, input: { minWidth: 100, minHeight: 46, borderColor: colors.border, borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, color: colors.text }, review: { backgroundColor: '#F5F7FB', padding: spacing.sm, borderRadius: 12, gap: 6 }, referenceDiagnostics: { gap: 6, padding: spacing.sm, borderRadius: 10, backgroundColor: '#EEF4FF', borderWidth: 1, borderColor: '#B8D0FF' }, referenceDiagnosticRow: { gap: 2, paddingTop: 5, borderTopWidth: 1, borderTopColor: '#D9E6FF' }, referenceList: { gap: 8 }, referenceRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: 8, borderRadius: 10, backgroundColor: '#F7F9FC' }, referenceBody: { minWidth: 180, flex: 1, gap: 2 }, colorDot: { width: 28, height: 28, borderRadius: 14, borderWidth: 1, borderColor: '#1E2E4D' }, pointerMarker: { position: 'absolute', width: 20, height: 20, borderRadius: 10, backgroundColor: 'rgba(46,166,91,.35)', borderWidth: 3, borderColor: '#0F7A32', zIndex: 4, pointerEvents: 'none' as never }, largeSample: { width: 72, height: 48, borderRadius: 10, borderWidth: 1, borderColor: '#1E2E4D' }, cropWrap: { gap: 4 }, cellCrop: { width: 180, overflow: 'hidden', borderRadius: 8, borderWidth: 1, borderColor: '#64748B', position: 'relative', backgroundColor: '#FFFFFF' }, cropImage: { position: 'absolute' }, sampleArea: { position: 'absolute', borderWidth: 2, borderColor: '#22C55E', backgroundColor: 'rgba(34,197,94,.16)', pointerEvents: 'none' as never } });
