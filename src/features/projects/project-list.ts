import type { PatternProject } from '@/types/pattern';
import { sortProjectsByUpdatedAt } from '@/storage/project-record';

/** 返回最近更新的项目；列表为空时返回 null。 */
export function getMostRecentProject(projects: PatternProject[]): PatternProject | null {
  return sortProjectsByUpdatedAt(projects)[0] ?? null;
}
