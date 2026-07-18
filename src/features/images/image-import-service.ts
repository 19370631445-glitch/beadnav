import type { PatternProject } from '@/types/pattern';
import type { ProjectImageStorage, ImageSourceInput } from '@/storage/project-image-storage';
import type { ProjectRepository } from '@/storage/project-repository';

/**
 * 图片替换的顺序很关键：先保存新文件，再写元数据，最后再删除旧文件。
 * 任意一步失败时清理刚写入的新文件，已有图片保持不变。
 */
export class ImageImportService {
  constructor(private readonly repository: ProjectRepository, private readonly storage: ProjectImageStorage) {}
  async importOrReplace(project: PatternProject, source: ImageSourceInput): Promise<PatternProject> {
    const metadata = await this.storage.save(project.id, source);
    try {
      const updated = await this.repository.updateProject(project.id, { image: metadata });
      if (project.image && project.image.storageKey !== metadata.storageKey) await this.storage.delete(project.image.storageKey);
      return updated;
    } catch (error) {
      await this.storage.delete(metadata.storageKey).catch(() => undefined);
      throw error;
    }
  }
  async remove(project: PatternProject): Promise<PatternProject> {
    if (!project.image) return project;
    // 先清除记录，保证图片丢失时不会让项目指向不存在的资产。
    const updated = await this.repository.updateProject(project.id, { image: null });
    await this.storage.delete(project.image.storageKey).catch((error) => console.warn('删除项目图片资产失败', error));
    return updated;
  }
  async deleteProject(project: PatternProject): Promise<boolean> {
    const deleted = await this.repository.deleteProject(project.id);
    if (deleted) await this.storage.deleteProjectAssets(project.id).catch((error) => console.warn('删除项目图片目录失败', error));
    return deleted;
  }
}
