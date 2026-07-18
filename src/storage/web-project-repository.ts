import type { PatternProject } from '@/types/pattern';
import {
  PROJECT_SCHEMA_VERSION,
  ProjectConflictError,
  ProjectDataCorruptionError,
  ProjectNotFoundError,
  ProjectStorageError,
  type CreateProjectInput,
  type ProjectRepository,
  type UpdateProjectChanges,
} from './project-repository';
import {
  applyProjectChanges,
  cloneProject,
  createProjectRecord,
  sortProjectsByUpdatedAt,
  type ProjectRecordDependencies,
} from './project-record';

/** Web 端项目元数据唯一使用的 localStorage key。 */
export const WEB_PROJECTS_STORAGE_KEY = 'beadnav.projects.v2';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

interface ProjectStorageEnvelope {
  schemaVersion: number;
  projects: PatternProject[];
}

/**
 * Web 端的临时本地持久化实现。
 * 它刻意只存在于这个文件中，页面与业务层不会直接读取 localStorage。
 */
export class WebProjectRepository implements ProjectRepository {
  private initialized = false;

  constructor(
    private readonly storage: StorageLike = getBrowserStorage(),
    private readonly dependencies: ProjectRecordDependencies = {},
  ) {}

  async initialize(): Promise<void> {
    if (this.initialized) return;
    const raw = this.readRaw();
    if (raw === null) this.initializeOrMigrate();
    else this.parseEnvelope(raw);
    this.initialized = true;
  }

  async createProject(input: CreateProjectInput): Promise<PatternProject> {
    const envelope = await this.readEnvelope();
    const project = createProjectRecord(input, this.dependencies);
    if (envelope.projects.some((item) => item.id === project.id)) throw new ProjectConflictError(project.id);
    envelope.projects.push(project);
    this.writeEnvelope(envelope);
    return cloneProject(project);
  }

  async getProjectById(id: string): Promise<PatternProject | null> {
    const envelope = await this.readEnvelope();
    const project = envelope.projects.find((item) => item.id === id);
    return project ? cloneProject(project) : null;
  }

  async listProjects(): Promise<PatternProject[]> {
    const envelope = await this.readEnvelope();
    return sortProjectsByUpdatedAt(envelope.projects.map(cloneProject));
  }

  async updateProject(id: string, changes: UpdateProjectChanges): Promise<PatternProject> {
    const envelope = await this.readEnvelope();
    const index = envelope.projects.findIndex((item) => item.id === id);
    if (index === -1) throw new ProjectNotFoundError(id);
    const updated = applyProjectChanges(envelope.projects[index], changes, this.dependencies.now);
    envelope.projects[index] = updated;
    this.writeEnvelope(envelope);
    return cloneProject(updated);
  }

  async renameProject(id: string, name: string): Promise<PatternProject> {
    return this.updateProject(id, { name });
  }

  async deleteProject(id: string): Promise<boolean> {
    const envelope = await this.readEnvelope();
    const nextProjects = envelope.projects.filter((item) => item.id !== id);
    if (nextProjects.length === envelope.projects.length) return false;
    this.writeEnvelope({ ...envelope, projects: nextProjects });
    return true;
  }

  private async readEnvelope(): Promise<ProjectStorageEnvelope> {
    await this.initialize();
    const raw = this.readRaw();
    if (raw === null) throw new ProjectStorageError('浏览器本地存储不可用，请检查隐私模式或存储权限。');
    return this.parseEnvelope(raw);
  }

  private readRaw(): string | null {
    try {
      return this.storage.getItem(WEB_PROJECTS_STORAGE_KEY);
    } catch (error) {
      throw new ProjectStorageError('无法读取浏览器本地项目数据。', { cause: error });
    }
  }

  private writeEnvelope(envelope: ProjectStorageEnvelope): void {
    try {
      this.storage.setItem(WEB_PROJECTS_STORAGE_KEY, JSON.stringify(envelope));
    } catch (error) {
      throw new ProjectStorageError('无法保存项目到浏览器本地存储。', { cause: error });
    }
  }

  /** v1 没有可用的跨平台图片资产，升级时保留项目并明确清空旧 imageUri。 */
  private initializeOrMigrate(): void {
    const legacy = this.storage.getItem('beadnav.projects.v1');
    if (!legacy) {
      this.writeEnvelope({ schemaVersion: PROJECT_SCHEMA_VERSION, projects: [] });
      return;
    }
    let parsed: { projects?: (Partial<PatternProject> & { imageUri?: unknown })[] };
    try { parsed = JSON.parse(legacy) as typeof parsed; } catch { throw new ProjectDataCorruptionError(); }
    if (!Array.isArray(parsed.projects)) throw new ProjectDataCorruptionError();
    const projects = parsed.projects.map((legacyProject) => ({ ...legacyProject, schemaVersion: PROJECT_SCHEMA_VERSION, image: null, gridCalibration: null })) as PatternProject[];
    if (!projects.every(isStoredProject)) throw new ProjectDataCorruptionError();
    this.writeEnvelope({ schemaVersion: PROJECT_SCHEMA_VERSION, projects });
  }

  private parseEnvelope(raw: string): ProjectStorageEnvelope {
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      throw new ProjectDataCorruptionError('浏览器中的 BeadNav 项目数据已损坏，尚未自动删除它。');
    }

    if (!isStorageEnvelope(value)) {
      throw new ProjectDataCorruptionError('浏览器中的 BeadNav 项目数据格式无效，尚未自动删除它。');
    }
    if (value.schemaVersion === 2) return this.migrateV2(value);
    if (value.schemaVersion !== PROJECT_SCHEMA_VERSION) {
      throw new ProjectDataCorruptionError(`不支持的项目数据版本：${value.schemaVersion}。`);
    }
    return { schemaVersion: value.schemaVersion, projects: value.projects.map(cloneProject) };
  }

  private migrateV2(value: { projects: unknown[] }): ProjectStorageEnvelope {
    const projects = value.projects.map((project) => ({ ...(project as object), schemaVersion: 3, gridCalibration: null })) as PatternProject[];
    if (!projects.every(isStoredProject)) throw new ProjectDataCorruptionError('旧项目数据格式无效，尚未自动删除。');
    const migrated = { schemaVersion: PROJECT_SCHEMA_VERSION, projects }; this.writeEnvelope(migrated); return migrated;
  }
}

function getBrowserStorage(): StorageLike {
  if (typeof localStorage === 'undefined') {
    throw new ProjectStorageError('当前环境不支持浏览器本地存储。');
  }
  return localStorage;
}

function isStorageEnvelope(value: unknown): value is ProjectStorageEnvelope {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as { schemaVersion?: unknown; projects?: unknown };
  return (
    typeof candidate.schemaVersion === 'number' &&
    Array.isArray(candidate.projects)
  );
}

function isStoredProject(value: unknown): value is PatternProject {
  if (!value || typeof value !== 'object') return false;
  const project = value as Partial<PatternProject>;
  return (
    typeof project.id === 'string' &&
    typeof project.name === 'string' &&
    typeof project.createdAt === 'string' &&
    typeof project.updatedAt === 'string' &&
    project.schemaVersion === PROJECT_SCHEMA_VERSION &&
    (project.image === null || isImageMetadata(project.image)) &&
    (project.gridCalibration === null || isCalibration(project.gridCalibration)) &&
    typeof project.boardRows === 'number' &&
    typeof project.boardColumns === 'number' &&
    typeof project.currentBoard?.row === 'number' &&
    typeof project.currentBoard?.column === 'number' &&
    Array.isArray(project.palette) &&
    Array.isArray(project.cells) &&
    typeof project.completionProgress?.completedCells === 'number' &&
    typeof project.completionProgress?.totalCells === 'number'
  );
}

function isCalibration(value: unknown): boolean { if (!value || typeof value !== 'object') return false; const c=value as Record<string,unknown>; const p=(v:unknown)=>!!v&&typeof v==='object'&&typeof (v as Record<string,unknown>).x==='number'&&typeof (v as Record<string,unknown>).y==='number'; return c.version===1&&typeof c.sourceImageWidth==='number'&&typeof c.sourceImageHeight==='number'&&typeof c.rows==='number'&&typeof c.columns==='number'&&typeof c.createdAt==='string'&&typeof c.updatedAt==='string'&&p(c.topLeft)&&p(c.topRight)&&p(c.bottomRight)&&p(c.bottomLeft); }

function isImageMetadata(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const image = value as Record<string, unknown>;
  return typeof image.storageKey === 'string' && typeof image.originalFileName === 'string' &&
    typeof image.mimeType === 'string' && typeof image.fileSize === 'number' &&
    typeof image.width === 'number' && typeof image.height === 'number' &&
    typeof image.importedAt === 'string' && (image.source === 'library' || image.source === 'camera');
}
