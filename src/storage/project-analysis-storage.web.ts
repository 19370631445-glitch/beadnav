import type { ColorReferenceProfileBackupV1, ColorReferenceProfileV1, LegendDetectionDraftV1, PatternExtractionDraftV1, PatternMapBackupV1 } from '@/types/pattern';
import type { ProjectAnalysisStorage } from './project-analysis-storage';

const DB = 'beadnav-analysis-data';
const VERSION = 2;
const REFERENCES = 'colorReferenceProfiles';
const DRAFTS = 'patternExtractionDrafts';
const BACKUPS = 'patternMapBackups';
const LEGENDS = 'legendDetectionDrafts';
const REFERENCE_BACKUPS = 'colorReferenceProfileBackups';
const STORES = [REFERENCES, DRAFTS, BACKUPS, LEGENDS, REFERENCE_BACKUPS];

/** Web 分析数据与项目数据分库保存，避免大草稿进入 localStorage。 */
export class WebProjectAnalysisStorage implements ProjectAnalysisStorage {
  private dbPromise: Promise<IDBDatabase> | null = null;
  async initialize() { await this.db(); }
  async loadReferenceProfile(id: string) { return this.read<ColorReferenceProfileV1>(REFERENCES, id); }
  async saveReferenceProfile(id: string, value: ColorReferenceProfileV1) { await this.write(REFERENCES, id, validateReference(value, id)); }
  async loadDraft(id: string) { return this.read<PatternExtractionDraftV1>(DRAFTS, id); }
  async saveDraft(id: string, value: PatternExtractionDraftV1) { await this.write(DRAFTS, id, validateDraft(value, id)); }
  async loadBackup(id: string) { return this.read<PatternMapBackupV1>(BACKUPS, id); }
  async saveBackup(id: string, value: PatternMapBackupV1) { await this.write(BACKUPS, id, value); }
  async loadLegendDraft(id: string) { return this.read<LegendDetectionDraftV1>(LEGENDS, id); }
  async saveLegendDraft(id: string, value: LegendDetectionDraftV1) { await this.write(LEGENDS, id, validateLegendDraft(value, id)); }
  async loadReferenceProfileBackup(id: string) { return this.read<ColorReferenceProfileBackupV1>(REFERENCE_BACKUPS, id); }
  async saveReferenceProfileBackup(id: string, value: ColorReferenceProfileBackupV1) { await this.write(REFERENCE_BACKUPS, id, value); }
  async deleteProject(id: string) { await Promise.all(STORES.map((store) => this.remove(store, id))); }

  private async read<T>(store: string, id: string): Promise<T | null> {
    const db = await this.db();
    return new Promise((resolve, reject) => { const request = db.transaction(store, 'readonly').objectStore(store).get(id); request.onsuccess = () => resolve(request.result === undefined ? null : request.result as T); request.onerror = () => reject(request.error); });
  }
  private async write(store: string, id: string, value: unknown) {
    const db = await this.db();
    // 必须等事务完成才向页面报告“保存成功”；只等 put 请求成功会让紧接的 reload 在少数浏览器中读到旧记录。
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(store, 'readwrite');
      const request = transaction.objectStore(store).put(value, id);
      request.onerror = () => reject(request.error ?? new Error('IndexedDB 写入请求失败。'));
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB 写入事务失败。'));
      transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB 写入事务被取消。'));
    });
  }
  private async remove(store: string, id: string) {
    const db = await this.db();
    await new Promise<void>((resolve, reject) => { const request = db.transaction(store, 'readwrite').objectStore(store).delete(id); request.onsuccess = () => resolve(); request.onerror = () => reject(request.error); });
  }
  private db() {
    this.dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
      if (typeof indexedDB === 'undefined') { reject(new Error('当前浏览器不支持 IndexedDB，无法保存自动分析数据。')); return; }
      const request = indexedDB.open(DB, VERSION);
      request.onupgradeneeded = () => STORES.forEach((store) => { if (!request.result.objectStoreNames.contains(store)) request.result.createObjectStore(store); });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return this.dbPromise;
  }
}
function validateReference(value: ColorReferenceProfileV1, projectId: string) { if (!value || value.version !== 1 || value.projectId !== projectId || !value.samplesByPaletteSlot) throw new Error('本地图例参考色数据已损坏。'); return value; }
function validateDraft(value: PatternExtractionDraftV1, projectId: string) { if (!value || value.version !== 1 || value.projectId !== projectId || value.cells.length !== value.rows * value.columns) throw new Error('本地自动提取草稿已损坏。'); return value; }
function validateLegendDraft(value: LegendDetectionDraftV1, projectId: string) { if (!value || value.version !== 1 || value.projectId !== projectId || !Array.isArray(value.detectedSwatches) || !Array.isArray(value.confirmedMappings)) throw new Error('本地图例检测草稿已损坏。'); return value; }
