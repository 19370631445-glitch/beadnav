import { WebProjectRepository } from './web-project-repository';
import type { ProjectRepository } from './project-repository';

/** Metro 在 Web 构建时自动选择此文件。 */
export function createProjectRepository(): ProjectRepository {
  return new WebProjectRepository();
}
