import { Directory, File, Paths } from 'expo-file-system';
import type { ProjectImageMetadata } from '@/types/pattern';
import { createImageMetadata, safeProjectId, type ImageSourceInput, type ProjectImageStorage, validateImageSource } from './project-image-storage-core';
export * from './project-image-storage-core';

/** SDK 57 新 File/Directory API；用户图片放在 Documents，避免使用会被系统清理的 cache。 */
export class NativeProjectImageStorage implements ProjectImageStorage {
  async initialize(): Promise<void> { this.rootDirectory().create({ idempotent: true, intermediates: true }); }
  async save(projectId: string, source: ImageSourceInput): Promise<ProjectImageMetadata> {
    const valid = validateImageSource(source);
    const metadata = createImageMetadata(projectId, valid);
    const directory = this.projectDirectory(projectId);
    directory.create({ idempotent: true, intermediates: true });
    const destination = new File(directory, metadata.storageKey.split('/').pop()!);
    if (destination.exists) destination.delete();
    new File(valid.uri).copy(destination);
    return metadata;
  }
  async resolveDisplayUri(storageKey: string): Promise<string | null> {
    const file = this.fileForKey(storageKey); return file.exists ? file.uri : null;
  }
  releaseDisplayUri() {}
  async exists(storageKey: string): Promise<boolean> { return this.fileForKey(storageKey).exists; }
  async delete(storageKey: string): Promise<void> { const file = this.fileForKey(storageKey); if (file.exists) file.delete(); }
  async deleteProjectAssets(projectId: string): Promise<void> {
    const directory = this.projectDirectory(projectId); if (directory.exists) directory.delete();
  }
  private rootDirectory() { return new Directory(Paths.document, 'beadnav', 'projects'); }
  private projectDirectory(projectId: string) { return new Directory(this.rootDirectory(), safeProjectId(projectId)); }
  private fileForKey(storageKey: string) {
    const filename = storageKey.split('/').pop();
    const projectId = storageKey.split('/')[2];
    if (!filename || !projectId) throw new Error('图片存储键无效。');
    return new File(this.projectDirectory(projectId), filename);
  }
}
