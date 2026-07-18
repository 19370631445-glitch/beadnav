import type { ColorReferenceProfileV1, PatternExtractionDraftV1, PatternMapBackupV1 } from '@/types/pattern';

export interface ProjectAnalysisStorage {
  initialize(): Promise<void>;
  loadReferenceProfile(projectId: string): Promise<ColorReferenceProfileV1 | null>;
  saveReferenceProfile(projectId: string, profile: ColorReferenceProfileV1): Promise<void>;
  loadDraft(projectId: string): Promise<PatternExtractionDraftV1 | null>;
  saveDraft(projectId: string, draft: PatternExtractionDraftV1): Promise<void>;
  loadBackup(projectId: string): Promise<PatternMapBackupV1 | null>;
  saveBackup(projectId: string, backup: PatternMapBackupV1): Promise<void>;
  deleteProject(projectId: string): Promise<void>;
}
