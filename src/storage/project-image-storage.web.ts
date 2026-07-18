import type { ProjectImageMetadata } from '@/types/pattern';
import {
  WEB_IMAGE_DATABASE_NAME,
  WEB_IMAGE_DATABASE_VERSION,
  WEB_IMAGE_OBJECT_STORE,
  createImageMetadata,
  type ImageSourceInput,
  type ProjectImageStorage,
  validateImageSource,
} from './project-image-storage-core';
export * from './project-image-storage-core';

interface BlobStore {
  open(): Promise<void>;
  get(key: string): Promise<Blob | null>;
  put(key: string, blob: Blob): Promise<void>;
  delete(key: string): Promise<void>;
  deleteByPrefix(prefix: string): Promise<void>;
}

/** 浏览器图片二进制只进入 IndexedDB，localStorage 中永远不会出现 base64、Blob 或 object URL。 */
export class WebProjectImageStorage implements ProjectImageStorage {
  private readonly objectUrls = new Set<string>();
  constructor(
    private readonly store: BlobStore = new IndexedDbBlobStore(),
    private readonly createObjectUrl: (blob: Blob) => string = (blob) => URL.createObjectURL(blob),
    private readonly revokeObjectUrl: (uri: string) => void = (uri) => URL.revokeObjectURL(uri),
  ) {}
  async initialize(): Promise<void> { await this.store.open(); }
  async save(projectId: string, source: ImageSourceInput): Promise<ProjectImageMetadata> {
    const valid = validateImageSource(source);
    const response = await fetch(valid.uri);
    const blob = await response.blob();
    if (!blob.size || !blob.type.startsWith('image/')) throw new Error('浏览器无法读取所选图片，请重新选择 PNG 或 JPEG。');
    const metadata = createImageMetadata(projectId, { ...valid, fileSize: blob.size, mimeType: blob.type.toLowerCase() });
    await this.store.put(metadata.storageKey, blob);
    return metadata;
  }
  async resolveDisplayUri(storageKey: string): Promise<string | null> {
    const blob = await this.store.get(storageKey);
    if (!blob) return null;
    const uri = this.createObjectUrl(blob);
    this.objectUrls.add(uri);
    return uri;
  }
  releaseDisplayUri(uri: string): void {
    if (!this.objectUrls.delete(uri)) return;
    this.revokeObjectUrl(uri);
  }
  async exists(storageKey: string): Promise<boolean> { return (await this.store.get(storageKey)) !== null; }
  async delete(storageKey: string): Promise<void> { await this.store.delete(storageKey); }
  async deleteProjectAssets(projectId: string): Promise<void> { await this.store.deleteByPrefix(`beadnav/projects/${projectId.replace(/[^a-zA-Z0-9_-]/g, '_')}/`); }
}

class IndexedDbBlobStore implements BlobStore {
  private databasePromise: Promise<IDBDatabase> | null = null;
  async open(): Promise<void> { await this.database(); }
  async get(key: string): Promise<Blob | null> { return this.request('readonly', (store) => store.get(key)).then((value) => value instanceof Blob ? value : null); }
  async put(key: string, blob: Blob): Promise<void> { await this.request('readwrite', (store) => store.put(blob, key)); }
  async delete(key: string): Promise<void> { await this.request('readwrite', (store) => store.delete(key)); }
  async deleteByPrefix(prefix: string): Promise<void> {
    const db = await this.database();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(WEB_IMAGE_OBJECT_STORE, 'readwrite');
      const store = tx.objectStore(WEB_IMAGE_OBJECT_STORE);
      const cursor = store.openKeyCursor();
      cursor.onsuccess = () => { const value = cursor.result; if (!value) return; if (String(value.key).startsWith(prefix)) value.delete(); value.continue(); };
      tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error);
    });
  }
  private async request(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest): Promise<unknown> {
    const db = await this.database();
    return new Promise((resolve, reject) => { const request = operation(db.transaction(WEB_IMAGE_OBJECT_STORE, mode).objectStore(WEB_IMAGE_OBJECT_STORE)); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
  }
  private database(): Promise<IDBDatabase> {
    this.databasePromise ??= new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') { reject(new Error('当前浏览器不支持 IndexedDB，无法保存图片。')); return; }
      const request = indexedDB.open(WEB_IMAGE_DATABASE_NAME, WEB_IMAGE_DATABASE_VERSION);
      request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains(WEB_IMAGE_OBJECT_STORE)) request.result.createObjectStore(WEB_IMAGE_OBJECT_STORE); };
      request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
    });
    return this.databasePromise;
  }
}
