import { NativeProjectAnalysisStorage } from './project-analysis-storage.native';
import type { ProjectAnalysisStorage } from './project-analysis-storage';
export function createProjectAnalysisStorage(): ProjectAnalysisStorage { return new NativeProjectAnalysisStorage(); }
