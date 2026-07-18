import type { PatternProject } from '@/types/pattern';
import { ProjectBusyError, type CreateProjectInput, type ProjectRepository } from '@/storage/project-repository';

/** 将连续点击合并为一次创建，避免产生重复项目。 */
export class ProjectCreationCoordinator {
  private inFlight: Promise<PatternProject> | null = null;

  constructor(private readonly repository: ProjectRepository) {}

  get isCreating(): boolean {
    return this.inFlight !== null;
  }

  create(input: CreateProjectInput): Promise<PatternProject> {
    if (this.inFlight) throw new ProjectBusyError();
    const task = this.repository.createProject(input);
    this.inFlight = task;
    void task.then(
      () => { this.inFlight = null; },
      () => { this.inFlight = null; },
    );
    return task;
  }
}
