import type { ColorReferenceProfileBackupV1, ColorReferenceProfileV1, LegendDetectionDraftV1, PatternExtractionDraftV1, PatternMapBackupV1 } from '@/types/pattern';

export interface ProjectAnalysisStorage {
  initialize(): Promise<void>;
  loadReferenceProfile(projectId: string): Promise<ColorReferenceProfileV1 | null>;
  saveReferenceProfile(projectId: string, profile: ColorReferenceProfileV1): Promise<void>;
  loadDraft(projectId: string): Promise<PatternExtractionDraftV1 | null>;
  saveDraft(projectId: string, draft: PatternExtractionDraftV1): Promise<void>;
  loadBackup(projectId: string): Promise<PatternMapBackupV1 | null>;
  saveBackup(projectId: string, backup: PatternMapBackupV1): Promise<void>;
  loadLegendDraft(projectId: string): Promise<LegendDetectionDraftV1 | null>;
  saveLegendDraft(projectId: string, draft: LegendDetectionDraftV1): Promise<void>;
  loadReferenceProfileBackup(projectId: string): Promise<ColorReferenceProfileBackupV1 | null>;
  saveReferenceProfileBackup(projectId: string, backup: ColorReferenceProfileBackupV1): Promise<void>;
  deleteProject(projectId: string): Promise<void>;
}
