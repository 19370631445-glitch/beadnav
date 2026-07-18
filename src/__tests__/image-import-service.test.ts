import { ImageImportService } from '@/features/images/image-import-service';
import { MemoryProjectRepository } from '@/storage/memory-project-repository';
import { MemoryProjectImageStorage } from '@/storage/memory-project-image-storage';
import { ImageValidationError, MAX_PROJECT_IMAGE_SIZE_BYTES, type ImageSourceInput } from '@/storage/project-image-storage';

const image = (overrides: Partial<ImageSourceInput> = {}): ImageSourceInput => ({
  uri: 'file:///temporary/pattern.png', fileName: 'pattern.png', mimeType: 'image/png', fileSize: 1024, width: 100, height: 120, source: 'library', ...overrides,
});

function dependencies() { let id = 0; return { createId: () => `image-project-${++id}`, now: () => '2026-07-16T00:00:00.000Z' }; }

describe('ImageImportService', () => {
  it('保存图片资产，只把可恢复元数据写入项目记录', async () => {
    const repository = new MemoryProjectRepository([], dependencies());
    const storage = new MemoryProjectImageStorage();
    const project = await repository.createProject({ name: '图纸' });
    const updated = await new ImageImportService(repository, storage).importOrReplace(project, image());
    expect(updated.image).toMatchObject({ storageKey: `beadnav/projects/${project.id}/source.png`, width: 100, source: 'library' });
    expect(await storage.exists(updated.image!.storageKey)).toBe(true);
    expect(JSON.stringify(updated)).not.toContain('file:///temporary');
  });

  it('替换图片后保留新资产并删除旧资产', async () => {
    const repository = new MemoryProjectRepository([], dependencies()); const storage = new MemoryProjectImageStorage();
    const service = new ImageImportService(repository, storage); const project = await repository.createProject({ name: '替换' });
    const first = await service.importOrReplace(project, image({ uri: 'file:///first.png' }));
    const second = await service.importOrReplace(first, image({ uri: 'file:///second.jpg', fileName: 'second.jpg', mimeType: 'image/jpeg' }));
    expect(await storage.exists(first.image!.storageKey)).toBe(false);
    expect(await storage.exists(second.image!.storageKey)).toBe(true);
  });

  it('移除图片时清除元数据和本地资产', async () => {
    const repository = new MemoryProjectRepository([], dependencies()); const storage = new MemoryProjectImageStorage();
    const service = new ImageImportService(repository, storage); const project = await repository.createProject({ name: '移除' });
    const withImage = await service.importOrReplace(project, image()); const result = await service.remove(withImage);
    expect(result.image).toBeNull(); expect(await storage.exists(withImage.image!.storageKey)).toBe(false);
  });

  it('删除项目时删除该项目的所有图片资产', async () => {
    const repository = new MemoryProjectRepository([], dependencies()); const storage = new MemoryProjectImageStorage();
    const service = new ImageImportService(repository, storage); const project = await repository.createProject({ name: '删除' });
    const withImage = await service.importOrReplace(project, image());
    await expect(service.deleteProject(withImage)).resolves.toBe(true);
    expect(await storage.exists(withImage.image!.storageKey)).toBe(false);
  });

  it('拒绝无 MIME、无尺寸、超限和 SVG 输入，而不是按扩展名猜测', async () => {
    const storage = new MemoryProjectImageStorage();
    await expect(storage.save('safe', image({ mimeType: null }))).rejects.toBeInstanceOf(ImageValidationError);
    await expect(storage.save('safe', image({ width: 0 }))).rejects.toBeInstanceOf(ImageValidationError);
    await expect(storage.save('safe', image({ fileSize: MAX_PROJECT_IMAGE_SIZE_BYTES + 1 }))).rejects.toBeInstanceOf(ImageValidationError);
    await expect(storage.save('safe', image({ fileName: 'looks-like.jpg', mimeType: 'image/svg+xml' }))).rejects.toBeInstanceOf(ImageValidationError);
  });

  it('项目记录写入失败时删除刚保存的新资产，旧项目不被改变', async () => {
    const repository = new MemoryProjectRepository([], dependencies()); const storage = new MemoryProjectImageStorage();
    const project = await repository.createProject({ name: '回滚' });
    const failingRepository = { ...repository, updateProject: async () => { throw new Error('write failed'); } } as unknown as typeof repository;
    await expect(new ImageImportService(failingRepository, storage).importOrReplace(project, image())).rejects.toThrow('write failed');
    expect(await storage.exists(`beadnav/projects/${project.id}/source.png`)).toBe(false);
  });
});
