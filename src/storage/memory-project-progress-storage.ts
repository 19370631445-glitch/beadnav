import type { PatternMapV1, WorkProgressV1 } from '@/types/pattern';
import { createEmptyWorkProgress } from '@/features/workbench/completion-map';
import { validateProgress } from './project-progress-storage.web';
import type { ProjectProgressStorage } from './project-progress-storage';
export class MemoryProjectProgressStorage implements ProjectProgressStorage { private values = new Map<string, WorkProgressV1>(); async initialize() {} async createEmpty(id: string, map: PatternMapV1) { const p = createEmptyWorkProgress(id, map); this.values.set(id, structuredClone(p)); return p; } async load(id: string) { const p = this.values.get(id); return p ? structuredClone(validateProgress(p, id)) : null; } async save(id: string, p: WorkProgressV1) { this.values.set(id, structuredClone(validateProgress(p, id))); } async delete(id: string) { this.values.delete(id); } }
