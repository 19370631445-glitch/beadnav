import { SQLiteProjectRepository } from './sqlite-project-repository.native';
import type { ProjectRepository } from './project-repository';

/** Metro 在 Android/iOS 构建时自动选择此文件。 */
export function createProjectRepository(): ProjectRepository {
  return new SQLiteProjectRepository();
}
