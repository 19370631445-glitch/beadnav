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
  createdAt: string;
  updatedAt: string;
}

/** Phase 3A 的取样颜色；它只服务本地图例匹配，绝不充当色号身份。 */
export interface RgbColor { r: number; g: number; b: number; a?: number; }
export interface ColorReferenceSample { color: RgbColor; capturedAt: string; }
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
  statistics: PatternExtractionStatistics;
  createdAt: string;
  updatedAt: string;
}
export interface PatternMapBackupV1 { version: 1; projectId: string; previousMap: PatternMapV1; replacedMapUpdatedAt: string; createdAt: string; }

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
