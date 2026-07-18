import type { PatternMapV1 } from '@/types/pattern';
import { createEmptyPatternMap } from '@/features/pattern/pattern-map-service';
import { validatePatternMap } from '@/features/pattern/pattern-map-validation';
import type { ProjectPatternStorage } from './project-pattern-storage';

export const WEB_PATTERN_DATABASE_NAME = 'beadnav-pattern-data';
export const WEB_PATTERN_DATABASE_VERSION = 1;
export const WEB_PATTERN_OBJECT_STORE = 'patternMaps';

/** Web 端把整张图纸的紧凑 JSON 放进专用 IndexedDB，不放入 localStorage。 */
export class WebProjectPatternStorage implements ProjectPatternStorage {
  private databasePromise: Promise<IDBDatabase> | null = null;
  async initialize() { await this.database(); }
  async createEmpty(projectId: string, rows: number, columns: number, calibrationUpdatedAt: string) { const map = createEmptyPatternMap(projectId, rows, columns, calibrationUpdatedAt); await this.save(projectId, map); return map; }
  async load(projectId: string): Promise<PatternMapV1 | null> { const value = await this.request('readonly', (store) => store.get(projectId)); return value === undefined ? null : validatePatternMap(value); }
  async save(projectId: string, map: PatternMapV1): Promise<void> { if (map.projectId !== projectId) throw new Error('标注数据不属于当前项目。'); await this.request('readwrite', (store) => store.put(validatePatternMap(map), projectId)); }
  async exists(projectId: string) { return (await this.load(projectId)) !== null; }
  async delete(projectId: string) { await this.request('readwrite', (store) => store.delete(projectId)); }
  private async request(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest): Promise<unknown> { const db = await this.database(); return new Promise((resolve, reject) => { const request = operation(db.transaction(WEB_PATTERN_OBJECT_STORE, mode).objectStore(WEB_PATTERN_OBJECT_STORE)); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); }); }
  private database(): Promise<IDBDatabase> { this.databasePromise ??= new Promise((resolve, reject) => { if (typeof indexedDB === 'undefined') { reject(new Error('当前浏览器不支持 IndexedDB，无法保存色号标注。')); return; } const request = indexedDB.open(WEB_PATTERN_DATABASE_NAME, WEB_PATTERN_DATABASE_VERSION); request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains(WEB_PATTERN_OBJECT_STORE)) request.result.createObjectStore(WEB_PATTERN_OBJECT_STORE); }; request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); }); return this.databasePromise; }
}
