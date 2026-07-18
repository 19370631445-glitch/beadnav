import type { ProjectImageMetadata } from '@/types/pattern';
import { createImageMetadata, type ImageSourceInput, type ProjectImageStorage, validateImageSource } from './project-image-storage';

/** 用于 Jest 的真实状态型内存实现，不会伪造成功结果。 */
export class MemoryProjectImageStorage implements ProjectImageStorage {
  private readonly entries = new Map<string, { metadata: ProjectImageMetadata; uri: string }>();
  async initialize() {}
  async save(projectId: string, source: ImageSourceInput): Promise<ProjectImageMetadata> {
    const valid = validateImageSource(source);
    const metadata = createImageMetadata(projectId, valid);
    this.entries.set(metadata.storageKey, { metadata, uri: valid.uri });
    return { ...metadata };
  }
  async resolveDisplayUri(storageKey: string): Promise<string | null> { return this.entries.get(storageKey)?.uri ?? null; }
  releaseDisplayUri() {}
  async exists(storageKey: string): Promise<boolean> { return this.entries.has(storageKey); }
  async delete(storageKey: string): Promise<void> { this.entries.delete(storageKey); }
  async deleteProjectAssets(projectId: string): Promise<void> {
    const prefix = `beadnav/projects/${projectId.replace(/[^a-zA-Z0-9_-]/g, '_')}/`;
    [...this.entries.keys()].filter((key) => key.startsWith(prefix)).forEach((key) => this.entries.delete(key));
  }
}
