import type { PatternMapV1 } from '@/types/pattern';

export interface ProjectPatternStorage {
  initialize(): Promise<void>;
  createEmpty(projectId: string, rows: number, columns: number, calibrationUpdatedAt: string): Promise<PatternMapV1>;
  load(projectId: string): Promise<PatternMapV1 | null>;
  save(projectId: string, map: PatternMapV1): Promise<void>;
  exists(projectId: string): Promise<boolean>;
  delete(projectId: string): Promise<void>;
}
