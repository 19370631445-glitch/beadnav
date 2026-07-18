import { NativeProjectPatternStorage } from './project-pattern-storage.native';
import type { ProjectPatternStorage } from './project-pattern-storage';

export function createProjectPatternStorage(): ProjectPatternStorage { return new NativeProjectPatternStorage(); }
