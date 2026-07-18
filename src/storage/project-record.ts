import type { PatternProject } from '@/types/pattern';
import {
  PROJECT_SCHEMA_VERSION,
  ProjectValidationError,
  type CreateProjectInput,
  type UpdateProjectChanges,
} from './project-repository';

export const DEFAULT_BOARD_SIZE = 52;

export interface ProjectRecordDependencies {
  now?: () => string;
  createId?: () => string;
}

/** 将用户输入规范化，避免空名称、前后空格或无效板尺寸写入任一存储实现。 */
export function createProjectRecord(
  input: CreateProjectInput,
  dependencies: ProjectRecordDependencies = {},
): PatternProject {
  const name = normalizeProjectName(input.name);
  const boardRows = normalizeBoardSize(input.boardRows, '拼豆板行数');
  const boardColumns = normalizeBoardSize(input.boardColumns, '拼豆板列数');
  const now = (dependencies.now ?? (() => new Date().toISOString()))();
  const id = input.id?.trim() || (dependencies.createId ?? createProjectId)();

  if (!id) throw new ProjectValidationError('项目 ID 不能为空。');

  return {
    id,
    name,
    createdAt: now,
    updatedAt: now,
    schemaVersion: PROJECT_SCHEMA_VERSION,
    image: null,
    rows: null,
    columns: null,
    gridCalibration: null,
    boardRows,
    boardColumns,
    currentBoard: { row: 1, column: 1 },
    palette: [],
    cells: [],
    completionProgress: { completedCells: 0, totalCells: 0 },
  };
}

/** 只允许 Phase 1A 已定义的元数据变更进入存储层。 */
export function applyProjectChanges(
  project: PatternProject,
  changes: UpdateProjectChanges,
  now: () => string = () => new Date().toISOString(),
): PatternProject {
  const next: PatternProject = {
    ...project,
    currentBoard: { ...project.currentBoard },
    updatedAt: now(),
  };

  if (changes.name !== undefined) next.name = normalizeProjectName(changes.name);
  if (changes.boardRows !== undefined) next.boardRows = normalizeBoardSize(changes.boardRows, '拼豆板行数');
  if (changes.boardColumns !== undefined) next.boardColumns = normalizeBoardSize(changes.boardColumns, '拼豆板列数');
  if (changes.currentBoardRow !== undefined) next.currentBoard.row = normalizePositiveInteger(changes.currentBoardRow, '当前板块行号');
  if (changes.currentBoardColumn !== undefined) next.currentBoard.column = normalizePositiveInteger(changes.currentBoardColumn, '当前板块列号');
  if (changes.image !== undefined) next.image = changes.image ? { ...changes.image } : null;
  if (changes.rows !== undefined) next.rows = normalizeNullableDimension(changes.rows, '图案行数');
  if (changes.columns !== undefined) next.columns = normalizeNullableDimension(changes.columns, '图案列数');
  if (changes.gridCalibration !== undefined) next.gridCalibration = changes.gridCalibration ? cloneCalibration(changes.gridCalibration) : null;

  return next;
}

export function normalizeProjectName(name: string): string {
  const normalized = name.trim();
  if (!normalized) throw new ProjectValidationError('请输入项目名称。');
  if (normalized.length > 40) throw new ProjectValidationError('项目名称最多 40 个字符。');
  return normalized;
}

export function sortProjectsByUpdatedAt(projects: PatternProject[]): PatternProject[] {
  return [...projects].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function cloneProject(project: PatternProject): PatternProject {
  return {
    ...project,
    image: project.image ? { ...project.image } : null,
    currentBoard: { ...project.currentBoard },
    palette: project.palette.map((color) => ({ ...color })),
    cells: project.cells.map((cell) => ({ ...cell })),
    completionProgress: { ...project.completionProgress },
    gridCalibration: project.gridCalibration ? cloneCalibration(project.gridCalibration) : null,
  };
}

function cloneCalibration(calibration: NonNullable<PatternProject['gridCalibration']>) {
  return { ...calibration, topLeft: { ...calibration.topLeft }, topRight: { ...calibration.topRight }, bottomRight: { ...calibration.bottomRight }, bottomLeft: { ...calibration.bottomLeft } };
}

function normalizeBoardSize(value: number | undefined, label: string): number {
  return normalizePositiveInteger(value ?? DEFAULT_BOARD_SIZE, label);
}

function normalizePositiveInteger(value: number, label: string): number {
  if (!Number.isInteger(value) || value <= 0 || value > 500) {
    throw new ProjectValidationError(`${label}必须是 1 到 500 之间的整数。`);
  }
  return value;
}

function normalizeNullableDimension(value: number | null, label: string): number | null {
  if (value === null) return null;
  return normalizePositiveInteger(value, label);
}

function createProjectId(): string {
  return `project-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
