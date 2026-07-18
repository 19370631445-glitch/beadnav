import { WebProjectAnalysisStorage } from './project-analysis-storage.web';
import type { ProjectAnalysisStorage } from './project-analysis-storage';
export function createProjectAnalysisStorage(): ProjectAnalysisStorage { return new WebProjectAnalysisStorage(); }
