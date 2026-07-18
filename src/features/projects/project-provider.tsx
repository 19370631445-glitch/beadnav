import { createContext, useCallback, useContext, useEffect, useState, type PropsWithChildren } from 'react';
import type { PatternMapV1, PatternProject } from '@/types/pattern';
import { createProjectRepository } from '@/storage/create-project-repository';
import { createProjectImageStorage } from '@/storage/create-project-image-storage';
import { createProjectPatternStorage } from '@/storage/create-project-pattern-storage';
import type { ImageSourceInput, ProjectImageStorage } from '@/storage/project-image-storage';
import type { ProjectPatternStorage } from '@/storage/project-pattern-storage';
import {
  type CreateProjectInput,
  type ProjectRepository,
  type UpdateProjectChanges,
} from '@/storage/project-repository';
import { sortProjectsByUpdatedAt } from '@/storage/project-record';
import { ProjectCreationCoordinator } from './project-creation-coordinator';
import { ImageImportService } from '@/features/images/image-import-service';

export type ProjectDataStatus = 'initializing' | 'loading' | 'ready' | 'error';

interface ProjectContextValue {
  status: ProjectDataStatus;
  projects: PatternProject[];
  errorMessage: string | null;
  isCreating: boolean;
  isImageBusy: boolean;
  retry: () => Promise<void>;
  createProject: (input: CreateProjectInput, imageSource?: ImageSourceInput | null) => Promise<PatternProject>;
  renameProject: (id: string, name: string) => Promise<PatternProject>;
  updateProject: (id: string, changes: UpdateProjectChanges) => Promise<PatternProject>;
  deleteProject: (id: string) => Promise<boolean>;
  importProjectImage: (id: string, source: ImageSourceInput) => Promise<PatternProject>;
  removeProjectImage: (id: string) => Promise<PatternProject>;
  resolveProjectImageUri: (storageKey: string) => Promise<string | null>;
  releaseProjectImageUri: (uri: string) => void;
  loadPatternMap: (project: PatternProject) => Promise<PatternMapV1 | null>;
  createEmptyPatternMap: (project: PatternProject) => Promise<PatternMapV1>;
  savePatternMap: (projectId: string, map: PatternMapV1) => Promise<void>;
  hasPatternMap: (projectId: string) => Promise<boolean>;
  deletePatternMap: (projectId: string) => Promise<void>;
}

const ProjectContext = createContext<ProjectContextValue | null>(null);

/** 应用唯一的项目数据入口；页面不会知道当前是 SQLite 还是 localStorage。 */
export function ProjectProvider({ children }: PropsWithChildren) {
  const [repository] = useState<ProjectRepository>(() => createProjectRepository());
  const [imageStorage] = useState<ProjectImageStorage>(() => createProjectImageStorage());
  const [patternStorage] = useState<ProjectPatternStorage>(() => createProjectPatternStorage());
  const [projectCreator] = useState(() => new ProjectCreationCoordinator(repository));
  const [imageImporter] = useState(() => new ImageImportService(repository, imageStorage));
  const [status, setStatus] = useState<ProjectDataStatus>('initializing');
  const [projects, setProjects] = useState<PatternProject[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [isImageBusy, setIsImageBusy] = useState(false);

  const loadProjects = useCallback(async () => {
    setStatus('loading');
    setErrorMessage(null);
    try {
      await Promise.all([repository.initialize(), imageStorage.initialize(), patternStorage.initialize()]);
      setProjects(await repository.listProjects());
      setStatus('ready');
    } catch (error) {
      setProjects([]);
      setErrorMessage(toProjectErrorMessage(error));
      setStatus('error');
    }
  }, [repository, imageStorage, patternStorage]);

  useEffect(() => {
    let isActive = true;
    const initialize = async () => {
      try {
        await Promise.all([repository.initialize(), imageStorage.initialize(), patternStorage.initialize()]);
        const savedProjects = await repository.listProjects();
        if (!isActive) return;
        setProjects(savedProjects);
        setStatus('ready');
      } catch (error) {
        if (!isActive) return;
        setProjects([]);
        setErrorMessage(toProjectErrorMessage(error));
        setStatus('error');
      }
    };
    void initialize();
    return () => { isActive = false; };
  }, [repository, imageStorage, patternStorage]);

  const replaceProject = useCallback((project: PatternProject) => {
    setProjects((current) => sortProjectsByUpdatedAt([...current.filter((item) => item.id !== project.id), project]));
  }, []);

  const createProject = useCallback(async (input: CreateProjectInput, imageSource?: ImageSourceInput | null) => {
    if (projectCreator.isCreating) return Promise.reject(new Error('项目正在保存，请勿重复提交。'));
    setIsCreating(true);
    try {
      const project = await projectCreator.create(input);
      try {
        const completed = imageSource ? await imageImporter.importOrReplace(project, imageSource) : project;
        replaceProject(completed);
        return completed;
      } catch (error) {
        // 新项目的图片保存失败时回滚项目记录，避免用户误以为图片已经被导入。
        await repository.deleteProject(project.id).catch(() => undefined);
        throw error;
      }
    } finally {
      setIsCreating(false);
    }
  }, [projectCreator, imageImporter, repository, replaceProject]);

  const updateProject = useCallback(async (id: string, changes: UpdateProjectChanges) => {
    const project = await repository.updateProject(id, changes);
    replaceProject(project);
    return project;
  }, [repository, replaceProject]);

  const renameProject = useCallback(async (id: string, name: string) => {
    const project = await repository.renameProject(id, name);
    replaceProject(project);
    return project;
  }, [repository, replaceProject]);

  const deleteProject = useCallback(async (id: string) => {
    const project = await repository.getProjectById(id);
    if (!project) return false;
    const deleted = await imageImporter.deleteProject(project);
    if (deleted) {
      await patternStorage.delete(id).catch((error) => console.warn('删除项目色号标注失败', error));
      setProjects((current) => current.filter((item) => item.id !== id));
    }
    return deleted;
  }, [repository, imageImporter, patternStorage]);

  const importProjectImage = useCallback(async (id: string, source: ImageSourceInput) => {
    const project = await repository.getProjectById(id);
    if (!project) throw new Error('找不到项目，无法导入图片。');
    setIsImageBusy(true);
    try {
      // 新图片已写入且项目记录更新成功后，才清除旧校准和标注，失败不会提前丢失旧标注。
      await imageImporter.importOrReplace(project, source);
      if (project.image || project.gridCalibration) await patternStorage.delete(id);
      const updated = await repository.updateProject(id, { gridCalibration: null, rows: null, columns: null });
      replaceProject(updated);
      return updated;
    }
    finally { setIsImageBusy(false); }
  }, [repository, imageImporter, patternStorage, replaceProject]);

  const removeProjectImage = useCallback(async (id: string) => {
    const project = await repository.getProjectById(id);
    if (!project) throw new Error('找不到项目，无法移除图片。');
    setIsImageBusy(true);
    try {
      await imageImporter.remove(project);
      await patternStorage.delete(id);
      const updated = await repository.updateProject(id, { gridCalibration: null, rows: null, columns: null });
      replaceProject(updated);
      return updated;
    }
    finally { setIsImageBusy(false); }
  }, [repository, imageImporter, patternStorage, replaceProject]);

  const loadPatternMap = useCallback(async (project: PatternProject) => {
    const map = await patternStorage.load(project.id);
    if (!map) return null;
    if (!project.gridCalibration || map.rows !== project.gridCalibration.rows || map.columns !== project.gridCalibration.columns) {
      throw new Error('色号标注与当前图纸行列数不一致，请重新校准或清除损坏的标注数据。');
    }
    return map;
  }, [patternStorage]);

  const createEmptyPatternMap = useCallback(async (project: PatternProject) => {
    if (!project.gridCalibration) throw new Error('请先完成图纸网格校准。');
    return patternStorage.createEmpty(project.id, project.gridCalibration.rows, project.gridCalibration.columns, project.gridCalibration.updatedAt);
  }, [patternStorage]);

  return (
    <ProjectContext.Provider value={{
      status,
      projects,
      errorMessage,
      isCreating,
      isImageBusy,
      retry: loadProjects,
      createProject,
      renameProject,
      updateProject,
      deleteProject,
      importProjectImage,
      removeProjectImage,
      resolveProjectImageUri: (storageKey) => imageStorage.resolveDisplayUri(storageKey),
      releaseProjectImageUri: (uri) => imageStorage.releaseDisplayUri(uri),
      loadPatternMap,
      createEmptyPatternMap,
      savePatternMap: (id, map) => patternStorage.save(id, map),
      hasPatternMap: (id) => patternStorage.exists(id),
      deletePatternMap: (id) => patternStorage.delete(id),
    }}>
      {children}
    </ProjectContext.Provider>
  );
}

export function useProjects(): ProjectContextValue {
  const context = useContext(ProjectContext);
  if (!context) throw new Error('useProjects 必须在 ProjectProvider 内使用。');
  return context;
}

export function toProjectErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : '项目数据发生未知错误，请稍后重试。';
}
