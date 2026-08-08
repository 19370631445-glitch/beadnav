import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Image, Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import Svg, { Polygon, Rect, Text as SvgText } from 'react-native-svg';
import { AppScreen } from '@/components/ui/app-screen';
import { PrimaryButton } from '@/components/ui/primary-button';
import { colors, spacing } from '@/constants/theme';
import { calculateContainLayout } from '@/features/calibration/grid-geometry';
import { createReadablePngCrop, createTextPreviewBundle, type ReadablePngCrop, type TextPreviewBundle } from '@/features/extraction/legend-crop';
import { detectLegendSwatchesWithDiagnostics, normalizeLegendBounds, sampleLegendSwatch } from '@/features/extraction/legend-detection';
import { moveLegendBoundsCorner, normalizedBoundsToSourcePixelRect, normalizedBoundsToViewportCorners, normalizedImagePointToViewport, viewportPointToNormalizedImage, type LegendViewportTransform } from '@/features/extraction/legend-geometry';
import { applyLegendReferences, createLegendDraft, markLegendDetectionReviewed, paletteUpdatedAt, updateLegendMapping } from '@/features/extraction/legend-draft-service';
import { buildLegendReferenceWritePlan, confirmedSlot, type LegendReferenceWritePlan } from '@/features/extraction/legend-reference-write-service';
import { imageFingerprint, rawReferenceProfileSummary } from '@/features/extraction/reference-profile-service';
import { createLegendOcrWorker, recognizeLegendText, type LegendOcrWorkerSession } from '@/features/extraction/legend-ocr-engine';
import { associateLegendOcr } from '@/features/extraction/legend-ocr';
import { canRunLegendOcr, deriveLegendTextBounds, movePreviewIndex, type TextPreviewVariant } from '@/features/extraction/legend-text-layout';
import { createOcrStartPlan, shouldStopForFailures, type LegendOcrPhase } from '@/features/extraction/legend-ocr-runner';
import type { PixelReader } from '@/features/extraction/extraction-engine';
import { toProjectErrorMessage, useProjects } from '@/features/projects/project-provider';
import type { ColorReferenceProfileV1, GridPoint, LegendDetectionDraftV1, LegendOcrCandidate, LegendSwatchCandidate, NormalizedRect, PaletteEntry, PatternMapV1, PatternProject, RgbColor } from '@/types/pattern';

type CornerName = 'topLeft' | 'topRight' | 'bottomRight' | 'bottomLeft';
type DragTarget = CornerName | 'pan' | null;
interface OcrUiState { phase: LegendOcrPhase; clickReceivedAt: string | null; disabledReason: string | null; current: number; total: number; currentCandidateNumber: number | null; imageWidth: number | null; imageHeight: number | null; imageBytes: number | null; progress: number; succeeded: number; failed: number; skipped: number; workerExists: boolean; lastEarlyReturn: string | null; lastError: string | null; domHit: string | null; }
const INITIAL_OCR_STATE: OcrUiState = { phase: 'idle', clickReceivedAt: null, disabledReason: null, current: 0, total: 0, currentCandidateNumber: null, imageWidth: null, imageHeight: null, imageBytes: null, progress: 0, succeeded: 0, failed: 0, skipped: 0, workerExists: false, lastEarlyReturn: null, lastError: null, domHit: null };
const DEFAULT_BOUNDS: NormalizedRect = { x: .55, y: .58, width: .4, height: .36 };
const HANDLE_SIZE = 32;

export default function LegendScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { projects } = useProjects();
  const project = projects.find((item) => item.id === id);
  if (!project) return <AppScreen><Text style={styles.error}>找不到这个项目。</Text></AppScreen>;
  if (Platform.OS !== 'web') return <AppScreen><Text style={styles.title}>图例自动检测</Text><Text style={styles.hint}>当前设备暂不支持本地 Canvas 与 OCR。请在 Web 浏览器中打开项目后使用。</Text></AppScreen>;
  return <LegendEditor project={project} />;
}

function LegendEditor({ project }: { project: PatternProject }) {
  const router = useRouter();
  const { loadPatternMap, resolveProjectImageUri, releaseProjectImageUri, loadLegendDraft, saveLegendDraft, loadColorReferenceProfile, saveColorReferenceProfile, loadColorReferenceProfileBackup, saveColorReferenceProfileBackup } = useProjects();
  const [map, setMap] = useState<PatternMapV1 | null>(null);
  const [imageUri, setImageUri] = useState<string | null>(null);
  const [reader, setReader] = useState<PixelReader | null>(null);
  const [draft, setDraft] = useState<LegendDetectionDraftV1 | null>(null);
  const [referenceProfile, setReferenceProfile] = useState<ColorReferenceProfileV1 | null>(null);
  const [referenceWriteState, setReferenceWriteState] = useState<'idle' | 'validating' | 'summary' | 'writing' | 'success' | 'failed'>('idle');
  const [referenceWritePlan, setReferenceWritePlan] = useState<LegendReferenceWritePlan | null>(null);
  const [lastReferenceWrite, setLastReferenceWrite] = useState<string | null>(null);
  const [bounds, setBounds] = useState(DEFAULT_BOUNDS);
  const [message, setMessage] = useState<string | null>(null);
  const [writtenReferenceCount, setWrittenReferenceCount] = useState<number | null>(null);
  const [viewport, setViewport] = useState({ width: 0, height: 460 });
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [drag, setDrag] = useState<DragTarget>(null);
  const [scanCrop, setScanCrop] = useState<ReadablePngCrop | null>(null);
  const [scanCropKey, setScanCropKey] = useState<string | null>(null);
  const [scanCropError, setScanCropError] = useState<string | null>(null);
  const [scanCropErrorKey, setScanCropErrorKey] = useState<string | null>(null);
  const [textCrops, setTextCrops] = useState<Record<string, ReadablePngCrop>>({});
  const [textPreviewBundles, setTextPreviewBundles] = useState<Record<string, TextPreviewBundle>>({});
  const [textPreviewsReviewed, setTextPreviewsReviewed] = useState(false);
  const [textPreviewDraftUpdatedAt, setTextPreviewDraftUpdatedAt] = useState<string | null>(null);
  const [previewFilter, setPreviewFilter] = useState<'all' | 'light' | 'grid' | 'ocr-error' | 'unconfirmed'>('all');
  const [previewModal, setPreviewModal] = useState<{ swatchId: string; variant: TextPreviewVariant; zoom: number } | null>(null);
  const [swatchCrops, setSwatchCrops] = useState<Record<string, ReadablePngCrop>>({});
  const [colorSampleCrops, setColorSampleCrops] = useState<Record<string, ReadablePngCrop>>({});
  const [selectedSwatchId, setSelectedSwatchId] = useState<string | null>(null);
  const [progress, setProgress] = useState({ active: false, current: 0, total: 0, label: '' });
  const [ocrState, setOcrState] = useState<OcrUiState>(INITIAL_OCR_STATE);
  const [manualSlot, setManualSlot] = useState<number | null>(null);
  const [manualMode, setManualMode] = useState(false);
  const [manualCardStart, setManualCardStart] = useState<GridPoint | null>(null);
  const [manualCardEnd, setManualCardEnd] = useState<GridPoint | null>(null);
  const [backupAvailable, setBackupAvailable] = useState(false);
  const [debugOpen, setDebugOpen] = useState(__DEV__);
  const [debug, setDebug] = useState<Record<string, string>>({ last: '等待图例区域。' });
  const viewportRef = useRef<View | null>(null);
  const [dragStart, setDragStart] = useState<{ viewport: GridPoint; pan: GridPoint } | null>(null);
  const manualIdRef = useRef(0);
  const cancelled = useRef(false);
  const ocrWorkerRef = useRef<LegendOcrWorkerSession | null>(null);
  const draftRevisionRef = useRef<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => { draftRevisionRef.current = draft?.updatedAt ?? null; }, [draft?.updatedAt]);
  useEffect(() => () => { mountedRef.current = false; const worker = ocrWorkerRef.current; ocrWorkerRef.current = null; if (worker) void worker.terminate().catch(() => undefined); }, []);
  useEffect(() => {
    const element = viewportRef.current as unknown as HTMLElement | null;
    if (Platform.OS !== 'web' || !element?.addEventListener) return undefined;
    const onWheel = (event: WheelEvent) => { event.preventDefault(); event.stopPropagation(); setZoom((value) => Math.max(1, Math.min(3, value + (event.deltaY < 0 ? .15 : -.15)))); };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [viewport.width]);

  // 与自动提取页使用同一指纹函数；写入的 legend-auto 样本才能在扫描页通过有效性校验。
  const fingerprint = useMemo(() => imageFingerprint(project) ?? '', [project]);
  const contain = useMemo(() => project.image && viewport.width > 0 ? calculateContainLayout(viewport.width, viewport.height, project.image.width, project.image.height) : null, [project.image, viewport]);
  const frame = useMemo(() => normalizeLegendBounds(bounds), [bounds]);
  const transform = useMemo<LegendViewportTransform | null>(() => contain ? { contain, zoom, panX: pan.x, panY: pan.y } : null, [contain, pan, zoom]);
  const framePoints = useMemo(() => transform ? normalizedBoundsToViewportCorners(frame, transform) : null, [frame, transform]);
  const sourceCropRect = useMemo(() => reader ? normalizedBoundsToSourcePixelRect(frame, reader.width, reader.height) : null, [frame, reader]);
  const sourceCropKey = sourceCropRect ? `${sourceCropRect.x}:${sourceCropRect.y}:${sourceCropRect.width}:${sourceCropRect.height}` : null;
  const currentScanCrop = scanCropKey === sourceCropKey ? scanCrop : null;
  const currentScanCropError = scanCropErrorKey === sourceCropKey ? scanCropError : null;
  const colorsBySwatch = useMemo<Record<string, RgbColor>>(() => {
    if (!reader || !draft) return {};
    return Object.fromEntries(draft.detectedSwatches.flatMap((swatch) => {
      const color = sampleLegendSwatch(reader, swatch.colorSampleBounds ?? swatch.bounds);
      return color ? [[swatch.id, color]] : [];
    }));
  }, [draft, reader]);
  const writableReferencePlan = useMemo(() => draft && map ? buildLegendReferenceWritePlan(draft, map.palette, colorsBySwatch, referenceProfile) : null, [colorsBySwatch, draft, map, referenceProfile]);

  useEffect(() => {
    let active = true; let resolved: string | null = null;
    const load = async () => {
      if (!project.image) throw new Error('请先导入图纸。');
      const [nextMap, uri, storedDraft, storedProfile, backup] = await Promise.all([loadPatternMap(project), resolveProjectImageUri(project.image.storageKey), loadLegendDraft(project.id), loadColorReferenceProfile(project.id), loadColorReferenceProfileBackup(project.id)]);
      if (!nextMap?.palette.length) throw new Error('请先在“标注色号”中添加需要识别的色号。');
      if (!uri) throw new Error('本地图纸已丢失，请重新导入。');
      if (!active) return;
      resolved = uri; setMap(nextMap); setImageUri(uri); setReferenceProfile(storedProfile); setBackupAvailable(Boolean(backup));
      if (storedDraft && storedDraft.sourceImageFingerprint === fingerprint && storedDraft.paletteUpdatedAt === paletteUpdatedAt(nextMap.palette)) { setDraft(storedDraft); setBounds(storedDraft.legendBounds); }
    };
    void load().catch((error) => active && setMessage(toProjectErrorMessage(error)));
    return () => { active = false; if (resolved) releaseProjectImageUri(resolved); };
  }, [fingerprint, loadColorReferenceProfile, loadColorReferenceProfileBackup, loadLegendDraft, loadPatternMap, project, releaseProjectImageUri, resolveProjectImageUri]);

  useEffect(() => {
    if (!imageUri || !project.image) return;
    let disposed = false;
    const image = new globalThis.Image();
    image.onload = () => {
      if (disposed) return;
      try {
        const canvas = document.createElement('canvas'); canvas.width = project.image!.width; canvas.height = project.image!.height;
        const context = canvas.getContext('2d', { willReadFrequently: true }); if (!context) throw new Error('浏览器无法创建 Canvas。');
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
        setReader({ width: canvas.width, height: canvas.height, read: (x, y) => x < 0 || y < 0 || x >= canvas.width || y >= canvas.height ? null : { r: pixels[(y * canvas.width + x) * 4], g: pixels[(y * canvas.width + x) * 4 + 1], b: pixels[(y * canvas.width + x) * 4 + 2], a: pixels[(y * canvas.width + x) * 4 + 3] } });
      } catch (error) { setMessage(`无法读取图像像素：${toProjectErrorMessage(error)}`); }
    };
    image.onerror = () => setMessage('图纸无法解码，请重新导入 PNG 或 JPEG。'); image.src = imageUri;
    return () => { disposed = true; setReader(null); };
  }, [imageUri, project.image]);

  /** 图例总裁图与 OCR 输入由同一个独立 Canvas 生成，防止预览与真实输入不一致。 */
  useEffect(() => {
    let active = true;
    if (!reader || !sourceCropRect) return;
    const key = `${sourceCropRect.x}:${sourceCropRect.y}:${sourceCropRect.width}:${sourceCropRect.height}`;
    void createReadablePngCrop(reader, sourceCropRect).then((crop) => { if (active) { setScanCrop(crop); setScanCropKey(key); setScanCropError(null); setScanCropErrorKey(null); } }).catch((error) => { if (active) { setScanCropError(toProjectErrorMessage(error)); setScanCropErrorKey(key); } });
    return () => { active = false; };
  }, [reader, sourceCropRect]);

  const updateFrame = useCallback((next: NormalizedRect) => {
    setBounds(normalizeLegendBounds(next)); setDraft(null); setTextCrops({}); setSwatchCrops({}); setColorSampleCrops({}); setSelectedSwatchId(null); setMessage('图例范围已调整。请先核对新的 PNG 裁图预览，再重新检测色块。');
  }, []);
  const localPoint = useCallback((event: unknown): GridPoint | null => {
    const native = (event as { nativeEvent?: { clientX?: number; clientY?: number } }).nativeEvent;
    const element = viewportRef.current as unknown as { getBoundingClientRect?: () => { left: number; top: number; width: number; height: number } } | null;
    const rect = element?.getBoundingClientRect?.();
    const clientX = native?.clientX; const clientY = native?.clientY;
    if (!rect || clientX === undefined || clientY === undefined) { setDebug((old) => ({ ...old, last: '没有收到可用的 clientX / clientY。' })); return null; }
    const point = { x: clientX - rect.left, y: clientY - rect.top };
    setDebug((old) => ({ ...old, client: `${clientX.toFixed(1)}, ${clientY.toFixed(1)}`, viewportRect: `${rect.left.toFixed(1)}, ${rect.top.toFixed(1)}, ${rect.width.toFixed(1)}×${rect.height.toFixed(1)}`, local: `${point.x.toFixed(1)}, ${point.y.toFixed(1)}` }));
    return point;
  }, []);
  const pointerToImage = useCallback((event: unknown) => {
    const point = localPoint(event); if (!point || !transform) return null;
    const normalized = viewportPointToNormalizedImage(point, transform);
    setDebug((old) => ({ ...old, normalized: normalized ? `${normalized.x.toFixed(4)}, ${normalized.y.toFixed(4)}` : '图片外' }));
    return normalized;
  }, [localPoint, transform]);
  const beginDrag = (event: unknown, target: DragTarget) => {
    const point = localPoint(event); if (!point) return;
    const targetElement = (event as { currentTarget?: { setPointerCapture?: (id: number) => void } }).currentTarget;
    const native = (event as { nativeEvent?: { pointerId?: number } }).nativeEvent;
    if (native?.pointerId !== undefined) targetElement?.setPointerCapture?.(native.pointerId);
    setDragStart({ viewport: point, pan }); setDrag(target); setDebug((old) => ({ ...old, draggedHandle: target ?? '无', last: `开始拖动 ${target ?? '无'}` }));
  };
  const moveDrag = (event: unknown) => {
    if (manualCardStart) { const point = pointerToImage(event); if (point) setManualCardEnd(point); return; }
    if (!drag || !dragStart) return;
    const point = localPoint(event); if (!point) return;
    if (drag === 'pan') { setPan({ x: dragStart.pan.x + point.x - dragStart.viewport.x, y: dragStart.pan.y + point.y - dragStart.viewport.y }); return; }
    const normalized = pointerToImage(event); if (!normalized) return;
    updateFrame(moveLegendBoundsCorner(frame, drag, normalized));
  };
  const endDrag = (event?: unknown) => {
    if (manualCardStart) { const end = event ? pointerToImage(event) : manualCardEnd; if (end) void addManualSwatch(manualCardStart, end); else { setManualCardStart(null); setManualCardEnd(null); } return; }
    setDrag(null); setDragStart(null);
  };
  const handleCanvasDown = (event: unknown) => {
    if (manualMode) { startManualCard(event); return; }
    if (zoom > 1) beginDrag(event, 'pan');
  };
  const startManualCard = (event: unknown) => {
    const point = pointerToImage(event); if (!point) { setMessage('手工补充的起点不在图纸实际显示区域内。'); return; }
    setManualCardStart(point); setManualCardEnd(point); setMessage('请拖到完整图例卡片的对角，再松开鼠标或手指。');
  };
  const addManualSwatch = async (start: GridPoint, end: GridPoint) => {
    if (!manualSlot || !reader || !map) return;
    const size = .035; const swatchBounds = normalizeLegendBounds({ x: Math.min(start.x, end.x), y: Math.min(start.y, end.y), width: Math.max(size, Math.abs(end.x - start.x)), height: Math.max(size, Math.abs(end.y - start.y)) });
    manualIdRef.current += 1;
    const swatch = { id: `manual-${project.id}-${manualIdRef.current}`, bounds: swatchBounds, cardBounds: swatchBounds, colorSampleBounds: swatchBounds, source: 'manual' as const, reason: 'manual-card-bounds', center: { x: swatchBounds.x + swatchBounds.width / 2, y: swatchBounds.y + swatchBounds.height / 2 }, medianColor: sampleLegendSwatch(reader, swatchBounds) ?? { r: 0, g: 0, b: 0 }, pixelVariance: 0, area: swatchBounds.width * reader.width * swatchBounds.height * reader.height, detectionConfidence: 1 };
    const next = draft ? { ...draft, detectedSwatches: [...draft.detectedSwatches, swatch], detectionReviewedAt: null, confirmedMappings: [...draft.confirmedMappings, { swatchId: swatch.id, paletteSlot: manualSlot, state: 'confirmed' as const, sampleMode: 'append' as const, confirmedAt: new Date().toISOString() }], updatedAt: new Date().toISOString() } : createLegendDraft(project.id, fingerprint, paletteUpdatedAt(map.palette), frame, [swatch], []);
    setDraft(next); setTextCrops({}); setSwatchCrops({}); setColorSampleCrops({}); setSelectedSwatchId(swatch.id); setManualMode(false); setManualCardStart(null); setManualCardEnd(null); await saveLegendDraft(project.id, next); void prepareSwatchCrops(next.detectedSwatches);
  };
  const ocrBoundsFor = (swatch: NormalizedRect): NormalizedRect => deriveLegendTextBounds(swatch).ocrBounds;
  const detectSwatches = async () => {
    if (!reader || !map || !currentScanCrop || currentScanCropError) { setMessage(currentScanCropError ?? '请等待并确认图例 PNG 裁图有效。'); return; }
    cancelled.current = false; setProgress({ active: true, current: 0, total: 1, label: '正在检测图例色块（尚未 OCR）' }); setMessage(null);
    try {
      const detection = detectLegendSwatchesWithDiagnostics(reader, frame);
      const swatches = detection.swatches;
      if (cancelled.current) return;
      const pending = swatches.map((swatch) => associateLegendOcr(swatch.id, '', 0, map.palette, swatch.codeBounds ?? ocrBoundsFor(swatch.cardBounds ?? swatch.bounds), 'pending', null));
      const next = createLegendDraft(project.id, fingerprint, paletteUpdatedAt(map.palette), frame, swatches, pending, new Date().toISOString(), detection.filteredCandidates);
      await saveLegendDraft(project.id, next); setDraft(next); setSelectedSwatchId(swatches[0]?.id ?? null); setTextCrops({}); setSwatchCrops({}); setColorSampleCrops({}); void prepareSwatchCrops(swatches); setMessage(`检测到 ${swatches.length} 个候选卡片：直接检测 ${detection.directCount} 个，网格推断 ${detection.gridInferredCount} 个；另有 ${detection.filteredCandidates.length} 个过滤诊断项。请先逐项审查并确认检测框。`);
    } catch (error) { setMessage(toProjectErrorMessage(error)); } finally { setProgress({ active: false, current: 0, total: 0, label: '' }); }
  };
  const prepareSwatchCrops = async (swatches: LegendSwatchCandidate[]) => {
    if (!reader) return;
    const next: Record<string, ReadablePngCrop> = {}; const samples: Record<string, ReadablePngCrop> = {};
    for (const swatch of swatches) {
      try { next[swatch.id] = await createReadablePngCrop(reader, normalizedBoundsToSourcePixelRect(swatch.cardBounds ?? swatch.bounds, reader.width, reader.height)); if (swatch.colorSampleBounds) samples[swatch.id] = await createReadablePngCrop(reader, normalizedBoundsToSourcePixelRect(swatch.colorSampleBounds, reader.width, reader.height)); } catch { /* 缩略图错误不影响候选审查。 */ }
    }
    setSwatchCrops(next); setColorSampleCrops(samples);
  };
  const prepareTextCrops = async () => {
    if (!reader || !draft) return;
    const prepared: Record<string, ReadablePngCrop> = {};
    setProgress({ active: true, current: 0, total: draft.detectedSwatches.length, label: '正在生成 OCR 文字裁图预览' });
    try {
      for (let index = 0; index < draft.detectedSwatches.length; index += 1) {
        if (cancelled.current) return;
        const swatch = draft.detectedSwatches[index]; const candidate = draft.ocrCandidates.find((item) => item.swatchId === swatch.id); const cropBounds = candidate?.ocrBounds ?? ocrBoundsFor(swatch.cardBounds ?? swatch.bounds);
        prepared[swatch.id] = await createReadablePngCrop(reader, normalizedBoundsToSourcePixelRect(cropBounds, reader.width, reader.height));
        setProgress({ active: true, current: index + 1, total: draft.detectedSwatches.length, label: '正在生成 OCR 文字裁图预览' });
      }
      setTextCrops(prepared); setMessage(`已生成 ${Object.keys(prepared).length} 个独立 PNG 文字裁图；请在候选列表检查后再运行 OCR。`);
    } catch (error) { setMessage(`文字裁图不可读：${toProjectErrorMessage(error)}`); } finally { setProgress({ active: false, current: 0, total: 0, label: '' }); }
  };
  const prepareTextPreviewBundles = async () => {
    if (!reader || !draft) return;
    const bundles: Record<string, TextPreviewBundle> = {};
    const nextCandidates: LegendOcrCandidate[] = [];
    setTextPreviewsReviewed(false);
    setProgress({ active: true, current: 0, total: draft.detectedSwatches.length, label: '正在从原图像素生成放大文字预览' });
    try {
      for (let index = 0; index < draft.detectedSwatches.length; index += 1) {
        if (cancelled.current) return;
        const swatch = draft.detectedSwatches[index]; const previous = draft.ocrCandidates.find((item) => item.swatchId === swatch.id);
        const cropBounds = swatch.codeBounds ?? previous?.ocrBounds ?? ocrBoundsFor(swatch.cardBounds ?? swatch.bounds);
        try {
          bundles[swatch.id] = await createTextPreviewBundle(reader, normalizedBoundsToSourcePixelRect(cropBounds, reader.width, reader.height));
          nextCandidates.push({ ...(previous ?? associateLegendOcr(swatch.id, '', 0, map?.palette ?? [], cropBounds, 'pending')), ocrBounds: cropBounds, previewStatus: 'valid', previewError: null, ocrInputVariant: 'binary' });
        } catch (error) {
          nextCandidates.push({ ...(previous ?? associateLegendOcr(swatch.id, '', 0, map?.palette ?? [], cropBounds, 'pending')), ocrBounds: cropBounds, previewStatus: 'preview-invalid', previewError: toProjectErrorMessage(error), ocrInputVariant: undefined });
        }
        setProgress({ active: true, current: index + 1, total: draft.detectedSwatches.length, label: '正在从原图像素生成放大文字预览' });
      }
      const nextDraft = { ...draft, ocrCandidates: nextCandidates, updatedAt: new Date().toISOString() };
      setTextPreviewBundles(bundles); setTextCrops(Object.fromEntries(Object.entries(bundles).map(([id, bundle]) => [id, bundle.source]))); setTextPreviewDraftUpdatedAt(nextDraft.updatedAt); setDraft(nextDraft); await saveLegendDraft(project.id, nextDraft);
      setMessage(`已从原图像素生成 ${Object.keys(bundles).length}/${draft.detectedSwatches.length} 组文字 PNG。请先查看放大图，再确认裁图清晰。`);
    } catch (error) { setMessage(`文字裁图不可读：${toProjectErrorMessage(error)}`); } finally { setProgress({ active: false, current: 0, total: 0, label: '' }); }
  };
  const startOcrWithDiagnostics = async (domHit: string | null = null) => {
    const clickReceivedAt = new Date().toISOString();
    setOcrState({ ...INITIAL_OCR_STATE, phase: 'validating', clickReceivedAt, domHit });
    if (!draft || !map) { setOcrState((value) => ({ ...value, phase: 'failed', lastEarlyReturn: 'PatternMap 或图例候选尚未加载', disabledReason: '请先完成图例检测' })); return; }
    const inputs = draft.detectedSwatches.map((swatch, index) => ({ swatchId: swatch.id, candidateNumber: index + 1, crop: textPreviewBundles[swatch.id]?.binary ?? null }));
    const supportsWebOcr = Platform.OS === 'web' && typeof Worker !== 'undefined' && typeof Blob !== 'undefined' && typeof document !== 'undefined';
    const plan = createOcrStartPlan(inputs, textPreviewsReviewed, supportsWebOcr, ocrState.phase !== 'idle' && ocrState.phase !== 'completed' && ocrState.phase !== 'failed' && ocrState.phase !== 'cancelled');
    if (plan.reason) { setOcrState((value) => ({ ...value, phase: 'failed', disabledReason: plan.reason, lastEarlyReturn: plan.reason, skipped: plan.skipped.length, total: inputs.length })); return; }
    const revision = draft.updatedAt;
    const results = new Map<string, LegendOcrCandidate>();
    let failures = 0; let succeeded = 0;
    cancelled.current = false;
    setOcrState((value) => ({ ...value, phase: 'preparing-images', total: plan.valid.length, skipped: plan.skipped.length, disabledReason: null }));
    try {
      setOcrState((value) => ({ ...value, phase: 'initializing-worker' }));
      const worker = await createLegendOcrWorker({ onStage: (stage, detail) => { if (!mountedRef.current) return; setOcrState((value) => ({ ...value, phase: stage, workerExists: stage !== 'initializing-worker' || value.workerExists, lastError: detail?.startsWith('Error') ? detail : value.lastError })); } });
      ocrWorkerRef.current = worker; setOcrState((value) => ({ ...value, workerExists: true, phase: 'recognizing' }));
      for (let index = 0; index < plan.valid.length; index += 1) {
        if (cancelled.current) { setOcrState((value) => ({ ...value, phase: 'cancelled' })); return; }
        const input = plan.valid[index]; const crop = input.crop!;
        setOcrState((value) => ({ ...value, phase: 'recognizing', current: index + 1, currentCandidateNumber: input.candidateNumber, imageWidth: crop.metadata.width, imageHeight: crop.metadata.height, imageBytes: crop.metadata.byteSize, progress: 0, succeeded, failed: failures }));
        try {
          const result = await worker.recognize(crop.blob, (progressValue) => mountedRef.current && setOcrState((value) => ({ ...value, progress: Math.round(progressValue * 100) })));
          const previous = draft.ocrCandidates.find((item) => item.swatchId === input.swatchId); const swatch = draft.detectedSwatches.find((item) => item.id === input.swatchId)!;
          results.set(input.swatchId, { ...associateLegendOcr(input.swatchId, result.text, result.confidence, map.palette, swatch.codeBounds ?? previous?.ocrBounds ?? ocrBoundsFor(swatch.cardBounds ?? swatch.bounds)), previewStatus: 'valid', previewError: null, ocrInputVariant: 'binary' });
          succeeded += 1;
        } catch (error) {
          failures += 1; const previous = draft.ocrCandidates.find((item) => item.swatchId === input.swatchId); const swatch = draft.detectedSwatches.find((item) => item.id === input.swatchId)!;
          results.set(input.swatchId, { ...associateLegendOcr(input.swatchId, '', 0, map.palette, swatch.codeBounds ?? previous?.ocrBounds ?? ocrBoundsFor(swatch.cardBounds ?? swatch.bounds), 'ocr-error', toProjectErrorMessage(error)), previewStatus: 'valid', previewError: null, ocrInputVariant: 'binary' });
          if (shouldStopForFailures(failures)) break;
        }
      }
      if (draftRevisionRef.current !== revision) throw new Error('图例候选已在 OCR 期间变化，结果未覆盖较新的草稿。');
      const nextOcrCandidates = draft.ocrCandidates.map((candidate) => results.get(candidate.swatchId) ?? candidate);
      const next = { ...draft, ocrCandidates: nextOcrCandidates, confirmedMappings: draft.confirmedMappings.map((mapping) => {
        const suggestion = results.get(mapping.swatchId)?.suggestedPaletteSlot;
        return mapping.state === 'pending' && mapping.paletteSlot === null && suggestion !== null && suggestion !== undefined ? { ...mapping, paletteSlot: suggestion } : mapping;
      }), updatedAt: new Date().toISOString() };
      await saveLegendDraft(project.id, next); if (!mountedRef.current) return; setDraft(next);
      setOcrState((value) => ({ ...value, phase: 'completed', succeeded, failed: failures, skipped: plan.skipped.length, progress: 100, lastError: failures ? `有 ${failures} 个候选识别失败。` : null }));
    } catch (error) { if (mountedRef.current) setOcrState((value) => ({ ...value, phase: cancelled.current ? 'cancelled' : 'failed', lastError: toProjectErrorMessage(error), failed: Math.max(1, value.failed) })); }
    finally { const worker = ocrWorkerRef.current; ocrWorkerRef.current = null; if (worker) await worker.terminate().catch(() => undefined); if (mountedRef.current) setOcrState((value) => ({ ...value, workerExists: false })); }
  };
  const cancelOcr = () => { cancelled.current = true; const worker = ocrWorkerRef.current; if (worker) void worker.terminate().catch(() => undefined); setOcrState((value) => ({ ...value, phase: 'cancelled', lastEarlyReturn: '用户取消 OCR 任务' })); };
  const runOcr = async () => { await startOcrWithDiagnostics(); };
  const runOcrLegacy = async () => {
    if (!draft || !map || !reader) return;
    if (!draft.detectionReviewedAt) { setMessage('请先确认检测框无误；OCR 尚未启动。'); return; }
    if (Object.keys(textCrops).length !== draft.detectedSwatches.length) { setMessage('请先生成并检查全部 OCR 文字裁图预览。'); return; }
    const allPreviewsValid = draft.ocrCandidates.every((item) => item.previewStatus === 'valid');
    if (!canRunLegendOcr(Object.keys(textPreviewBundles).length, draft.detectedSwatches.length, allPreviewsValid, textPreviewsReviewed) || textPreviewDraftUpdatedAt !== draft.updatedAt) { setMessage('请先为当前候选生成、检查全部文字裁图，并确认它们清晰完整。'); return; }
    cancelled.current = false; let failures = 0; const candidates: LegendOcrCandidate[] = [];
    setProgress({ active: true, current: 0, total: draft.detectedSwatches.length, label: '正在运行本地 OCR' });
    for (let index = 0; index < draft.detectedSwatches.length; index += 1) {
      const swatch = draft.detectedSwatches[index]; const previous = draft.ocrCandidates.find((item) => item.swatchId === swatch.id); const cropBounds = previous?.ocrBounds ?? ocrBoundsFor(swatch.cardBounds ?? swatch.bounds);
      if (cancelled.current) break;
      if (failures >= 2) { candidates.push(associateLegendOcr(swatch.id, '', 0, map.palette, cropBounds, 'ocr-error', '连续两个 OCR 裁图读取失败，已安全停止剩余 OCR。')); continue; }
      try {
        // 每个候选重新创建独立 PNG Blob，避免共享 Canvas 或失效 URL。
        const crop = textPreviewBundles[swatch.id]?.binary;
        if (!crop) throw new Error('文字预处理 PNG 不存在。');
        const result = await recognizeLegendText(crop.blob, (value) => setProgress({ active: true, current: index + value, total: draft.detectedSwatches.length, label: `正在识别候选 ${index + 1}/${draft.detectedSwatches.length}` }));
        candidates.push(associateLegendOcr(swatch.id, result.text, result.confidence, map.palette, cropBounds)); failures = 0;
      } catch (error) { failures += 1; candidates.push(associateLegendOcr(swatch.id, '', 0, map.palette, cropBounds, 'ocr-error', toProjectErrorMessage(error))); }
      setProgress({ active: true, current: index + 1, total: draft.detectedSwatches.length, label: '正在运行本地 OCR' });
    }
    const next = { ...draft, ocrCandidates: candidates.length === draft.detectedSwatches.length ? candidates : draft.ocrCandidates, updatedAt: new Date().toISOString() };
    try { await saveLegendDraft(project.id, next); setDraft(next); setMessage(candidates.some((item) => item.status === 'ocr-error') ? 'OCR 已完成但存在不可读裁图；这些候选没有被自动关联，仍可手工绑定 slot。' : 'OCR 已完成。所有建议仍须人工确认。'); } catch (error) { setMessage(toProjectErrorMessage(error)); } finally { setProgress({ active: false, current: 0, total: 0, label: '' }); }
  };
  const confirmDetection = async () => { if (!draft) return; const next = markLegendDetectionReviewed(draft); setDraft(next); await saveLegendDraft(project.id, next); setMessage('已确认当前检测框；现在可以生成文字裁图并运行 OCR。'); };
  const updateMapping = async (swatchId: string, change: Parameters<typeof updateLegendMapping>[2]) => {
    if (!draft) { setMessage('候选草稿尚未加载，无法保存确认状态。'); return; }
    const slot = change.confirmedPaletteSlot ?? change.selectedPaletteSlot ?? change.paletteSlot;
    const confirmedCode = change.state === 'confirmed' || change.confirmationStatus === 'confirmed'
      ? map?.palette.find((entry) => entry.slot === slot)?.code ?? null
      : change.confirmedCode;
    const next = updateLegendMapping(draft, swatchId, { ...change, confirmedCode });
    setDraft(next);
    await saveLegendDraft(project.id, next);
    setMessage(next.confirmedMappings.find((item) => item.swatchId === swatchId)?.confirmationStatus === 'confirmed'
      ? '已保存稳定 slot 绑定；现在可单独写入此候选，不需要确认全部候选。'
      : '已更新候选选择。点击“确认绑定”后才会计入可写入参考色。');
  };
  const requestBatchConfirm = () => {
    if (!draft) { setMessage('候选草稿尚未加载，无法批量确认。'); return; }
    setMessage('正在检查可批量确认的高置信度候选…');
    const used = new Set(draft.confirmedMappings.map(confirmedSlot).filter((slot): slot is number => slot !== null));
    const eligible = draft.ocrCandidates.filter((candidate) => { const mapping = draft.confirmedMappings.find((item) => item.swatchId === candidate.swatchId); return confirmedSlot(mapping ?? { swatchId: '', paletteSlot: null, state: 'pending', sampleMode: 'append', confirmedAt: null }) === null && candidate.status === 'success' && candidate.suggestedPaletteSlot !== null && candidate.candidatePaletteSlots.length === 1 && candidate.confidence >= .85 && !used.has(candidate.suggestedPaletteSlot); });
    if (!eligible.length) { const exact = draft.ocrCandidates.filter((candidate) => candidate.status === 'success' && candidate.candidatePaletteSlots.length === 1).length; const done = draft.confirmedMappings.filter((item) => confirmedSlot(item) !== null).length; setMessage(`没有符合批量确认条件的候选：精确匹配 ${exact} 个，已确认 ${done} 个，其余候选低置信度、冲突或无精确匹配。`); return; }
    Alert.alert('批量确认高置信度候选', `将确认 ${eligible.length} 个精确 code → slot 绑定；不会写入参考色，也不会修改 PatternMap 或进度。`, [{ text: '取消', style: 'cancel' }, { text: '确认绑定', onPress: () => void applySuggested().catch((error) => setMessage(toProjectErrorMessage(error))) }]);
  };
  const applySuggested = async () => { if (!draft) return; let next = draft; const used = new Set(draft.confirmedMappings.map(confirmedSlot).filter((slot): slot is number => slot !== null)); for (const candidate of draft.ocrCandidates) if ((candidate.status ?? 'success') === 'success' && candidate.suggestedPaletteSlot !== null && candidate.candidatePaletteSlots.length === 1 && !used.has(candidate.suggestedPaletteSlot) && candidate.confidence >= .85) { const mapping = next.confirmedMappings.find((item) => item.swatchId === candidate.swatchId); if (!mapping || confirmedSlot(mapping) !== null) continue; const code = map?.palette.find((entry) => entry.slot === candidate.suggestedPaletteSlot)?.code ?? null; next = updateLegendMapping(next, candidate.swatchId, { paletteSlot: candidate.suggestedPaletteSlot, confirmedPaletteSlot: candidate.suggestedPaletteSlot, confirmedCode: code, state: 'confirmed' }); used.add(candidate.suggestedPaletteSlot); } setDraft(next); await saveLegendDraft(project.id, next); setMessage('已批量确认高置信度候选；请查看“可写入”数量后再写入参考色。'); };
  const confirmSuggested = async () => { requestBatchConfirm(); };
  const writeReferences = () => {
    setReferenceWriteState('validating');
    if (!draft || !map || !reader || !writableReferencePlan) {
      setReferenceWriteState('failed');
      setMessage('无法生成写入摘要：项目、图例草稿或原图像素尚未准备完成。');
      return;
    }
    setReferenceWritePlan(writableReferencePlan);
    if (writableReferencePlan.writable.length === 0) {
      setReferenceWriteState('failed');
      const reason = writableReferencePlan.confirmedIds.length === 0
        ? '尚未确认任何色号。请先选择一个 PaletteEntry，再点击“确认绑定”。'
        : writableReferencePlan.skipped.map((item) => `候选 ${item.swatchId}: ${item.reason}`).join('；') || '已确认候选均已写入。';
      setMessage(`没有可写入的已确认参考色：${reason}`);
      return;
    }
    setReferenceWriteState('summary');
    setMessage(`已准备 ${writableReferencePlan.writable.length} 个已确认参考色。请核对稳定 slot 后点击最终确认；未确认或忽略候选不会阻止本次部分写入。`);
  };

  const writeReferencesConfirmed = async () => {
    if (!draft || !map || !referenceWritePlan) {
      setReferenceWriteState('failed');
      setMessage('写入摘要已过期，请重新点击“写入已确认参考色”。');
      return;
    }
    setReferenceWriteState('writing');
    setMessage(`正在写入 ${referenceWritePlan.writable.length} 个已确认参考色…`);
    try {
      // 保存前重新读取 profile，并重新生成计划，避免旧页面状态重复追加同一图例候选。
      const prior = await loadColorReferenceProfile(project.id);
      const latestPlan = buildLegendReferenceWritePlan(draft, map.palette, colorsBySwatch, prior);
      if (latestPlan.writable.length === 0) {
        setReferenceWritePlan(latestPlan);
        setReferenceWriteState('failed');
        setMessage('没有可写入的候选：这些确认可能已在另一页面写入，或样本已失效。确认状态已保留。');
        return;
      }
      const writableIds = new Set(latestPlan.writable.map((item) => item.swatchId));
      const writeDraft: LegendDetectionDraftV1 = {
        ...draft,
        confirmedMappings: draft.confirmedMappings.filter((mapping) => writableIds.has(mapping.swatchId)),
      };
      const next = applyLegendReferences(prior, project.id, map.paletteProfileId, writeDraft, colorsBySwatch);
      await saveColorReferenceProfileBackup(project.id, {
        version: 1,
        projectId: project.id,
        previousProfile: prior,
        replacedProfileUpdatedAt: next.updatedAt,
        createdAt: new Date().toISOString(),
      });
      await saveColorReferenceProfile(project.id, next);
      const reloaded = await loadColorReferenceProfile(project.id);
      const missingIds = latestPlan.writable.filter((item) => !reloaded?.samplesByPaletteSlot[String(item.slot)]?.some((sample) => sample.source === 'legend-auto' && sample.sourceSwatchId === item.swatchId)).map((item) => item.swatchId);
      if (!reloaded || missingIds.length > 0) {
        setReferenceWriteState('failed');
        setMessage(`保存校验失败：重读后缺少 ${missingIds.length} 个图例样本。确认状态没有清空，可重试或恢复。`);
        return;
      }
      const now = new Date().toISOString();
      const nextDraft: LegendDetectionDraftV1 = {
        ...draft,
        writtenReferenceSwatchIds: [...new Set([...(draft.writtenReferenceSwatchIds ?? []), ...latestPlan.writable.map((item) => item.swatchId)])],
        updatedAt: now,
      };
      await saveLegendDraft(project.id, nextDraft);
      setDraft(nextDraft);
      setReferenceProfile(reloaded);
      setReferenceWritePlan(latestPlan);
      setBackupAvailable(true);
      const legendSampleCount = Object.values(reloaded.samplesByPaletteSlot).flat().filter((sample) => sample.source === 'legend-auto').length;
      setWrittenReferenceCount(legendSampleCount);
      const rawSummary = rawReferenceProfileSummary(reloaded);
      setLastReferenceWrite(`${latestPlan.writable.map((item) => `${item.code} → slot ${item.slot} · sample added:true`).join('；')}；原始 samplesByPaletteSlot：${JSON.stringify(rawSummary.samplesByPaletteSlot)}；${now}`);
      setReferenceWriteState('success');
      setMessage(`已写入 ${latestPlan.writable.length} 个已确认参考色，已重读校验成功；ColorReferenceProfile revision：${reloaded.updatedAt}。PatternMap 与 WorkProgress 未被修改。`);
    } catch (error) {
      setReferenceWriteState('failed');
      setMessage(`写入参考色失败：${toProjectErrorMessage(error)}。候选确认状态已保留，可直接重试。`);
    }
  };

  const restoreReferences = async () => { const backup = await loadColorReferenceProfileBackup(project.id); const current = await loadColorReferenceProfile(project.id); if (!backup || (backup.replacedProfileUpdatedAt && current?.updatedAt !== backup.replacedProfileUpdatedAt)) { setMessage('参考色写入后已被其他操作修改，不能安全恢复。'); return; } const restored = backup.previousProfile ?? { version: 1 as const, projectId: project.id, paletteProfileId: map!.paletteProfileId, samplesByPaletteSlot: {}, samplingRadius: 5, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }; await saveColorReferenceProfile(project.id, restored); setReferenceProfile(restored); setReferenceWriteState('idle'); setMessage('已恢复写入前的参考色；已确认的候选绑定仍保留。'); };

  if (message && !map) return <AppScreen><Text style={styles.title}>图例自动检测</Text><Text style={styles.error}>{message}</Text><PrimaryButton label="返回项目详情" variant="secondary" onPress={() => router.back()} /></AppScreen>;
  if (!map || !imageUri || !project.image) return <AppScreen><Text style={styles.title}>图例自动检测</Text><Text style={styles.hint}>正在读取本地图纸和色号…</Text></AppScreen>;
  const points = framePoints ? `${framePoints.topLeft.x},${framePoints.topLeft.y} ${framePoints.topRight.x},${framePoints.topRight.y} ${framePoints.bottomRight.x},${framePoints.bottomRight.y} ${framePoints.bottomLeft.x},${framePoints.bottomLeft.y}` : '';
  const handleDown = (event: unknown, corner: CornerName) => { (event as { stopPropagation?: () => void }).stopPropagation?.(); beginDrag(event, corner); };
  const selectedSwatch = draft?.detectedSwatches.find((item) => item.id === selectedSwatchId) ?? null;
  const selectedSourceRect = selectedSwatch && reader ? normalizedBoundsToSourcePixelRect(selectedSwatch.cardBounds ?? selectedSwatch.bounds, reader.width, reader.height) : null;
  const manualPreviewBounds = manualCardStart && manualCardEnd ? normalizeLegendBounds({ x: Math.min(manualCardStart.x, manualCardEnd.x), y: Math.min(manualCardStart.y, manualCardEnd.y), width: Math.max(.01, Math.abs(manualCardEnd.x - manualCardStart.x)), height: Math.max(.01, Math.abs(manualCardEnd.y - manualCardStart.y)) }) : null;
  void runOcrLegacy;
  return <AppScreen>
    <Text style={styles.title}>图例自动检测</Text><Text style={styles.hint}>按顺序完成：确认图例裁图 → 检测色块 → 检查文字裁图 → 运行 OCR → 人工确认 slot。</Text>{message ? <Text accessibilityRole="alert" style={styles.message}>{message}</Text> : null}
    {writtenReferenceCount !== null ? <View style={styles.card}><Text style={styles.cardTitle}>图例参考色已写入</Text><Text style={styles.hint}>已保存 {writtenReferenceCount} 个 legend-auto 样本。进入自动提取后会按稳定 slot 自动加载，无需再在图案中寻找同色格。</Text><PrimaryButton label="前往自动提取" onPress={() => router.push(`/project/${project.id}/extract` as never)} /></View> : null}
    <View style={styles.card}><Text style={styles.cardTitle}>A. 框选图例并确认 PNG 裁图</Text><View style={styles.toolbar}><PrimaryButton label="适应屏幕" variant="secondary" onPress={() => { setZoom(1); setPan({ x: 0, y: 0 }); }} /><PrimaryButton label="−" variant="secondary" onPress={() => setZoom((value) => Math.max(1, value - .25))} /><Text style={styles.hint}>{Math.round(zoom * 100)}%</Text><PrimaryButton label="+" variant="secondary" onPress={() => setZoom((value) => Math.min(3, value + .25))} /><PrimaryButton label="重置图例框" variant="secondary" onPress={() => updateFrame(DEFAULT_BOUNDS)} /></View>
      <View ref={viewportRef} style={styles.viewport} onLayout={(event) => setViewport({ width: event.nativeEvent.layout.width, height: event.nativeEvent.layout.height })} {...({ onPointerDown: handleCanvasDown, onPointerMove: moveDrag, onPointerUp: endDrag, onPointerCancel: endDrag, onWheel: (event: { preventDefault?: () => void; nativeEvent?: { deltaY?: number } }) => { event.preventDefault?.(); const delta = event.nativeEvent?.deltaY ?? 0; setZoom((value) => Math.max(1, Math.min(3, value + (delta < 0 ? .15 : -.15)))); } } as object)}>
        {transform ? <Image source={{ uri: imageUri }} resizeMode="stretch" style={[styles.image, { left: contain!.offsetX + pan.x, top: contain!.offsetY + pan.y, width: contain!.displayedImageWidth * zoom, height: contain!.displayedImageHeight * zoom }]} /> : null}
        {transform && framePoints ? <Svg width={viewport.width} height={viewport.height} style={styles.overlay} pointerEvents="none"><Polygon points={points} fill="rgba(30,138,239,.12)" stroke="#0C4A8A" strokeWidth={3} />{manualPreviewBounds ? (() => { const a = normalizedImagePointToViewport({ x: manualPreviewBounds.x, y: manualPreviewBounds.y }, transform); const b = normalizedImagePointToViewport({ x: manualPreviewBounds.x + manualPreviewBounds.width, y: manualPreviewBounds.y + manualPreviewBounds.height }, transform); return <Rect x={a.x} y={a.y} width={b.x - a.x} height={b.y - a.y} fill="rgba(59,130,246,.16)" stroke="#2563EB" strokeDasharray="6 4" strokeWidth={2} />; })() : null}{draft?.filteredCandidates?.map((item) => { const a = normalizedImagePointToViewport({ x: item.bounds.x, y: item.bounds.y }, transform); const b = normalizedImagePointToViewport({ x: item.bounds.x + item.bounds.width, y: item.bounds.y + item.bounds.height }, transform); return <Rect key={item.id} x={a.x} y={a.y} width={b.x - a.x} height={b.y - a.y} fill="rgba(100,116,139,.08)" stroke="#64748B" strokeDasharray="4 4" strokeWidth={1.5} />; })}{draft?.detectedSwatches.map((swatch, index) => { const card = swatch.cardBounds ?? swatch.bounds; const a = normalizedImagePointToViewport({ x: card.x, y: card.y }, transform); const b = normalizedImagePointToViewport({ x: card.x + card.width, y: card.y + card.height }, transform); const ocr = draft.ocrCandidates.find((item) => item.swatchId === swatch.id); const oa = ocr?.ocrBounds ? normalizedImagePointToViewport({ x: ocr.ocrBounds.x, y: ocr.ocrBounds.y }, transform) : null; const ob = ocr?.ocrBounds ? normalizedImagePointToViewport({ x: ocr.ocrBounds.x + ocr.ocrBounds.width, y: ocr.ocrBounds.y + ocr.ocrBounds.height }, transform) : null; const selected = selectedSwatchId === swatch.id; const inferred = swatch.source === 'grid-inferred'; const stroke = selected ? '#B45309' : inferred ? '#CA8A04' : '#0F766E'; const fill = selected ? 'rgba(245,158,11,.25)' : inferred ? 'rgba(250,204,21,.20)' : 'rgba(20,184,166,.18)'; return <Svg key={swatch.id}><Rect x={a.x} y={a.y} width={b.x - a.x} height={b.y - a.y} fill={fill} stroke={stroke} strokeWidth={selected ? 3 : 2} /><Rect x={oa?.x ?? 0} y={oa?.y ?? 0} width={(ob?.x ?? 0) - (oa?.x ?? 0)} height={(ob?.y ?? 0) - (oa?.y ?? 0)} fill="transparent" stroke="#B45309" strokeDasharray="5 4" strokeWidth={1.5} /><Rect x={a.x} y={a.y} width={22} height={20} rx={5} fill={stroke} /><SvgText x={a.x + 11} y={a.y + 15} fill="#FFFFFF" fontSize="12" fontWeight="700" textAnchor="middle">{index + 1}</SvgText></Svg>; })}</Svg> : null}
        {transform ? draft?.detectedSwatches.map((swatch) => { const card = swatch.cardBounds ?? swatch.bounds; const a = normalizedImagePointToViewport({ x: card.x, y: card.y }, transform); const b = normalizedImagePointToViewport({ x: card.x + card.width, y: card.y + card.height }, transform); return <Pressable key={`hit-${swatch.id}`} accessibilityLabel={`选择色块候选 ${swatch.id}`} style={[styles.swatchHitArea, { left: a.x, top: a.y, width: Math.max(24, b.x - a.x), height: Math.max(24, b.y - a.y) }]} {...({ onPointerDown: (event: unknown) => { (event as { stopPropagation?: () => void }).stopPropagation?.(); if (manualMode) startManualCard(event); else setSelectedSwatchId(swatch.id); } } as object)} />; }) : null}
        { }
        {framePoints ? (Object.entries(framePoints) as [CornerName, GridPoint][]).map(([corner, point]) => <Pressable key={corner} accessibilityLabel={`图例框${corner}角点`} style={[styles.handle, { left: point.x - HANDLE_SIZE / 2, top: point.y - HANDLE_SIZE / 2 }]} {...({ onPointerDown: (event: unknown) => handleDown(event, corner) } as object)} />) : null}
      </View>
      <Text style={currentScanCropError ? styles.error : styles.hint}>{currentScanCropError ?? (currentScanCrop ? `裁图有效：${currentScanCrop.metadata.width}×${currentScanCrop.metadata.height}，${currentScanCrop.metadata.mimeType}，${currentScanCrop.metadata.byteSize} bytes。` : '正在生成 PNG 裁图…')}</Text>{currentScanCrop ? <Image source={{ uri: currentScanCrop.dataUrl }} resizeMode="contain" style={styles.cropPreview} /> : null}
      <View style={styles.toolbar}><PrimaryButton label={progress.active ? '处理中…' : 'B. 检测色块（不运行 OCR）'} onPress={() => void detectSwatches()} disabled={!currentScanCrop || Boolean(currentScanCropError) || progress.active} /><PrimaryButton label="取消" variant="secondary" onPress={() => { cancelled.current = true; }} disabled={!progress.active} /></View>{progress.active ? <Text style={styles.hint}>{progress.label} {progress.total ? `${Math.ceil(progress.current)}/${progress.total}` : ''}</Text> : null}
    </View>
    <View style={styles.card}><Text style={styles.cardTitle}>B. 色块候选审查</Text><Text style={styles.hint}>绿色框是直接检测，黄色框是网格推断的浅色卡片，橙色框是当前选中项；灰色虚线不会进入 OCR。</Text>{selectedSwatch ? <View style={styles.selectedCandidate}><View style={[styles.largeColorPreview, { backgroundColor: rgbCss(selectedSwatch.medianColor) }]} />{swatchCrops[selectedSwatch.id] ? <Image source={{ uri: swatchCrops[selectedSwatch.id].dataUrl }} resizeMode="contain" style={styles.swatchPreview} /> : null}<View style={styles.candidateBody}><Text style={styles.candidateTitle}>候选 #{draft?.detectedSwatches.findIndex((item) => item.id === selectedSwatch.id)! + 1} · {selectedSwatch.source === 'grid-inferred' ? '网格推断' : selectedSwatch.source === 'manual' ? '手工补充' : '直接检测'}</Text><Text style={styles.hint}>卡片边界：x={(selectedSwatch.cardBounds ?? selectedSwatch.bounds).x.toFixed(4)}，y={(selectedSwatch.cardBounds ?? selectedSwatch.bounds).y.toFixed(4)}，w={(selectedSwatch.cardBounds ?? selectedSwatch.bounds).width.toFixed(4)}，h={(selectedSwatch.cardBounds ?? selectedSwatch.bounds).height.toFixed(4)}</Text><Text style={styles.hint}>源图像素：{selectedSourceRect ? `${selectedSourceRect.x}, ${selectedSourceRect.y}，${selectedSourceRect.width}×${selectedSourceRect.height}` : '—'}；面积：{Math.round(selectedSwatch.area)}</Text><Text style={styles.hint}>取样范围：{selectedSwatch.colorSampleBounds ? `x=${selectedSwatch.colorSampleBounds.x.toFixed(4)}，y=${selectedSwatch.colorSampleBounds.y.toFixed(4)}，w=${selectedSwatch.colorSampleBounds.width.toFixed(4)}，h=${selectedSwatch.colorSampleBounds.height.toFixed(4)}` : '需要人工重取样'}</Text><Text style={styles.hint}>中位数颜色：rgb({selectedSwatch.medianColor.r}, {selectedSwatch.medianColor.g}, {selectedSwatch.medianColor.b})；方差：{selectedSwatch.pixelVariance.toFixed(2)}；置信度：{Math.round(selectedSwatch.detectionConfidence * 100)}%；原因：{selectedSwatch.reason ?? '—'}</Text></View></View> : <Text style={styles.hint}>请先运行色块检测。</Text>}<Text style={styles.cardTitle}>候选缩略图</Text><View style={styles.thumbnailList}>{draft?.detectedSwatches.map((swatch, index) => <Pressable key={swatch.id} onPress={() => setSelectedSwatchId(swatch.id)} style={[styles.thumbnail, selectedSwatchId === swatch.id && styles.thumbnailSelected]}>{swatchCrops[swatch.id] ? <Image source={{ uri: swatchCrops[swatch.id].dataUrl }} resizeMode="contain" style={styles.thumbnailImage} /> : <View style={[styles.thumbnailImage, { backgroundColor: rgbCss(swatch.medianColor) }]} />}<Text style={styles.thumbnailLabel}>#{index + 1}{swatch.source === 'grid-inferred' ? ' · 推断' : ''}</Text></Pressable>)}</View>{draft?.filteredCandidates?.length ? <View style={styles.filteredList}><Text style={styles.cardTitle}>过滤诊断（{draft.filteredCandidates.length}）</Text>{draft.filteredCandidates.map((item) => <Text key={item.id} style={styles.hint}>灰色虚线 #{item.id.replace('filtered-', '')}：{item.reason === 'area-too-small' ? '面积过小' : item.reason === 'aspect-ratio' ? '形状不符合卡片比例' : item.reason === 'area-too-large' ? '区域过大，可能是背景' : item.reason}。</Text>)}</View> : null}<PrimaryButton label={draft?.detectionReviewedAt ? '检测框已确认' : '确认检测框无误'} variant="secondary" onPress={() => void confirmDetection().catch((error) => setMessage(toProjectErrorMessage(error)))} disabled={!draft || Boolean(draft.detectionReviewedAt)} /></View>
    <View style={styles.card}><Text style={styles.cardTitle}>C–E. 检查候选、运行 OCR 并确认</Text><Text style={styles.hint}>已检测：{draft?.detectedSwatches.length ?? 0} 个色块。虚线框是实际 OCR PNG 裁图范围；必须先确认检测框，OCR 失败不产生虚假色号或 slot。</Text><View style={styles.toolbar}><PrimaryButton label="C. 生成全部文字裁图预览" variant="secondary" onPress={() => void prepareTextCrops()} disabled={!draft || !draft.detectionReviewedAt || progress.active} /><PrimaryButton label="D. 运行 OCR" variant="secondary" onPress={() => void runOcr()} disabled={!draft || !draft.detectionReviewedAt || Object.keys(textCrops).length !== (draft?.detectedSwatches.length ?? 0) || progress.active} /><PrimaryButton label="批量确认高置信度" variant="secondary" onPress={() => void confirmSuggested().catch((error) => setMessage(toProjectErrorMessage(error)))} disabled={!draft} /></View>
      <View style={styles.toolbar}>{map.palette.map((entry) => <PrimaryButton key={entry.slot} label={manualSlot === entry.slot ? `手工补充 ${entry.code} ✓` : `手工补充 ${entry.code}`} variant="secondary" onPress={() => { setManualSlot(entry.slot); setManualMode(true); }} />)}</View>{manualMode ? <Text style={styles.hint}>请点击漏检色块中心；这会创建已绑定 slot 的手工候选。</Text> : null}
      {draft?.detectedSwatches.map((swatch, index) => { const ocr = draft.ocrCandidates.find((item) => item.swatchId === swatch.id); const mapping = draft.confirmedMappings.find((item) => item.swatchId === swatch.id); const status = ocr?.status ?? 'pending'; return <View key={swatch.id} style={styles.candidate}><View style={[styles.colorPreview, { backgroundColor: rgbCss(swatch.medianColor) }]} /><View style={styles.candidateBody}><Text style={styles.candidateTitle}>#{index + 1} · {status === 'ocr-error' ? 'OCR 输入错误' : ocr?.normalizedText ?? '等待 OCR'} · 色块 {Math.round(swatch.detectionConfidence * 100)}%</Text><Text style={styles.hint}>原文：{ocr?.rawText || '—'} · OCR {Math.round((ocr?.confidence ?? 0) * 100)}% · 面积 {Math.round(swatch.area)} · 方差 {swatch.pixelVariance.toFixed(1)}</Text>{ocr?.errorMessage ? <Text style={styles.error}>{ocr.errorMessage}</Text> : null}{textCrops[swatch.id] ? <Image source={{ uri: textCrops[swatch.id].dataUrl }} resizeMode="contain" style={styles.textPreview} /> : null}<View style={styles.toolbar}>{map.palette.map((entry) => <PrimaryButton key={entry.slot} label={mapping?.paletteSlot === entry.slot ? `${entry.code} ✓` : entry.code} variant="secondary" onPress={() => void updateMapping(swatch.id, { paletteSlot: entry.slot, state: 'pending' }).catch((error) => setMessage(toProjectErrorMessage(error)))} />)}</View><View style={styles.toolbar}><PrimaryButton label="确认" variant="secondary" onPress={() => void updateMapping(swatch.id, { state: 'confirmed' }).catch((error) => setMessage(toProjectErrorMessage(error)))} disabled={mapping?.paletteSlot == null} /><PrimaryButton label="忽略" variant="secondary" onPress={() => void updateMapping(swatch.id, { state: 'ignored', paletteSlot: null }).catch((error) => setMessage(toProjectErrorMessage(error)))} /></View></View></View>; })}
    </View>
    <View style={styles.card}>
      <Text style={styles.cardTitle}>写入 Phase 3A 参考色</Text>
      <Text style={styles.hint}>只使用已确认的稳定 slot。未确认、忽略或冲突候选不会阻止其他有效候选部分写入；不会修改 PatternMap 或 WorkProgress。</Text>
      <Text style={writableReferencePlan?.writable.length ? styles.hint : styles.error}>{writableReferencePlan?.writable.length ? `已确认 ${writableReferencePlan.confirmedIds.length} · 可写入 ${writableReferencePlan.writable.length} · 已写入 ${draft?.writtenReferenceSwatchIds?.length ?? 0} · 冲突 ${writableReferencePlan.conflicts.length}` : (writableReferencePlan?.confirmedIds.length ? '已确认候选暂不可写入：请检查样本、slot 或是否已写入。' : '尚未确认任何色号。仅选择下拉框不会计入写入。')}</Text>
      <Text selectable style={styles.hint}>已重新读取 ColorReferenceProfile：{JSON.stringify(rawReferenceProfileSummary(referenceProfile))}</Text>
      <View style={styles.toolbar}>
        <PrimaryButton label={`写入已确认参考色（${writableReferencePlan?.writable.length ?? 0}）`} onPress={writeReferences} disabled={!writableReferencePlan?.writable.length || referenceWriteState === 'writing'} />
        <PrimaryButton label="恢复上次写入" variant="secondary" onPress={() => void restoreReferences().catch((error) => setMessage(toProjectErrorMessage(error)))} disabled={!backupAvailable || referenceWriteState === 'writing'} />
        <PrimaryButton label="进入自动提取扫描" variant="secondary" onPress={() => router.push(`/project/${project.id}/extract` as never)} />
      </View>
      {referenceWriteState === 'summary' && referenceWritePlan ? <View style={styles.writeSummary}><Text style={styles.cardTitle}>写入摘要（尚未写入）</Text><Text style={styles.hint}>{referenceWritePlan.writable.map((item) => `${item.code} → slot ${item.slot}（${item.sampleMode === 'replace-auto' ? '替换自动样本' : '追加样本'}）`).join('；')}</Text><PrimaryButton label={`确认写入 ${referenceWritePlan.writable.length} 个色号参考色`} onPress={() => void writeReferencesConfirmed()} /></View> : null}
      {referenceWriteState === 'success' && referenceProfile ? <View style={styles.writeSummary}><Text style={styles.cardTitle}>已写入并校验</Text><Text style={styles.hint}>{lastReferenceWrite ?? '已保存'}；profile revision：{referenceProfile.updatedAt}</Text><View style={styles.toolbar}><PrimaryButton label="前往自动提取" onPress={() => router.push(`/project/${project.id}/extract` as never)} /><PrimaryButton label="查看已写入参考色" variant="secondary" onPress={() => setMessage(`当前已加载 ${Object.values(referenceProfile.samplesByPaletteSlot).flat().filter((sample) => sample.source === 'legend-auto').length} 个 legend-auto 参考样本。`)} /></View></View> : null}
    </View>
    {__DEV__ ? <View style={styles.debug}><Pressable onPress={() => setDebugOpen((value) => !value)}><Text style={styles.cardTitle}>校准调试信息 {debugOpen ? '收起' : '展开'}</Text></Pressable>{debugOpen ? <Text selectable style={styles.debugText}>{JSON.stringify({ source: reader ? `${reader.width}×${reader.height}` : '未加载', viewport, contain, zoom, pan, normalizedBounds: frame, viewportCorners: framePoints, handleCenters: framePoints, sourceCropRect, scanCrop: currentScanCrop?.metadata, draggedHandle: drag, ...debug }, null, 2)}</Text> : null}</View> : null}
    {selectedSwatch && colorSampleCrops[selectedSwatch.id] ? <View style={styles.card}><Text style={styles.cardTitle}>当前候选的颜色取样裁图</Text><Image source={{ uri: colorSampleCrops[selectedSwatch.id].dataUrl }} resizeMode="contain" style={styles.swatchPreview} /></View> : null}
    <TextPreviewInspector draft={draft} palette={map.palette} paletteProfileId={map.paletteProfileId} bundles={textPreviewBundles} swatchCrops={swatchCrops} filter={previewFilter} reviewed={textPreviewsReviewed} modal={previewModal} ocrState={ocrState} writablePlan={writableReferencePlan} referenceProfile={referenceProfile} referenceWriteState={referenceWriteState} lastReferenceWrite={lastReferenceWrite} onFilter={setPreviewFilter} onGenerate={() => void prepareTextPreviewBundles()} onReviewed={() => setTextPreviewsReviewed(true)} onRun={(domHit) => void startOcrWithDiagnostics(domHit)} onCancel={cancelOcr} onBatchConfirm={requestBatchConfirm} onWriteReferences={writeReferences} onMappingChange={(swatchId, change) => void updateMapping(swatchId, change).catch((error) => setMessage(toProjectErrorMessage(error)))} onModal={setPreviewModal} />
  </AppScreen>;
}

function rgbCss(color: RgbColor) { return `rgb(${color.r}, ${color.g}, ${color.b})`; }

type PreviewFilter = 'all' | 'light' | 'grid' | 'ocr-error' | 'unconfirmed';
interface TextPreviewInspectorProps {
  draft: LegendDetectionDraftV1 | null;
  palette: PaletteEntry[];
  paletteProfileId: string;
  bundles: Record<string, TextPreviewBundle>;
  swatchCrops: Record<string, ReadablePngCrop>;
  filter: PreviewFilter;
  reviewed: boolean;
  modal: { swatchId: string; variant: TextPreviewVariant; zoom: number } | null;
  ocrState: OcrUiState;
  writablePlan: LegendReferenceWritePlan | null;
  referenceProfile: ColorReferenceProfileV1 | null;
  referenceWriteState: 'idle' | 'validating' | 'summary' | 'writing' | 'success' | 'failed';
  lastReferenceWrite: string | null;
  onFilter: (filter: PreviewFilter) => void;
  onGenerate: () => void;
  onReviewed: () => void;
  onRun: (domHit?: string | null) => void;
  onCancel: () => void;
  onBatchConfirm: () => void;
  onWriteReferences: () => void;
  onMappingChange: (swatchId: string, change: Parameters<typeof updateLegendMapping>[2]) => void;
  onModal: (modal: { swatchId: string; variant: TextPreviewVariant; zoom: number } | null) => void;
}

/** 仅渲染几十个图例候选，而不是按图纸格子创建组件。 */
function TextPreviewInspector({ draft, palette, paletteProfileId, bundles, swatchCrops, filter, reviewed, modal, ocrState, writablePlan, referenceProfile, referenceWriteState, lastReferenceWrite, onFilter, onGenerate, onReviewed, onRun, onCancel, onBatchConfirm, onWriteReferences, onMappingChange, onModal }: TextPreviewInspectorProps) {
  const [slotPickerSwatchId, setSlotPickerSwatchId] = useState<string | null>(null);
  const all = draft?.detectedSwatches ?? [];
  const visible = all.filter((swatch) => {
    const ocr = draft?.ocrCandidates.find((item) => item.swatchId === swatch.id);
    const mapping = draft?.confirmedMappings.find((item) => item.swatchId === swatch.id);
    if (filter === 'light') return swatch.medianColor.r >= 220 && swatch.medianColor.g >= 220 && swatch.medianColor.b >= 220;
    if (filter === 'grid') return swatch.source === 'grid-inferred';
    if (filter === 'ocr-error') return ocr?.status === 'ocr-error' || ocr?.previewStatus === 'preview-invalid';
    if (filter === 'unconfirmed') return !mapping || confirmedSlot(mapping) === null;
    return true;
  });
  useEffect(() => {
    if (Platform.OS !== 'web' || !modal) return undefined;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') onModal(null); };
    window.addEventListener('keydown', onKeyDown); return () => window.removeEventListener('keydown', onKeyDown);
  }, [modal, onModal]);
  const modalIndex = modal ? visible.findIndex((item) => item.id === modal.swatchId) : -1;
  const currentBundle = modal ? bundles[modal.swatchId] : null;
  const currentImage = currentBundle && modal ? currentBundle[modal.variant === 'source' ? 'source' : modal.variant === 'enlarged-color' ? 'enlargedColor' : modal.variant] : null;
  const open = (swatchId: string, variant: TextPreviewVariant) => onModal({ swatchId, variant, zoom: 2 });
  const validPreviewCount = all.filter((swatch) => Boolean(bundles[swatch.id]?.binary)).length;
  const invalidPreviewCount = Math.max(0, all.length - validPreviewCount);
  const runActive = ['validating', 'preparing-images', 'initializing-worker', 'loading-language', 'recognizing'].includes(ocrState.phase);
  const runHint = !draft ? '请先检测图例候选' : !reviewed ? '请先检查并确认文字裁图清晰' : validPreviewCount === 0 ? '没有可识别的有效文字图片' : `将识别 ${validPreviewCount} 个，跳过 ${invalidPreviewCount} 个`;
  const runButtonAreaRef = useRef<View | null>(null);
  const confirmedCount = draft?.confirmedMappings.filter((item) => confirmedSlot(item) !== null).length ?? 0;
  const ignoredCount = draft?.confirmedMappings.filter((item) => (item.confirmationStatus ?? (item.state === 'ignored' ? 'ignored' : 'unconfirmed')) === 'ignored').length ?? 0;
  const unconfirmedCount = Math.max(0, all.length - confirmedCount - ignoredCount);
  const conflictCount = draft?.ocrCandidates.filter((item) => item.candidatePaletteSlots.length > 1).length ?? 0;
  const pickerMapping = slotPickerSwatchId ? draft?.confirmedMappings.find((item) => item.swatchId === slotPickerSwatchId) : null;
  const confirmedSummary = (draft?.confirmedMappings ?? []).flatMap((mapping) => { const slot = confirmedSlot(mapping); if (slot === null) return []; const entry = palette.find((item) => item.slot === slot); return entry ? [`${entry.code} → slot ${entry.slot}（${mapping.sampleMode === 'replace-auto' ? '替换自动样本' : '追加样本'}）`] : [`未知 slot ${slot}`]; });
  const handleRun = () => {
    const element = runButtonAreaRef.current as unknown as HTMLElement | null;
    const rect = element?.getBoundingClientRect?.();
    const hit = rect && typeof document !== 'undefined' ? document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) : null;
    onRun(hit ? `${hit.tagName.toLowerCase()}${hit.getAttribute('role') ? ` [role=${hit.getAttribute('role')}]` : ''}` : '无法读取按钮命中元素');
  };
  return <View style={[styles.card, { borderColor: '#7C3AED' }]}>
    <Text style={styles.cardTitle}>C. 原图文字裁图与人工检查</Text>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, padding: 10, borderRadius: 10, backgroundColor: '#F0FDF4' }}><Text style={styles.hint}>候选总数 {all.length}</Text><Text style={styles.hint}>已选择 {draft?.confirmedMappings.filter((item) => item.selectedPaletteSlot !== null && item.selectedPaletteSlot !== undefined).length ?? 0}</Text><Text style={styles.hint}>已确认 {confirmedCount}</Text><Text style={styles.hint}>未确认 {unconfirmedCount}</Text><Text style={styles.hint}>可写入 {writablePlan?.writable.length ?? 0}</Text><Text style={styles.hint}>已写入 {draft?.writtenReferenceSwatchIds?.length ?? 0}</Text><Text style={styles.hint}>冲突 {conflictCount}</Text><Text style={styles.hint}>已忽略 {ignoredCount}</Text><Text style={styles.hint}>无效样本 {writablePlan?.skipped.filter((item) => item.reason.includes('样本')).length ?? 0}</Text></View>
    <View style={{ gap: 5, padding: 10, borderRadius: 10, backgroundColor: '#FFF7ED' }}><Text style={styles.candidateTitle}>写入参考色摘要</Text><Text style={styles.hint}>{confirmedSummary.length ? confirmedSummary.join('；') : '尚无已确认的 code → slot 绑定。'}</Text><PrimaryButton label={`写入已确认参考色（${writablePlan?.writable.length ?? 0}）`} onPress={onWriteReferences} disabled={!writablePlan?.writable.length || referenceWriteState === 'writing'} /><Text style={!writablePlan?.writable.length ? styles.error : styles.hint}>{writablePlan?.writable.length ? '可部分写入；未确认候选不会阻止本次写入。' : (writablePlan?.confirmedIds.length ? writablePlan.skipped.map((item) => item.reason).join('；') : '尚未确认任何色号。')}</Text></View>
    <Text style={styles.hint}>每一张文字 PNG 都从原始图片像素直接裁剪并实际放大；当前页面的缩放、平移和浏览器尺寸不会影响它。默认 OCR 仅读取左侧色号范围。</Text>
    <View style={styles.toolbar}>
      <PrimaryButton label="生成可读文字预览" variant="secondary" onPress={onGenerate} disabled={!draft} />
      <PrimaryButton label={reviewed ? '文字裁图已确认' : '确认文字裁图清晰'} variant="secondary" onPress={onReviewed} disabled={validPreviewCount === 0 || reviewed} />
      <View ref={runButtonAreaRef}><PrimaryButton label={runActive ? `正在识别 ${ocrState.current} / ${ocrState.total}` : '运行 OCR（含启动诊断）'} variant={reviewed && validPreviewCount > 0 ? 'primary' : 'secondary'} onPress={handleRun} disabled={runActive} /></View>
      <PrimaryButton label="取消 OCR" variant="secondary" onPress={onCancel} disabled={!runActive} />
      <PrimaryButton label="批量确认高置信度" variant="secondary" onPress={onBatchConfirm} disabled={confirmedCount + ignoredCount >= all.length} />
      {(['all', 'light', 'grid', 'ocr-error', 'unconfirmed'] as PreviewFilter[]).map((value) => <PrimaryButton key={value} label={value === 'all' ? '全部' : value === 'light' ? '浅色卡片' : value === 'grid' ? '网格推断' : value === 'ocr-error' ? 'OCR/预览失败' : '未确认'} variant="secondary" onPress={() => onFilter(value)} />)}
    </View>
    <Text style={reviewed && validPreviewCount > 0 ? styles.hint : styles.error}>{runHint}</Text>
    {__DEV__ ? <View style={{ gap: 3, padding: 10, borderRadius: 10, backgroundColor: '#EEF2FF' }}><Text style={styles.candidateTitle}>OCR 与参考色写入诊断</Text><Text selectable style={styles.hint}>{JSON.stringify({ 'runOcr click received': ocrState.clickReceivedAt !== null, clickAt: ocrState.clickReceivedAt, domHit: ocrState.domHit, phase: ocrState.phase, candidateTotal: all.length, validPreviews: validPreviewCount, previewInvalid: invalidPreviewCount, current: `${ocrState.current}/${ocrState.total}`, currentCandidate: ocrState.currentCandidateNumber, image: ocrState.imageWidth ? `${ocrState.imageWidth}×${ocrState.imageHeight}, ${ocrState.imageBytes} bytes` : null, progress: `${ocrState.progress}%`, succeeded: ocrState.succeeded, failed: ocrState.failed, skipped: ocrState.skipped, workerExists: ocrState.workerExists, disabledReason: ocrState.disabledReason, lastEarlyReturn: ocrState.lastEarlyReturn, lastError: ocrState.lastError, confirmedCandidateIds: (draft?.confirmedMappings ?? []).filter((item) => confirmedSlot(item) !== null).map((item) => item.swatchId), writableCandidateIds: writablePlan?.writable.map((item) => item.swatchId) ?? [], writeDisabledReason: writablePlan?.writable.length ? null : (writablePlan?.confirmedIds.length ? writablePlan.skipped.map((item) => item.reason) : '尚未确认任何色号'), referenceWriteState, profileRevision: referenceProfile?.updatedAt ?? null, projectId: draft?.projectId ?? null, sourceImageFingerprint: draft?.sourceImageFingerprint ?? null, lastReferenceWrite }, null, 2)}</Text></View> : null}
    <Text style={validPreviewCount > 0 ? styles.hint : styles.error}>{validPreviewCount > 0 ? (reviewed ? '已检查：可识别有效预览；仍需人工确认 OCR 候选和 slot。' : '请逐项检查放大文字预览后，点击“确认文字裁图清晰”。') : '没有有效文字预览（preview-invalid）；OCR 已保持禁用。'}</Text>
    <View style={{ gap: 14 }}>
      {visible.map((swatch, index) => {
        const bundle = bundles[swatch.id]; const ocr = draft?.ocrCandidates.find((item) => item.swatchId === swatch.id); const mapping = draft?.confirmedMappings.find((item) => item.swatchId === swatch.id);
        const suggestedEntry = ocr?.suggestedPaletteSlot === null || ocr?.suggestedPaletteSlot === undefined ? null : palette.find((entry) => entry.slot === ocr.suggestedPaletteSlot) ?? null;
        const selectedSlot = mapping?.selectedPaletteSlot ?? mapping?.paletteSlot ?? null;
        const selectedEntry = selectedSlot === null ? null : palette.find((entry) => entry.slot === selectedSlot) ?? null;
        const boundSlot = mapping ? confirmedSlot(mapping) : null;
        const boundEntry = boundSlot === null ? null : palette.find((entry) => entry.slot === boundSlot) ?? null;
        const confirmationStatus = mapping?.confirmationStatus ?? (mapping?.state === 'confirmed' ? 'confirmed' : mapping?.state === 'ignored' ? 'ignored' : 'unconfirmed');
        const original = bundle?.source; const enlarged = bundle?.enlargedColor; const grayscale = bundle?.grayscale; const binary = bundle?.binary;
        const cropInfo = original ? `源像素 ${bundle!.sourceRect.x}, ${bundle!.sourceRect.y}, ${original.metadata.width}×${original.metadata.height}；放大 ${bundle!.scale}× → ${enlarged!.metadata.width}×${enlarged!.metadata.height}` : '未生成';
        return <View key={swatch.id} style={{ gap: 8, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: '#D8DCE5', backgroundColor: '#FBFCFE' }}>
          <Text style={styles.candidateTitle}>#{all.findIndex((item) => item.id === swatch.id) + 1} · {swatch.source ?? 'direct-detection'} · {ocr?.previewStatus ?? 'pending'} · 建议 {ocr?.normalizedText ?? '—'} · slot {boundSlot ?? selectedSlot ?? ocr?.suggestedPaletteSlot ?? '—'}</Text>
          <Text selectable style={styles.hint}>{cropInfo}；原图 PNG {original?.metadata.mimeType ?? '—'} / {original?.metadata.byteSize ?? 0} bytes；预处理：{bundle?.foregroundMode ?? '—'}，OCR 输入：二值 PNG。</Text>
          {ocr?.previewError ? <Text style={styles.error}>{ocr.previewError}</Text> : null}
          <View style={{ gap: 5, padding: 10, borderRadius: 10, backgroundColor: '#F8FAFC' }}>
            <Text style={styles.candidateTitle}>{confirmationStatus === 'confirmed' && boundEntry ? `${boundEntry.code} · slot ${boundEntry.slot} · 已确认` : suggestedEntry ? `建议 ${suggestedEntry.code} · slot ${suggestedEntry.slot} · 等待确认` : '等待选择 PaletteEntry'}</Text>
            <Text style={styles.candidateTitle}>OCR 原文：{ocr?.rawText || '—'} · 标准化：{ocr?.normalizedText || '—'} · 置信度：{Math.round((ocr?.confidence ?? 0) * 100)}%</Text>
            <Text style={styles.hint}>建议：{suggestedEntry ? `${suggestedEntry.code} · slot ${suggestedEntry.slot}` : '无精确匹配，需手工选择'} · 已选择：{selectedEntry ? `${selectedEntry.code} · slot ${selectedEntry.slot}` : '未选择'} · 已确认：{boundEntry ? `${boundEntry.code} · slot ${boundEntry.slot}` : '尚未确认'} · 状态：{confirmationStatus === 'confirmed' ? '已确认' : confirmationStatus === 'ignored' ? '已忽略' : '未确认'}</Text>
            <View style={styles.toolbar}>
              <PrimaryButton label={selectedEntry ? `选择色号：${selectedEntry.code} · slot ${selectedEntry.slot}` : '选择 PaletteEntry 色号'} variant="secondary" onPress={() => setSlotPickerSwatchId(swatch.id)} />
              <PrimaryButton label="确认绑定" variant="secondary" onPress={() => onMappingChange(swatch.id, { selectedPaletteSlot: selectedEntry?.slot ?? suggestedEntry?.slot ?? null, confirmedPaletteSlot: selectedEntry?.slot ?? suggestedEntry?.slot ?? null, state: 'confirmed' })} disabled={(!selectedEntry && !suggestedEntry) || confirmationStatus === 'confirmed'} />
              <PrimaryButton label="忽略" variant="secondary" onPress={() => onMappingChange(swatch.id, { state: 'ignored', paletteSlot: null, selectedPaletteSlot: null })} disabled={confirmationStatus === 'ignored'} />
              <PrimaryButton label="清除确认" variant="secondary" onPress={() => onMappingChange(swatch.id, { state: 'pending', paletteSlot: selectedEntry?.slot ?? null, confirmedPaletteSlot: null, confirmedAt: null })} disabled={boundSlot === null && confirmationStatus !== 'confirmed'} />
            </View>
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, alignItems: 'flex-start' }}>
            <PreviewTile label="完整色卡" crop={swatchCrops[swatch.id]} width={180} onPress={() => open(swatch.id, 'source')} />
            <PreviewTile label="原始文字" crop={original} width={220} onPress={() => open(swatch.id, 'source')} />
            <PreviewTile label="放大文字" crop={enlarged} width={280} onPress={() => open(swatch.id, 'enlarged-color')} />
            <PreviewTile label="灰度" crop={grayscale} width={220} onPress={() => open(swatch.id, 'grayscale')} />
            <PreviewTile label="Otsu 二值" crop={binary} width={220} onPress={() => open(swatch.id, 'binary')} />
          </View>
        </View>;
      })}
    </View>
    <Modal transparent visible={slotPickerSwatchId !== null} animationType="fade" onRequestClose={() => setSlotPickerSwatchId(null)}>
      <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,.55)', padding: 24, justifyContent: 'center', alignItems: 'center' }}><View style={{ width: '100%', maxWidth: 560, maxHeight: '82%', gap: 10, padding: 16, borderRadius: 16, backgroundColor: '#FFFFFF' }}><Text style={styles.cardTitle}>选择 PaletteEntry</Text><Text style={styles.hint}>色卡档案：{paletteProfileId}。这里只保存“已选择”；仍需点击候选卡的“确认绑定”才会保存稳定 slot 并计入写入。</Text><View style={{ gap: 8, maxHeight: 480, overflow: 'scroll' as never }}>{palette.map((entry) => <PrimaryButton key={entry.slot} label={`${entry.code} · slot ${entry.slot} · ${entry.displayColor} · ${entry.paletteProfileId}`} variant={(pickerMapping?.selectedPaletteSlot ?? pickerMapping?.paletteSlot) === entry.slot ? 'primary' : 'secondary'} onPress={() => { if (slotPickerSwatchId) onMappingChange(slotPickerSwatchId, { selectedPaletteSlot: entry.slot, paletteSlot: entry.slot, state: 'pending' }); setSlotPickerSwatchId(null); }} />)}</View><PrimaryButton label="关闭" variant="secondary" onPress={() => setSlotPickerSwatchId(null)} /></View></View>
    </Modal>
    <Modal transparent visible={Boolean(modal && currentImage)} animationType="fade" onRequestClose={() => onModal(null)}>
      <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,.72)', padding: 24, justifyContent: 'center', alignItems: 'center', gap: 12 }}>
        <Text style={{ color: '#FFFFFF', fontWeight: '800' }}>文字预览 · {modal ? `${modal.variant} · ${Math.round(modal.zoom * 100)}%` : ''}</Text>
        {currentImage ? <Image source={{ uri: currentImage.dataUrl }} resizeMode="contain" style={{ width: Math.min(900, currentImage.metadata.width * (modal?.zoom ?? 2)), height: Math.min(650, currentImage.metadata.height * (modal?.zoom ?? 2)), backgroundColor: '#FFFFFF' }} /> : null}
        <View style={styles.toolbar}>
          {[2, 4, 8].map((zoom) => <PrimaryButton key={zoom} label={`${zoom * 100}%`} variant="secondary" onPress={() => modal && onModal({ ...modal, zoom })} />)}
          <PrimaryButton label="上一个" variant="secondary" onPress={() => modal && visible.length && onModal({ ...modal, swatchId: visible[movePreviewIndex(modalIndex, visible.length, -1)]?.id ?? modal.swatchId })} />
          <PrimaryButton label="下一个" variant="secondary" onPress={() => modal && visible.length && onModal({ ...modal, swatchId: visible[movePreviewIndex(modalIndex, visible.length, 1)]?.id ?? modal.swatchId })} />
          <PrimaryButton label="关闭（Esc）" variant="secondary" onPress={() => onModal(null)} />
        </View>
      </View>
    </Modal>
  </View>;
}

function PreviewTile({ label, crop, width, onPress }: { label: string; crop?: ReadablePngCrop; width: number; onPress: () => void }) {
  return <Pressable onPress={onPress} style={{ width, gap: 4, cursor: 'zoom-in' as never }} disabled={!crop}>
    <Text style={styles.hint}>{label}</Text>
    {crop ? <Image source={{ uri: crop.dataUrl }} resizeMode="contain" style={{ width, height: 170, borderRadius: 8, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#CBD5E1' }} /> : <View style={{ width, height: 80, borderRadius: 8, backgroundColor: '#E2E8F0', justifyContent: 'center', alignItems: 'center' }}><Text style={styles.hint}>无效预览</Text></View>}
  </Pressable>;
}
const styles = StyleSheet.create({
  title: { color: colors.text, fontSize: 28, fontWeight: '800' }, hint: { color: colors.mutedText, lineHeight: 20 }, error: { color: '#B42318', lineHeight: 21 }, message: { marginTop: spacing.md, color: '#0C4A8A', lineHeight: 20 }, card: { marginTop: spacing.lg, padding: spacing.md, gap: spacing.sm, borderWidth: 1, borderColor: colors.border, borderRadius: 18, backgroundColor: colors.surface }, cardTitle: { color: colors.text, fontSize: 17, fontWeight: '800' }, toolbar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm }, writeSummary: { gap: spacing.sm, marginTop: spacing.sm, padding: spacing.sm, borderRadius: 12, backgroundColor: '#ECFDF5', borderWidth: 1, borderColor: '#86EFAC' }, viewport: { height: 460, backgroundColor: '#E8EEF5', borderRadius: 12, overflow: 'hidden', position: 'relative', touchAction: 'none' as never }, image: { position: 'absolute' }, overlay: { position: 'absolute', left: 0, top: 0, zIndex: 2 }, swatchHitArea: { position: 'absolute', zIndex: 3, cursor: 'pointer' as never, touchAction: 'none' as never }, handle: { position: 'absolute', width: HANDLE_SIZE, height: HANDLE_SIZE, borderRadius: HANDLE_SIZE / 2, backgroundColor: '#FFFFFF', borderWidth: 4, borderColor: '#102A43', zIndex: 5, elevation: 5, shadowColor: '#000', shadowOpacity: .35, shadowRadius: 4, cursor: 'grab' as never, touchAction: 'none' as never }, cropPreview: { width: '100%', height: 130, borderRadius: 10, backgroundColor: '#F8FAFC' }, textPreview: { width: 180, height: 55, borderRadius: 8, backgroundColor: '#F8FAFC' }, swatchPreview: { width: 110, height: 80, borderRadius: 8, backgroundColor: '#F8FAFC' }, selectedCandidate: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, alignItems: 'center', padding: spacing.sm, borderRadius: 12, backgroundColor: '#F8FAFC' }, largeColorPreview: { width: 48, height: 48, borderRadius: 12, borderWidth: 1, borderColor: colors.border }, thumbnailList: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }, thumbnail: { width: 74, minHeight: 82, padding: 4, borderWidth: 1, borderColor: colors.border, borderRadius: 10, alignItems: 'center', gap: 2 }, thumbnailSelected: { borderColor: '#B45309', borderWidth: 2, backgroundColor: '#FFF7ED' }, thumbnailImage: { width: 62, height: 52, borderRadius: 6 }, thumbnailLabel: { color: colors.text, fontWeight: '800' }, filteredList: { gap: 3, padding: spacing.sm, borderRadius: 10, backgroundColor: '#F1F5F9' }, candidate: { flexDirection: 'row', gap: spacing.sm, paddingTop: spacing.md, borderTopWidth: 1, borderTopColor: colors.border }, colorPreview: { width: 38, height: 38, borderRadius: 10, borderWidth: 1, borderColor: colors.border }, candidateBody: { flex: 1, gap: 4 }, candidateTitle: { color: colors.text, fontWeight: '800' }, debug: { marginTop: spacing.lg, padding: spacing.md, borderRadius: 12, backgroundColor: '#102A43', gap: spacing.sm }, debugText: { color: '#E8F1FF', fontFamily: Platform.select({ web: 'monospace', default: undefined }), fontSize: 12, lineHeight: 17 },
});
