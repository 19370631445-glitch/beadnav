import { ProjectCreationCoordinator } from '@/features/projects/project-creation-coordinator';
import { getMostRecentProject } from '@/features/projects/project-list';
import { MemoryProjectRepository } from '@/storage/memory-project-repository';
import {
  ProjectBusyError,
  ProjectConflictError,
  ProjectDataCorruptionError,
  ProjectNotFoundError,
  ProjectValidationError,
  type ProjectRepository,
} from '@/storage/project-repository';
import { WEB_PROJECTS_STORAGE_KEY, WebProjectRepository, type StorageLike } from '@/storage/web-project-repository';

class TestStorage implements StorageLike {
  private readonly data = new Map<string, string>();

  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }
}

function clock(...values: string[]) {
  let index = 0;
  return () => values[Math.min(index++, values.length - 1)];
}

function dependencies(timestamps = ['2026-07-15T10:00:00.000Z', '2026-07-15T10:01:00.000Z']) {
  let id = 0;
  return { now: clock(...timestamps), createId: () => `generated-${++id}` };
}

function describeRepositoryContract(
  name: string,
  createRepository: () => ProjectRepository,
) {
  describe(`${name} ProjectRepository contract`, () => {
    it('创建项目并返回统一的 Phase 1A 元数据结构', async () => {
      const repository = createRepository();
      const project = await repository.createProject({ name: '  小熊  ', boardRows: 29, boardColumns: 29 });
      expect(project.name).toBe('小熊');
      expect(project.image).toBeNull();
      expect(project.rows).toBeNull();
      expect(project.cells).toEqual([]);
      expect(project.schemaVersion).toBe(3);
    });

    it('拒绝空项目名称，并清理前后空格', async () => {
      const repository = createRepository();
      await expect(repository.createProject({ name: '   ' })).rejects.toBeInstanceOf(ProjectValidationError);
      await expect(repository.createProject({ name: '  有空格  ' })).resolves.toMatchObject({ name: '有空格' });
    });

    it('按 updatedAt 从新到旧排序', async () => {
      const repository = createRepository();
      const first = await repository.createProject({ name: '先创建' });
      const second = await repository.createProject({ name: '后创建' });
      expect((await repository.listProjects()).map((project) => project.id)).toEqual([second.id, first.id]);
    });

    it('重命名会更新名称和 updatedAt', async () => {
      const repository = createRepository();
      const project = await repository.createProject({ name: '旧名称' });
      const renamed = await repository.renameProject(project.id, '  新名称 ');
      expect(renamed.name).toBe('新名称');
      expect(renamed.updatedAt).not.toBe(project.updatedAt);
    });

    it('删除项目并明确报告不存在的项目', async () => {
      const repository = createRepository();
      const project = await repository.createProject({ name: '待删除' });
      await expect(repository.deleteProject(project.id)).resolves.toBe(true);
      await expect(repository.getProjectById(project.id)).resolves.toBeNull();
      await expect(repository.deleteProject('missing')).resolves.toBe(false);
      await expect(repository.updateProject('missing', { name: '无效' })).rejects.toBeInstanceOf(ProjectNotFoundError);
    });

    it('拒绝重复 ID', async () => {
      const repository = createRepository();
      await repository.createProject({ id: 'duplicate', name: '第一个' });
      await expect(repository.createProject({ id: 'duplicate', name: '第二个' })).rejects.toBeInstanceOf(ProjectConflictError);
    });

    it('空项目列表可正常读取', async () => {
      await expect(createRepository().listProjects()).resolves.toEqual([]);
    });

    it('initialize 可重复调用而不重复创建数据', async () => {
      const repository = createRepository();
      await repository.initialize();
      await repository.initialize();
      await repository.createProject({ name: '只创建一次' });
      await repository.initialize();
      expect(await repository.listProjects()).toHaveLength(1);
    });
  });
}

describeRepositoryContract('Memory', () => new MemoryProjectRepository([], dependencies()));
describeRepositoryContract('Web', () => new WebProjectRepository(new TestStorage(), dependencies()));

describe('WebProjectRepository persistence and recovery', () => {
  it('将 v1 项目元数据迁移到 v2，并丢弃没有可恢复资产的旧 imageUri', async () => {
    const storage = new TestStorage();
    storage.setItem('beadnav.projects.v1', JSON.stringify({ schemaVersion: 1, projects: [{
      id: 'legacy', name: '旧项目', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
      schemaVersion: 1, imageUri: 'file:///obsolete.png', imageWidth: 10, imageHeight: 10,
      rows: null, columns: null, boardRows: 29, boardColumns: 29, currentBoard: { row: 1, column: 1 },
      palette: [], cells: [], completionProgress: { completedCells: 0, totalCells: 0 },
    }] }));
    const repository = new WebProjectRepository(storage, dependencies());
    await expect(repository.getProjectById('legacy')).resolves.toMatchObject({ schemaVersion: 3, image: null, gridCalibration: null });
    expect(storage.getItem(WEB_PROJECTS_STORAGE_KEY)).toContain('"schemaVersion":3');
  });

  it('刷新后的新实例可从同一个 localStorage 读取项目', async () => {
    const storage = new TestStorage();
    const firstRepository = new WebProjectRepository(storage, dependencies());
    const created = await firstRepository.createProject({ name: '浏览器项目' });
    const afterRefresh = new WebProjectRepository(storage, dependencies());
    await expect(afterRefresh.getProjectById(created.id)).resolves.toMatchObject({ name: '浏览器项目' });
  });

  it('遇到损坏的 localStorage JSON 时给出明确错误且不自动删除数据', async () => {
    const storage = new TestStorage();
    storage.setItem(WEB_PROJECTS_STORAGE_KEY, '{not-json');
    const repository = new WebProjectRepository(storage, dependencies());
    await expect(repository.initialize()).rejects.toBeInstanceOf(ProjectDataCorruptionError);
    expect(storage.getItem(WEB_PROJECTS_STORAGE_KEY)).toBe('{not-json');
  });
});

describe('项目创建协调器与最近项目逻辑', () => {
  it('阻止尚未完成的重复创建提交', async () => {
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => { release = resolve; });
    const repository = new MemoryProjectRepository([], dependencies());
    const delayedRepository: ProjectRepository = {
      initialize: () => repository.initialize(),
      createProject: async (input) => { await waiting; return repository.createProject(input); },
      getProjectById: (id) => repository.getProjectById(id),
      listProjects: () => repository.listProjects(),
      updateProject: (id, changes) => repository.updateProject(id, changes),
      renameProject: (id, name) => repository.renameProject(id, name),
      deleteProject: (id) => repository.deleteProject(id),
    };
    const coordinator = new ProjectCreationCoordinator(delayedRepository);
    const first = coordinator.create({ name: '只应创建一次' });
    expect(() => coordinator.create({ name: '重复点击' })).toThrow(ProjectBusyError);
    release();
    await first;
    expect(await repository.listProjects()).toHaveLength(1);
  });

  it('从 Repository 返回的列表中选择最近更新项目', async () => {
    const repository = new MemoryProjectRepository([], dependencies());
    const older = await repository.createProject({ name: '较早' });
    const newer = await repository.createProject({ name: '较新' });
    expect(getMostRecentProject([older, newer])?.id).toBe(newer.id);
  });
});
