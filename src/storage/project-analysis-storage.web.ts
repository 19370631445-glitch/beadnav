import type { ColorReferenceProfileV1, PatternExtractionDraftV1, PatternMapBackupV1 } from '@/types/pattern';
import type { ProjectAnalysisStorage } from './project-analysis-storage';

const DB = 'beadnav-analysis-data', VERSION = 1, REFERENCES = 'colorReferenceProfiles', DRAFTS = 'patternExtractionDrafts', BACKUPS = 'patternMapBackups';
export class WebProjectAnalysisStorage implements ProjectAnalysisStorage {
  private dbPromise: Promise<IDBDatabase> | null = null;
  async initialize() { await this.db(); }
  async loadReferenceProfile(id: string) { return this.read<ColorReferenceProfileV1>(REFERENCES, id); }
  async saveReferenceProfile(id: string, value: ColorReferenceProfileV1) { await this.write(REFERENCES, id, validateReference(value, id)); }
  async loadDraft(id: string) { return this.read<PatternExtractionDraftV1>(DRAFTS, id); }
  async saveDraft(id: string, value: PatternExtractionDraftV1) { await this.write(DRAFTS, id, validateDraft(value, id)); }
  async loadBackup(id: string) { return this.read<PatternMapBackupV1>(BACKUPS, id); }
  async saveBackup(id: string, value: PatternMapBackupV1) { await this.write(BACKUPS, id, value); }
  async deleteProject(id: string) { await Promise.all([REFERENCES, DRAFTS, BACKUPS].map((store) => this.remove(store, id))); }
  private async read<T>(store: string, id: string): Promise<T | null> { const db = await this.db(); return new Promise((resolve, reject) => { const request = db.transaction(store, 'readonly').objectStore(store).get(id); request.onsuccess = () => resolve(request.result === undefined ? null : request.result as T); request.onerror = () => reject(request.error); }); }
  private async write(store: string, id: string, value: unknown) { const db = await this.db(); await new Promise<void>((resolve, reject) => { const request = db.transaction(store, 'readwrite').objectStore(store).put(value, id); request.onsuccess = () => resolve(); request.onerror = () => reject(request.error); }); }
  private async remove(store: string, id: string) { const db = await this.db(); await new Promise<void>((resolve, reject) => { const request = db.transaction(store, 'readwrite').objectStore(store).delete(id); request.onsuccess = () => resolve(); request.onerror = () => reject(request.error); }); }
  private db() { this.dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => { if (typeof indexedDB === 'undefined') { reject(new Error('当前浏览器不支持 IndexedDB，无法保存自动提取草稿。')); return; } const request = indexedDB.open(DB, VERSION); request.onupgradeneeded = () => [REFERENCES, DRAFTS, BACKUPS].forEach((store) => { if (!request.result.objectStoreNames.contains(store)) request.result.createObjectStore(store); }); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); }); return this.dbPromise; }
}
function validateReference(value: ColorReferenceProfileV1, projectId: string) { if (!value || value.version !== 1 || value.projectId !== projectId || !value.samplesByPaletteSlot) throw new Error('本地图例参考色数据已损坏。'); return value; }
function validateDraft(value: PatternExtractionDraftV1, projectId: string) { if (!value || value.version !== 1 || value.projectId !== projectId || value.cells.length !== value.rows * value.columns) throw new Error('本地自动提取草稿已损坏。'); return value; }
