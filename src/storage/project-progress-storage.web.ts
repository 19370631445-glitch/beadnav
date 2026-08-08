import type { PatternMapV1, WorkProgressV1 } from '@/types/pattern';
import { createEmptyWorkProgress } from '@/features/workbench/completion-map';
import type { ProjectProgressStorage } from './project-progress-storage';

const DB = 'beadnav-progress-data';
const STORE = 'workProgress';
const MAKE_UNDO_LIMIT = 40;

export class WebProjectProgressStorage implements ProjectProgressStorage {
  private dbPromise: Promise<IDBDatabase> | null = null;

  async initialize() { await this.db(); }

  async createEmpty(projectId: string, map: PatternMapV1) {
    const progress = createEmptyWorkProgress(projectId, map);
    await this.save(projectId, progress);
    return progress;
  }

  async load(projectId: string) {
    const value = await this.request('readonly', (store) => store.get(projectId));
    return value === undefined ? null : validateProgress(value, projectId);
  }

  async save(projectId: string, progress: WorkProgressV1) {
    await this.request('readwrite', (store) => store.put(validateProgress(progress, projectId), projectId));
  }

  async delete(projectId: string) {
    await this.request('readwrite', (store) => store.delete(projectId));
  }

  private request(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest) {
    return this.db().then((db) => new Promise<unknown>((resolve, reject) => {
      const request = operation(db.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }));
  }

  private db() {
    this.dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('当前浏览器不支持 IndexedDB，无法保存制作进度。'));
        return;
      }
      const request = indexedDB.open(DB, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return this.dbPromise;
  }
}

export function validateProgress(value: unknown, projectId: string): WorkProgressV1 {
  const progress = value as WorkProgressV1;
  if (
    !progress
    || progress.version !== 1
    || progress.projectId !== projectId
    || !Number.isInteger(progress.rows)
    || !Number.isInteger(progress.columns)
    || !Array.isArray(progress.completedCellIndices)
    || !Array.isArray(progress.slotSnapshot)
    || progress.slotSnapshot.length !== progress.rows * progress.columns
  ) throw new Error('本地制作进度数据已损坏。');

  const cellCount = progress.rows * progress.columns;
  const completedCellIndices = [...new Set(progress.completedCellIndices)]
    .filter((index) => Number.isInteger(index) && index >= 0 && index < cellCount)
    .sort((a, b) => a - b);
  const completed = new Set(completedCellIndices);
  // 历史只保留仍处于完成状态的有效格子，避免损坏数据把撤销指向无效位置。
  const makeUndoHistory = Array.isArray(progress.makeUndoHistory)
    ? progress.makeUndoHistory
      .filter((index) => Number.isInteger(index) && index >= 0 && index < cellCount && completed.has(index))
      .slice(-MAKE_UNDO_LIMIT)
    : [];

  return { ...progress, completedCellIndices, makeUndoHistory };
}
