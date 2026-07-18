import { Directory, File, Paths } from 'expo-file-system';
import type { PatternMapV1 } from '@/types/pattern';
import { createEmptyPatternMap } from '@/features/pattern/pattern-map-service';
import { validatePatternMap } from '@/features/pattern/pattern-map-validation';
import { safeProjectId } from './project-image-storage-core';
import type { ProjectPatternStorage } from './project-pattern-storage';

/** 原生端每个项目一个 JSON，临时文件写好后再替换，尽量避免中断写入造成损坏。 */
export class NativeProjectPatternStorage implements ProjectPatternStorage {
  async initialize() { this.root().create({ idempotent: true, intermediates: true }); }
  async createEmpty(projectId: string, rows: number, columns: number, calibrationUpdatedAt: string) { const map = createEmptyPatternMap(projectId, rows, columns, calibrationUpdatedAt); await this.save(projectId, map); return map; }
  async load(projectId: string): Promise<PatternMapV1 | null> { const file = this.file(projectId); if (!file.exists) return null; try { return validatePatternMap(JSON.parse(await file.text())); } catch (error) { throw new Error(`无法读取本地色号标注：${error instanceof Error ? error.message : '文件已损坏'}`); } }
  async save(projectId: string, map: PatternMapV1): Promise<void> {
    if (map.projectId !== projectId) throw new Error('标注数据不属于当前项目。');
    const dir = this.directory(projectId); dir.create({ idempotent: true, intermediates: true });
    const target = this.file(projectId); const temporary = new File(dir, 'pattern-map-v1.tmp.json'); const backup = new File(dir, 'pattern-map-v1.backup.json');
    if (temporary.exists) temporary.delete(); if (backup.exists) backup.delete();
    temporary.write(JSON.stringify(validatePatternMap(map)));
    try {
      if (target.exists) target.move(backup);
      temporary.move(target);
      if (backup.exists) backup.delete();
    } catch (error) {
      // 替换失败时尽力还原旧文件，调用方也不会把候选 map 写回页面状态。
      if (target.exists) target.delete();
      if (backup.exists) backup.move(target);
      throw error;
    } finally { if (temporary.exists) temporary.delete(); }
  }
  async exists(projectId: string) { return this.file(projectId).exists; }
  async delete(projectId: string) { const file = this.file(projectId); if (file.exists) file.delete(); }
  private root() { return new Directory(Paths.document, 'beadnav', 'projects'); }
  private directory(projectId: string) { return new Directory(this.root(), safeProjectId(projectId)); }
  private file(projectId: string) { return new File(this.directory(projectId), 'pattern-map-v1.json'); }
}
