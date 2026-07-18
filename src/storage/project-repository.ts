import type { PatternProject, ProjectImageMetadata } from '@/types/pattern';

export const PROJECT_SCHEMA_VERSION = 3;

export interface CreateProjectInput {
  name: string;
  boardRows?: number;
  boardColumns?: number;
  /** 仅供受控导入或测试使用；普通页面不会传入。 */
  id?: string;
}

export interface UpdateProjectChanges {
  name?: string;
  boardRows?: number;
  boardColumns?: number;
  currentBoardRow?: number;
  currentBoardColumn?: number;
  image?: ProjectImageMetadata | null;
  rows?: number | null;
  columns?: number | null;
  gridCalibration?: import('@/types/pattern').GridCalibration | null;
}

/** 所有持久化实现都必须遵守的边界。页面不得直接访问 SQL 或 localStorage。 */
export interface ProjectRepository {
  initialize(): Promise<void>;
  createProject(input: CreateProjectInput): Promise<PatternProject>;
  getProjectById(id: string): Promise<PatternProject | null>;
  listProjects(): Promise<PatternProject[]>;
  updateProject(id: string, changes: UpdateProjectChanges): Promise<PatternProject>;
  renameProject(id: string, name: string): Promise<PatternProject>;
  /** 返回 false 表示目标项目不存在，不把它误报为已删除。 */
  deleteProject(id: string): Promise<boolean>;
}

export class ProjectValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProjectValidationError';
  }
}

export class ProjectNotFoundError extends Error {
  constructor(id: string) {
    super(`找不到项目：${id}`);
    this.name = 'ProjectNotFoundError';
  }
}

export class ProjectConflictError extends Error {
  constructor(id: string) {
    super(`项目 ID 已存在：${id}`);
    this.name = 'ProjectConflictError';
  }
}

export class ProjectDataCorruptionError extends Error {
  constructor(message = '本地项目数据无法读取，请勿在确认前清除浏览器数据。') {
    super(message);
    this.name = 'ProjectDataCorruptionError';
  }
}

export class ProjectStorageError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'ProjectStorageError';
  }
}

export class ProjectBusyError extends Error {
  constructor() {
    super('项目正在保存，请勿重复提交。');
    this.name = 'ProjectBusyError';
  }
}
