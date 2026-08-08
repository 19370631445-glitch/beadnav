/** 单个拼豆在项目中的完成状态。 */
export type CellStatus = 'pending' | 'completed' | 'uncertain';

/** 色号标签的来源；当前阶段只会使用 manual。 */
export type RecognitionSource = 'manual' | 'ocr' | 'inferred';

/** 图片坐标点，单位为原始图片像素。 */
export interface GridPoint {
  x: number;
  y: number;
}

/** 图案区域的校准结果；Phase 1A 仅保留类型，不处理图片。 */
export interface GridCalibration {
  version: 1;
  topLeft: GridPoint;
  topRight: GridPoint;
  bottomRight: GridPoint;
  bottomLeft: GridPoint;
  sourceImageWidth: number;
  sourceImageHeight: number;
  rows: number;
  columns: number;
  createdAt: string;
  updatedAt: string;
}

/** 调色板中的一个明确色号。displayColor 仅用于显示。 */
export interface PaletteColor {
  id: string;
  code: string;
  displayColor: string;
  expectedCount: number;
  actualCount: number;
}

/** 一个拼豆格子的持久化信息。核心身份始终是完整的 colorCode。 */
export interface PatternCell {
  row: number;
  column: number;
  colorCode: string;
  recognitionSource: RecognitionSource;
  confidence: number;
  status: CellStatus;
}

/**
 * Phase 2A 的图纸标注数据单独保存，不写入 PatternProject 的 projects 记录。
 * slot 是格子数组中的稳定身份；displayColor 只影响显示，绝不参与合并判断。
 */
export interface PaletteEntry {
  id: string;
  slot: number;
  /** 条目必须明确属于当前 PatternMap 绑定的色卡档案。 */
  paletteProfileId: string;
  code: string;
  displayColor: string;
  expectedCount: number | null;
  note: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PatternMapV1 {
  version: 1;
  projectId: string;
  rows: number;
  columns: number;
  calibrationUpdatedAt: string;
  /** 一张图纸只绑定一个色卡档案，避免 H18 的来源丢失。 */
  paletteProfileId: string;
  palette: PaletteEntry[];
  /** row * columns + column；0 是未标注，正数是 PaletteEntry.slot。 */
  cellPaletteSlots: number[];
  createdAt: string;
  updatedAt: string;
}

/** Phase 2C 独立工作进度；只保存完成状态和导航位置，绝不写回 PatternMap。 */
export type NavigationOrder = 'row-major' | 'serpentine' | 'column-major';
export interface WorkProgressV1 {
  version: 1;
  projectId: string;
  rows: number;
  columns: number;
  patternMapUpdatedAt: string;
  /** 稀疏索引集合比 104×104 的逐格对象更紧凑。 */
  completedCellIndices: number[];
  /** 用于发现格子 slot 变更；仅变化的完成格会被安全清除。 */
  slotSnapshot: number[];
  currentBoardRow: number;
  currentBoardColumn: number;
  currentPaletteSlot: number | null;
  selectedCellIndex: number | null;
  navigationOrder: NavigationOrder;
  /**
   * Phase 4.3 的制作撤销栈，只记录空板制作页最近标记完成的格子。
   * 这是向后兼容的可选字段；旧项目读取时按空数组处理，不需要迁移。
   */
  makeUndoHistory?: number[];
  createdAt: string;
  updatedAt: string;
}

/** Phase 3A 的取样颜色；它只服务本地图例匹配，绝不充当色号身份。 */
export interface RgbColor { r: number; g: number; b: number; a?: number; }
/** 未标记来源的旧样本视为人工样本，升级后不会被“替换自动样本”误删。 */
/**
 * 参考色的身份始终是 samplesByPaletteSlot 的稳定 slot；来源元数据只用于审查与失效判断。
 * 旧数据没有 metadata 时仍按人工样本兼容读取，绝不因为升级而丢失。
 */
export interface ColorReferenceSample {
  color: RgbColor;
  /** 冗余记录稳定 slot 便于存储审计；读取仍以 samplesByPaletteSlot 的键为准，兼容旧数据。 */
  paletteSlot?: number;
  capturedAt: string;
  source?: 'manual' | 'legend-auto';
  sourceImageFingerprint?: string;
  sourceBounds?: NormalizedRect;
  sourceSwatchId?: string;
}
export interface ColorReferenceProfileV1 {
  version: 1;
  projectId: string;
  paletteProfileId: string;
  samplesByPaletteSlot: Record<string, ColorReferenceSample[]>;
  samplingRadius: number;
  createdAt: string;
  updatedAt: string;
}

export type ExtractionCellStatus = 'confident' | 'uncertain' | 'unassigned';
export interface ExtractionThresholds { maxDistance: number; minDistanceGap: number; minReferenceSeparation: number; }
export interface PatternExtractionCell {
  index: number;
  sampledColor: RgbColor | null;
  bestPaletteSlot: number | null;
  bestDistance: number | null;
  secondPaletteSlot: number | null;
  secondDistance: number | null;
  confidence: number;
  status: ExtractionCellStatus;
  review: 'none' | 'slot' | 'unassigned';
  reviewPaletteSlot: number | null;
}
/** Phase 3C：人工只修正分析草稿，绝不直接改写 PatternMap。 */
export interface ExtractionCorrectionRecordV1 {
  id: string;
  projectId: string;
  index: number;
  row: number;
  column: number;
  originalPredictedSlot: number | null;
  userConfirmedSlot: number | null;
  sampledColor: RgbColor | null;
  sampledLab: { l: number; a: number; b: number } | null;
  createdAt: string;
}
export interface PatternExtractionStatistics { confident: number; uncertain: number; unassigned: number; elapsedMs: number; averageCellMs: number; byPaletteSlot: Record<string, number>; }
/** 自动分析草稿与 PatternMap、WorkProgress 分库存放，必须由用户审查后才可应用。 */
export interface PatternExtractionDraftV1 {
  version: 1;
  projectId: string;
  rows: number;
  columns: number;
  calibrationUpdatedAt: string;
  sourceImageFingerprint: string;
  referenceProfileUpdatedAt: string;
  patternMapUpdatedAt: string;
  thresholds: ExtractionThresholds;
  cells: PatternExtractionCell[];
  corrections?: ExtractionCorrectionRecordV1[];
  statistics: PatternExtractionStatistics;
  createdAt: string;
  updatedAt: string;
}
export interface PatternMapBackupV1 { version: 1; projectId: string; previousMap: PatternMapV1; replacedMapUpdatedAt: string; createdAt: string; }

/** Phase 3B 图例区域与候选只用于建立参考色；绝不直接写入 PatternMap。 */
export interface NormalizedRect { x: number; y: number; width: number; height: number; }
export interface LegendSwatchCandidate {
  id: string;
  bounds: NormalizedRect;
  center: GridPoint;
  medianColor: RgbColor;
  pixelVariance: number;
  area: number;
  detectionConfidence: number;
  /** 卡片来源，决定页面上的绿色、黄色或手工标识，不参与 slot 身份。 */
  source?: 'direct-detection' | 'grid-inferred' | 'manual';
  cardBounds?: NormalizedRect;
  /** 左侧色号、右侧数量和 OCR 默认范围均独立记录，方便人工核对。 */
  codeBounds?: NormalizedRect;
  countBounds?: NormalizedRect;
  colorSampleBounds?: NormalizedRect;
  reason?: string | null;
}
/** 被图例检测器拒绝的有限诊断项，只用于帮助用户调整框选范围，不会参与 OCR。 */
export interface LegendFilteredCandidate {
  id: string;
  bounds: NormalizedRect;
  reason: 'background-similar' | 'low-saturation' | 'low-contrast' | 'area-too-small' | 'area-too-large' | 'aspect-ratio' | 'merged-with-background' | 'duplicate' | 'outside-grid';
}
export interface LegendOcrCandidate {
  swatchId: string;
  /** OCR 小裁图在原图中的归一化范围，供预览和错误定位使用。 */
  ocrBounds?: NormalizedRect | null;
  rawText: string;
  normalizedText: string | null;
  confidence: number;
  status?: 'pending' | 'success' | 'ocr-error';
  previewStatus?: 'pending' | 'valid' | 'preview-invalid';
  previewError?: string | null;
  /** 未来本地 OCR 使用的预处理输入版本；不参与 slot 身份。 */
  ocrInputVariant?: 'binary' | 'grayscale' | 'enlarged-color';
  errorMessage?: string | null;
  suggestedPaletteSlot: number | null;
  candidatePaletteSlots: number[];
}
export interface LegendConfirmedMapping {
  swatchId: string;
  /** 下拉框仅表示当前选择，尚未点击确认时不能用于写入。 */
  selectedPaletteSlot?: number | null;
  /** 确认绑定后保存的稳定 slot；旧草稿回退使用 paletteSlot。 */
  confirmedPaletteSlot?: number | null;
  confirmationStatus?: 'unconfirmed' | 'confirmed' | 'ignored' | 'conflict';
  confirmedCode?: string | null;
  paletteSlot: number | null;
  state: 'pending' | 'confirmed' | 'ignored';
  sampleMode: 'append' | 'replace-auto' | 'keep-manual';
  confirmedAt: string | null;
}
/** 图片、色卡或框选变化时需要失效，不能把旧候选混入新图例。 */
export interface LegendDetectionDraftV1 {
  version: 1;
  projectId: string;
  sourceImageFingerprint: string;
  paletteUpdatedAt: string;
  legendBounds: NormalizedRect;
  detectedSwatches: LegendSwatchCandidate[];
  filteredCandidates?: LegendFilteredCandidate[];
  /** OCR 前必须由用户明确确认当前检测框。旧草稿缺少该字段时视为未确认。 */
  detectionReviewedAt?: string | null;
  ocrCandidates: LegendOcrCandidate[];
  confirmedMappings: LegendConfirmedMapping[];
  /** 已成功写入参考色的候选 ID；用于刷新后去重，不影响确认状态。 */
  writtenReferenceSwatchIds?: string[];
  createdAt: string;
  updatedAt: string;
}
export interface ColorReferenceProfileBackupV1 {
  version: 1;
  projectId: string;
  previousProfile: ColorReferenceProfileV1 | null;
  replacedProfileUpdatedAt: string | null;
  createdAt: string;
}

/** 当前正在制作的拼豆板位置，使用从 1 开始的坐标。 */
export interface BoardPosition {
  row: number;
  column: number;
}

/** 可直接展示的进度摘要。 */
export interface CompletionProgress {
  completedCells: number;
  totalCells: number;
  lastWorkedAt?: string;
}

/** 图片二进制文件不写入项目记录；这里只保存可跨平台恢复的描述信息。 */
export interface ProjectImageMetadata {
  storageKey: string;
  originalFileName: string;
  mimeType: string;
  fileSize: number;
  width: number;
  height: number;
  importedAt: string;
  source: 'library' | 'camera';
}

/**
 * 统一的项目模型。
 *
 * Phase 1A 只会持久化项目元数据：图片、网格、色号和格子均保持为空。
 * 这样 Native SQLite 与 Web localStorage 向页面返回完全相同的结构，后续阶段
 * 再为图片与格子建立独立的数据表，而不是把大量格子塞进 projects 表。
 */
export interface PatternProject {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  schemaVersion: number;
  /** Phase 1B 起只保存图片元数据；显示地址由 ProjectImageStorage 临时解析。 */
  image: ProjectImageMetadata | null;
  rows: number | null;
  columns: number | null;
  boardRows: number;
  boardColumns: number;
  currentBoard: BoardPosition;
  gridCalibration: GridCalibration | null;
  palette: PaletteColor[];
  cells: PatternCell[];
  completionProgress: CompletionProgress;
}
