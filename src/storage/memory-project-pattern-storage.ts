import type { PatternMapV1 } from '@/types/pattern';
import { createEmptyPatternMap } from '@/features/pattern/pattern-map-service';
import { validatePatternMap } from '@/features/pattern/pattern-map-validation';
import type { ProjectPatternStorage } from './project-pattern-storage';

export class MemoryProjectPatternStorage implements ProjectPatternStorage {
  private readonly maps = new Map<string, PatternMapV1>();
  async initialize() {}
  async createEmpty(projectId: string, rows: number, columns: number, calibrationUpdatedAt: string) { const map = createEmptyPatternMap(projectId, rows, columns, calibrationUpdatedAt); this.maps.set(projectId, map); return structuredClone(map); }
  async load(projectId: string) { const map = this.maps.get(projectId); return map ? structuredClone(validatePatternMap(map)) : null; }
  async save(projectId: string, map: PatternMapV1) { if (map.projectId !== projectId) throw new Error('标注数据不属于当前项目。'); this.maps.set(projectId, structuredClone(validatePatternMap(map))); }
  async exists(projectId: string) { return this.maps.has(projectId); }
  async delete(projectId: string) { this.maps.delete(projectId); }
}
