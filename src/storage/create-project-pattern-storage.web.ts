import { WebProjectPatternStorage } from './project-pattern-storage.web';
import type { ProjectPatternStorage } from './project-pattern-storage';

export function createProjectPatternStorage(): ProjectPatternStorage { return new WebProjectPatternStorage(); }
