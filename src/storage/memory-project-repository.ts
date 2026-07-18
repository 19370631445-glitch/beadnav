import type { PatternProject } from '@/types/pattern';
import {
  ProjectConflictError,
  ProjectNotFoundError,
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

/** 用于 Jest 和独立业务测试的内存实现，不会出现在正式页面数据中。 */
export class MemoryProjectRepository implements ProjectRepository {
  private readonly projects = new Map<string, PatternProject>();
  private initialized = false;

  constructor(initialProjects: PatternProject[] = [], private readonly dependencies: ProjectRecordDependencies = {}) {
    initialProjects.forEach((project) => this.projects.set(project.id, cloneProject(project)));
  }

  async initialize(): Promise<void> {
    this.initialized = true;
  }

  async createProject(input: CreateProjectInput): Promise<PatternProject> {
    await this.initialize();
    const project = createProjectRecord(input, this.dependencies);
    if (this.projects.has(project.id)) throw new ProjectConflictError(project.id);
    this.projects.set(project.id, cloneProject(project));
    return cloneProject(project);
  }

  async getProjectById(id: string): Promise<PatternProject | null> {
    await this.initialize();
    const project = this.projects.get(id);
    return project ? cloneProject(project) : null;
  }

  async listProjects(): Promise<PatternProject[]> {
    await this.initialize();
    return sortProjectsByUpdatedAt([...this.projects.values()].map(cloneProject));
  }

  async updateProject(id: string, changes: UpdateProjectChanges): Promise<PatternProject> {
    await this.initialize();
    const existing = this.projects.get(id);
    if (!existing) throw new ProjectNotFoundError(id);
    const updated = applyProjectChanges(existing, changes, this.dependencies.now);
    this.projects.set(id, cloneProject(updated));
    return cloneProject(updated);
  }

  async renameProject(id: string, name: string): Promise<PatternProject> {
    return this.updateProject(id, { name });
  }

  async deleteProject(id: string): Promise<boolean> {
    await this.initialize();
    return this.projects.delete(id);
  }

  /** 暴露给测试以验证 initialize 的幂等调用，不给页面使用。 */
  get isInitialized(): boolean {
    return this.initialized;
  }
}
