import type { PatternMapV1, WorkProgressV1 } from '@/types/pattern';
export interface ProjectProgressStorage { initialize(): Promise<void>; createEmpty(projectId: string, map: PatternMapV1): Promise<WorkProgressV1>; load(projectId: string): Promise<WorkProgressV1 | null>; save(projectId: string, progress: WorkProgressV1): Promise<void>; delete(projectId: string): Promise<void>; }
