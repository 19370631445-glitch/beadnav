import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Image, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import Svg, { G, Path, Polygon } from 'react-native-svg';
import { AppScreen } from '@/components/ui/app-screen';
import { PrimaryButton } from '@/components/ui/primary-button';
import { colors, spacing } from '@/constants/theme';
import { calculateContainLayout } from '@/features/calibration/grid-geometry';
import { addReferenceSample, createExtractionDraft, createReferenceProfile, isDraftReusable, reclassifyDraft, removeReferenceSample, reviewExtractionCell } from '@/features/extraction/extraction-draft-service';
import { classifySample, defaultExtractionThresholds, referenceWarnings, sampleCellInterior, sampleReferenceArea, type PixelReader } from '@/features/extraction/extraction-engine';
import { buildExtractionApplyPlan, type ExtractionApplyMode } from '@/features/extraction/extraction-apply-service';
import { deltaE, rgbToLab } from '@/features/extraction/color-math';
import { runExtractionBatches } from '@/features/extraction/extraction-batch';
import { generateCellsPath, gridCoordinateToCell, indexToCell, mapViewportPointToGrid, type PatternViewport } from '@/features/pattern/cell-geometry';
import { applySlotAssignments } from '@/features/pattern/pattern-map-service';
import { toProjectErrorMessage, useProjects } from '@/features/projects/project-provider';
import type { ColorReferenceProfileV1, ExtractionCellStatus, ExtractionThresholds, PatternExtractionDraftV1, PatternMapV1, PatternProject } from '@/types/pattern';

const BATCH_SIZE = 128;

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
  const { loadPatternMap, resolveProjectImageUri, releaseProjectImageUri, loadColorReferenceProfile, saveColorReferenceProfile, loadExtractionDraft, saveExtractionDraft, loadPatternMapBackup, savePatternMapBackup, savePatternMap } = useProjects();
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
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | ExtractionCellStatus>('all');
  const [slotFilter, setSlotFilter] = useState<number | null>(null);
  const [applyMode, setApplyMode] = useState<ExtractionApplyMode>('fill-empty');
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

  const contain = useMemo(() => project.image && viewportSize.width > 0 ? calculateContainLayout(viewportSize.width, viewportSize.height, project.image.width, project.image.height) : null, [project.image, viewportSize]);
  const viewport = useMemo<PatternViewport | null>(() => contain ? { originX: 0, originY: 0, zoom: 1, panX: 0, panY: 0, containOffsetX: contain.offsetX, containOffsetY: contain.offsetY, displayedImageWidth: contain.displayedImageWidth, displayedImageHeight: contain.displayedImageHeight } : null, [contain]);
  const transform = contain ? `translate(${contain.offsetX} ${contain.offsetY}) scale(${contain.displayedImageWidth} ${contain.displayedImageHeight})` : '';
  const warnings = useMemo(() => map && profile ? referenceWarnings(map.palette, profile, draft?.thresholds ?? defaultExtractionThresholds) : [], [draft?.thresholds, map, profile]);
  const visibleCells = useMemo(() => !draft ? [] : draft.cells.filter((cell) => (statusFilter === 'all' || cell.status === statusFilter) && (slotFilter === null || (cell.review === 'slot' ? cell.reviewPaletteSlot === slotFilter : cell.bestPaletteSlot === slotFilter))), [draft, slotFilter, statusFilter]);
  const confidentPath = useMemo(() => draft && calibration ? generateCellsPath(visibleCells.filter((cell) => cell.status === 'confident').map((cell) => cell.index), draft.rows, draft.columns, calibration) : '', [calibration, draft, visibleCells]);
  const uncertainPath = useMemo(() => draft && calibration ? generateCellsPath(visibleCells.filter((cell) => cell.status === 'uncertain').map((cell) => cell.index), draft.rows, draft.columns, calibration) : '', [calibration, draft, visibleCells]);
  const unassignedPath = useMemo(() => draft && calibration ? generateCellsPath(visibleCells.filter((cell) => cell.status === 'unassigned').map((cell) => cell.index), draft.rows, draft.columns, calibration) : '', [calibration, draft, visibleCells]);
  const selectedCell = selectedIndex === null ? null : draft?.cells[selectedIndex] ?? null;

  const saveProfile = useCallback(async (candidate: ColorReferenceProfileV1) => {
    // 参考色变化会改变分类结果；旧草稿只能留在存储中供失效检查，不能继续在当前界面应用。
    setProfile(candidate); setDraft(null); setSelectedIndex(null);
    await saveColorReferenceProfile(project.id, candidate);
  }, [project.id, saveColorReferenceProfile]);
  const takeReferenceSample = (event: unknown) => {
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
  const scan = async () => {
    if (!map || !profile || !readerRef.current || !project.image || !calibration) return;
    const referenced = map.palette.filter((entry) => (profile.samplesByPaletteSlot[String(entry.slot)] ?? []).length > 0);
    if (!referenced.length) { setMessage('至少为一个色号采集一个图例参考色后才能扫描。'); return; }
    const thresholds = parseThresholds(thresholdText, draft?.thresholds ?? defaultExtractionThresholds); if (!thresholds) { setMessage('距离阈值必须是非负数字。'); return; }
    scanCancelled.current = false; const total = map.rows * map.columns; const cells = new Array(total); const started = Date.now(); setScanState({ active: true, completed: 0, total }); setMessage(null);
    const finished = await runExtractionBatches({ total, batchSize: BATCH_SIZE, isCancelled: () => scanCancelled.current, processBatch: (start, end) => { for (let index = start; index < end; index += 1) { const { row, column } = indexToCell(index, map.columns); cells[index] = { ...classifySample(sampleCellInterior(readerRef.current!, row, column, map.rows, map.columns, calibration), referenced, profile, thresholds), index }; } }, onProgress: (completed) => setScanState({ active: true, completed, total }) });
    if (!finished) { setMessage('扫描已取消，未覆盖现有分析草稿。'); setScanState({ active: false, completed: 0, total: 0 }); return; }
    const candidate = createExtractionDraft(project.id, map, sourceFingerprint(project), profile, thresholds, cells, Date.now() - started);
    try { await saveExtractionDraft(project.id, candidate); setDraft(candidate); setMessage(`扫描完成：${candidate.statistics.confident} 个高置信度结果。`); } catch (error) { setMessage(toProjectErrorMessage(error)); } finally { setScanState({ active: false, completed: 0, total: 0 }); }
  };
  const updateThresholds = async () => { if (!draft || !map || !profile) return; const thresholds = parseThresholds(thresholdText, draft.thresholds); if (!thresholds) { setMessage('距离阈值必须是非负数字。'); return; } const candidate = reclassifyDraft(draft, map, profile, thresholds); setDraft(candidate); await saveExtractionDraft(project.id, candidate); };
  const pickCell = (event: unknown) => {
    if (!viewport || !calibration || !draft) return; const native = (event as { nativeEvent: { clientX?: number; clientY?: number } }).nativeEvent; const target = (event as { currentTarget?: { getBoundingClientRect?: () => { left: number; top: number } } }).currentTarget; const rect = target?.getBoundingClientRect?.(); if (!rect) return;
    const mapping = mapViewportPointToGrid({ x: (native.clientX ?? 0) - rect.left, y: (native.clientY ?? 0) - rect.top }, viewport, calibration); const cell = mapping.coordinate ? gridCoordinateToCell(mapping.coordinate, draft.rows, draft.columns) : null; if (cell) setSelectedIndex(cell.row * draft.columns + cell.column);
  };
  const review = async (slot: number | null) => { if (!draft || selectedIndex === null) return; const candidate = reviewExtractionCell(draft, selectedIndex, slot); setDraft(candidate); await saveExtractionDraft(project.id, candidate); };
  const bulkReviewCluster = () => { if (!draft || !selectedCell?.sampledColor || selectedCell.bestPaletteSlot === null) return; const target = selectedCell.bestPaletteSlot; const matching = draft.cells.filter((cell) => cell.status === 'uncertain' && cell.bestPaletteSlot === target && cell.sampledColor && deltaE(rgbToLab(cell.sampledColor), rgbToLab(selectedCell.sampledColor!)) < 2); Alert.alert('批量审查相近采样？', `将预览并把 ${matching.length} 个与当前样本相近的不确定格指定为该色号。`, [{ text: '取消', style: 'cancel' }, { text: '确认', onPress: () => { const cells = draft.cells.map((cell) => matching.some((item) => item.index === cell.index) ? { ...cell, review: 'slot' as const, reviewPaletteSlot: target } : cell); const candidate = { ...draft, cells, updatedAt: new Date().toISOString() }; setDraft(candidate); void saveExtractionDraft(project.id, candidate).catch((error) => setMessage(toProjectErrorMessage(error))); } }]); };
  const apply = () => {
    if (!map || !draft) return;
    try {
      const plan = buildExtractionApplyPlan(map, draft, applyMode);
      Alert.alert('应用自动提取结果？', `将写入 ${plan.changedIndices.length} 格；保留 ${plan.preservedIndices.length} 格；不确定/未识别或无效结果 ${plan.skippedIndices.length} 格。仅实际改变 slot 的完成进度会被清除。`, [{ text: '取消', style: 'cancel' }, { text: '创建快照并应用', onPress: () => void applyConfirmed(plan.assignments) }]);
    } catch (error) { setMessage(toProjectErrorMessage(error)); }
  };
  const applyConfirmed = async (assignments: ReadonlyMap<number, number>) => {
    if (!map) return;
    try { const result = applySlotAssignments(map, assignments); if (!result.operation) { setMessage('没有需要写入的格子。'); return; } await savePatternMapBackup(project.id, { version: 1, projectId: project.id, previousMap: map, replacedMapUpdatedAt: result.map.updatedAt, createdAt: new Date().toISOString() }); await savePatternMap(project.id, result.map); setMap(result.map); setBackupAvailable(true); setMessage(`已原子写入 ${result.operation.changedCells.length} 格，可在此页恢复上一次自动应用。`); } catch (error) { setMessage(`应用失败，原 PatternMap 未被替换：${toProjectErrorMessage(error)}`); }
  };
  const restoreBackup = async () => { const backup = await loadPatternMapBackup(project.id); if (!backup || !map) return; if (backup.replacedMapUpdatedAt !== map.updatedAt) { setMessage('PatternMap 在自动应用后又被修改，不能安全恢复旧快照。'); return; } try { await savePatternMap(project.id, backup.previousMap); setMap(backup.previousMap); setMessage('已恢复自动应用前的 PatternMap 快照。'); } catch (error) { setMessage(toProjectErrorMessage(error)); } };

  if (message && !map) return <AppScreen><Text style={styles.title}>自动提取</Text><Text style={styles.error}>{message}</Text><PrimaryButton label="返回项目详情" variant="secondary" onPress={() => router.back()} /></AppScreen>;
  if (!map || !profile || !imageUri || !calibration) return <AppScreen><Text style={styles.title}>自动提取</Text><Text style={styles.hint}>正在读取本地图纸和分析数据…</Text></AppScreen>;
  const samplesForSlot = (slot: number) => profile.samplesByPaletteSlot[String(slot)] ?? [];
  return <AppScreen>
    <Text style={styles.title}>自动提取</Text><Text style={styles.hint}>图例参考色绑定稳定 slot。自动结果只进入草稿，确认后才会写入 PatternMap。</Text>
    <View style={styles.card}><Text style={styles.cardTitle}>1. 图例参考色</Text><Text style={styles.hint}>先点选色号，再点击图例中的纯色区域；每次读取 {profile.samplingRadius * 2 + 1} × {profile.samplingRadius * 2 + 1} 像素并取中位数。</Text><View style={styles.toolbar}>{map.palette.map((entry) => <PrimaryButton key={entry.slot} label={`${selectedSampleSlot === entry.slot ? '✓ ' : ''}${entry.code} (${samplesForSlot(entry.slot).length})`} variant={selectedSampleSlot === entry.slot ? 'primary' : 'secondary'} onPress={() => setSelectedSampleSlot(entry.slot)} />)}</View><View style={styles.previewViewport} onLayout={(event) => setViewportSize({ width: event.nativeEvent.layout.width, height: event.nativeEvent.layout.height })} {...({ onPointerDown: takeReferenceSample } as object)}>{contain ? <Image source={{ uri: imageUri }} resizeMode="contain" style={[styles.image, { left: contain.offsetX, top: contain.offsetY, width: contain.displayedImageWidth, height: contain.displayedImageHeight }]} /> : null}</View><View style={styles.samples}>{map.palette.map((entry) => samplesForSlot(entry.slot).map((sample, index) => <Pressable key={`${entry.slot}-${index}`} onPress={() => void saveProfile(removeReferenceSample(profile, entry.slot, index)).catch((error) => setMessage(toProjectErrorMessage(error)))} style={[styles.sample, { backgroundColor: `rgb(${sample.color.r},${sample.color.g},${sample.color.b})` }]}><Text style={styles.sampleText}>{entry.code} ×</Text></Pressable>))}</View>{warnings.map((warning) => <Text key={warning} style={styles.warning}>{warning}</Text>)}</View>
    <View style={styles.card}><Text style={styles.cardTitle}>2. 扫描与阈值</Text><View style={styles.toolbar}><TextInput value={thresholdText.maxDistance} onChangeText={(value) => setThresholdText((current) => ({ ...current, maxDistance: value }))} keyboardType="decimal-pad" style={styles.input} placeholder="最大 ΔE" /><TextInput value={thresholdText.minGap} onChangeText={(value) => setThresholdText((current) => ({ ...current, minGap: value }))} keyboardType="decimal-pad" style={styles.input} placeholder="最小差距" /><PrimaryButton label="重新预览" variant="secondary" onPress={() => void updateThresholds().catch((error) => setMessage(toProjectErrorMessage(error)))} disabled={!draft} /></View><PrimaryButton label={scanState.active ? `正在扫描 ${scanState.completed}/${scanState.total}` : readerReady ? '开始扫描 104×104 图纸' : '正在读取图片像素…'} onPress={() => void scan()} disabled={!readerReady || scanState.active} />{scanState.active ? <PrimaryButton label="取消扫描" variant="secondary" onPress={() => { scanCancelled.current = true; }} /> : null}</View>
    {draft ? <View style={styles.card}><Text style={styles.cardTitle}>3. 预览与人工审查</Text><Text style={styles.hint}>高置信度 {draft.statistics.confident} · 不确定 {draft.statistics.uncertain} · 未识别 {draft.statistics.unassigned} · 耗时 {(draft.statistics.elapsedMs / 1000).toFixed(2)} 秒。</Text><View style={styles.counts}>{map.palette.map((entry) => { const found = draft.statistics.byPaletteSlot[String(entry.slot)] ?? 0; const difference = entry.expectedCount === null ? null : found - entry.expectedCount; return <Text key={entry.slot} style={styles.hint}>{entry.code}：识别 {found}{entry.expectedCount === null ? '' : ` · 预计 ${entry.expectedCount} · 差异 ${difference! >= 0 ? '+' : ''}${difference}`}</Text>; })}</View><View style={styles.toolbar}><PrimaryButton label={statusFilter === 'all' ? '全部 ✓' : '全部'} variant="secondary" onPress={() => setStatusFilter('all')} /><PrimaryButton label={statusFilter === 'confident' ? '高置信 ✓' : '高置信'} variant="secondary" onPress={() => setStatusFilter('confident')} /><PrimaryButton label={statusFilter === 'uncertain' ? '不确定 ✓' : '不确定'} variant="secondary" onPress={() => setStatusFilter('uncertain')} /><PrimaryButton label={statusFilter === 'unassigned' ? '未识别 ✓' : '未识别'} variant="secondary" onPress={() => setStatusFilter('unassigned')} /></View><View style={styles.toolbar}><PrimaryButton label={slotFilter === null ? '所有色号' : '清除色号筛选'} variant="secondary" onPress={() => setSlotFilter(null)} />{map.palette.map((entry) => <PrimaryButton key={entry.slot} label={entry.code} variant={slotFilter === entry.slot ? 'primary' : 'secondary'} onPress={() => setSlotFilter(entry.slot)} />)}</View><View style={styles.previewViewport} {...({ onPointerDown: pickCell } as object)}>{contain ? <><Image source={{ uri: imageUri }} resizeMode="contain" style={[styles.image, { left: contain.offsetX, top: contain.offsetY, width: contain.displayedImageWidth, height: contain.displayedImageHeight }]} /><Svg width={viewportSize.width} height={viewportSize.height} style={styles.svg} pointerEvents="none"><G transform={transform}><Path d={confidentPath} fill="rgba(46,166,91,.42)" /><Path d={uncertainPath} fill="rgba(244,165,44,.55)" /><Path d={unassignedPath} fill="rgba(212,71,71,.45)" />{selectedIndex !== null ? <Path d={generateCellsPath([selectedIndex], draft.rows, draft.columns, calibration)} fill="none" stroke="#102A5B" strokeWidth={.006} /> : null}<Polygon points={[calibration.topLeft, calibration.topRight, calibration.bottomRight, calibration.bottomLeft].map((point) => `${point.x},${point.y}`).join(' ')} fill="none" stroke="#FFFFFF" strokeWidth={.004} /></G></Svg></> : null}</View>{selectedCell ? <View style={styles.review}><Text style={styles.cardTitle}>第 {indexToCell(selectedCell.index, draft.columns).row + 1} 行，第 {indexToCell(selectedCell.index, draft.columns).column + 1} 列</Text><Text style={styles.hint}>最佳：{map.palette.find((entry) => entry.slot === selectedCell.bestPaletteSlot)?.code ?? '无'} ΔE {selectedCell.bestDistance?.toFixed(2) ?? '—'}；第二：{map.palette.find((entry) => entry.slot === selectedCell.secondPaletteSlot)?.code ?? '无'} ΔE {selectedCell.secondDistance?.toFixed(2) ?? '—'}；状态：{selectedCell.status}</Text><View style={styles.toolbar}>{map.palette.map((entry) => <PrimaryButton key={entry.slot} label={`改为 ${entry.code}`} variant="secondary" onPress={() => void review(entry.slot).catch((error) => setMessage(toProjectErrorMessage(error)))} />)}<PrimaryButton label="标为未识别" variant="secondary" onPress={() => void review(null).catch((error) => setMessage(toProjectErrorMessage(error)))} /></View><PrimaryButton label="批量审查相近不确定格" variant="secondary" onPress={bulkReviewCluster} disabled={selectedCell.bestPaletteSlot === null} /></View> : null}</View> : null}
    {draft ? <View style={styles.card}><Text style={styles.cardTitle}>4. 应用到 PatternMap</Text><Text style={styles.hint}>不确定和未识别格默认不覆盖。应用前会创建一份可恢复快照。</Text><View style={styles.toolbar}><PrimaryButton label={applyMode === 'fill-empty' ? '仅填未标注 ✓' : '仅填未标注'} variant="secondary" onPress={() => setApplyMode('fill-empty')} /><PrimaryButton label={applyMode === 'overwrite-confident' ? '覆盖高置信 ✓' : '覆盖高置信'} variant="secondary" onPress={() => setApplyMode('overwrite-confident')} /></View><PrimaryButton label="查看摘要并应用结果" onPress={apply} />{backupAvailable ? <PrimaryButton label="恢复上一次自动应用" variant="secondary" onPress={() => void restoreBackup().catch((error) => setMessage(toProjectErrorMessage(error)))} /> : null}</View> : null}
    {message ? <Text accessibilityRole="alert" style={styles.message}>{message}</Text> : null}<PrimaryButton label="返回项目详情" variant="secondary" onPress={() => router.back()} />
  </AppScreen>;
}

function sourceFingerprint(project: PatternProject): string { const image = project.image!; return `${image.storageKey}|${image.fileSize}|${image.width}x${image.height}|${image.importedAt}`; }
function parseThresholds(text: { maxDistance: string; minGap: string }, fallback: ExtractionThresholds): ExtractionThresholds | null { const maxDistance = Number(text.maxDistance), minDistanceGap = Number(text.minGap); if (!Number.isFinite(maxDistance) || maxDistance < 0 || !Number.isFinite(minDistanceGap) || minDistanceGap < 0) return null; return { ...fallback, maxDistance, minDistanceGap }; }
const styles = StyleSheet.create({ title: { color: colors.text, fontSize: 27, fontWeight: '800' }, hint: { color: colors.mutedText, lineHeight: 20 }, error: { color: '#B73636', lineHeight: 20 }, message: { color: colors.primary, lineHeight: 20 }, card: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: 16, padding: spacing.md, gap: spacing.sm }, cardTitle: { color: colors.text, fontSize: 16, fontWeight: '800' }, toolbar: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 }, counts: { gap: 2 }, previewViewport: { height: 480, position: 'relative', overflow: 'hidden', backgroundColor: '#E8EDF5', touchAction: 'none' as never }, image: { position: 'absolute' }, svg: { position: 'absolute', top: 0, left: 0, pointerEvents: 'none' as never }, samples: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 }, sample: { width: 62, height: 38, borderRadius: 8, borderWidth: 2, borderColor: '#1E2E4D', alignItems: 'center', justifyContent: 'center' }, sampleText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800', textShadowColor: '#000', textShadowRadius: 2 }, warning: { color: '#9A5A00', backgroundColor: '#FFF1D6', padding: 8, borderRadius: 8 }, input: { minWidth: 100, minHeight: 46, borderColor: colors.border, borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, color: colors.text }, review: { backgroundColor: '#F5F7FB', padding: spacing.sm, borderRadius: 12, gap: 6 } });
