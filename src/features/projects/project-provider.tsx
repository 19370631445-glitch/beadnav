import { createContext, useCallback, useContext, useEffect, useState, type PropsWithChildren } from 'react';
import type { ColorReferenceProfileBackupV1, ColorReferenceProfileV1, LegendDetectionDraftV1, PatternExtractionDraftV1, PatternMapBackupV1, PatternMapV1, PatternProject, WorkProgressV1 } from '@/types/pattern';
import { createProjectRepository } from '@/storage/create-project-repository';
import { createProjectImageStorage } from '@/storage/create-project-image-storage';
import { createProjectPatternStorage } from '@/storage/create-project-pattern-storage';
import { createProjectProgressStorage } from '@/storage/create-project-progress-storage';
import { createProjectAnalysisStorage } from '@/storage/create-project-analysis-storage';
import { reconcileWorkProgress } from '@/features/workbench/completion-map';
import type { ImageSourceInput, ProjectImageStorage } from '@/storage/project-image-storage';
import type { ProjectPatternStorage } from '@/storage/project-pattern-storage';
import type { ProjectProgressStorage } from '@/storage/project-progress-storage';
import type { ProjectAnalysisStorage } from '@/storage/project-analysis-storage';
import {
  type CreateProjectInput,
  type ProjectRepository,
  type UpdateProjectChanges,
} from '@/storage/project-repository';
import { sortProjectsByUpdatedAt } from '@/storage/project-record';
import { ProjectCreationCoordinator } from './project-creation-coordinator';
import { ImageImportService } from '@/features/images/image-import-service';

export type ProjectDataStatus = 'initializing' | 'loading' | 'ready' | 'error';

export interface PatternMapSaveReport {
  patternMapSaved: true;
  patternMapUpdatedAt: string;
  workProgressStatus: 'not-found' | 'unchanged' | 'reconciled' | 'failed';
  clearedCompletedCells: number;
  workProgressWarning: string | null;
}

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
  savePatternMapWithReport: (projectId: string, map: PatternMapV1) => Promise<PatternMapSaveReport>;
  hasPatternMap: (projectId: string) => Promise<boolean>;
  deletePatternMap: (projectId: string) => Promise<void>;
  loadWorkProgress: (projectId: string) => Promise<WorkProgressV1 | null>;
  createEmptyWorkProgress: (projectId: string, map: PatternMapV1) => Promise<WorkProgressV1>;
  saveWorkProgress: (projectId: string, progress: WorkProgressV1) => Promise<void>;
  deleteWorkProgress: (projectId: string) => Promise<void>;
  loadColorReferenceProfile: (projectId: string) => Promise<ColorReferenceProfileV1 | null>;
  saveColorReferenceProfile: (projectId: string, profile: ColorReferenceProfileV1) => Promise<void>;
  loadExtractionDraft: (projectId: string) => Promise<PatternExtractionDraftV1 | null>;
  saveExtractionDraft: (projectId: string, draft: PatternExtractionDraftV1) => Promise<void>;
  loadPatternMapBackup: (projectId: string) => Promise<PatternMapBackupV1 | null>;
  savePatternMapBackup: (projectId: string, backup: PatternMapBackupV1) => Promise<void>;
  loadLegendDraft: (projectId: string) => Promise<LegendDetectionDraftV1 | null>;
  saveLegendDraft: (projectId: string, draft: LegendDetectionDraftV1) => Promise<void>;
  loadColorReferenceProfileBackup: (projectId: string) => Promise<ColorReferenceProfileBackupV1 | null>;
  saveColorReferenceProfileBackup: (projectId: string, backup: ColorReferenceProfileBackupV1) => Promise<void>;
  deleteProjectAnalysis: (projectId: string) => Promise<void>;
}

const ProjectContext = createContext<ProjectContextValue | null>(null);

/** 应用唯一的项目数据入口；页面不会知道当前是 SQLite 还是 localStorage。 */
export function ProjectProvider({ children }: PropsWithChildren) {
  const [repository] = useState<ProjectRepository>(() => createProjectRepository());
  const [imageStorage] = useState<ProjectImageStorage>(() => createProjectImageStorage());
  const [patternStorage] = useState<ProjectPatternStorage>(() => createProjectPatternStorage());
  const [progressStorage] = useState<ProjectProgressStorage>(() => createProjectProgressStorage());
  const [analysisStorage] = useState<ProjectAnalysisStorage>(() => createProjectAnalysisStorage());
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
      await Promise.all([repository.initialize(), imageStorage.initialize(), patternStorage.initialize(), progressStorage.initialize(), analysisStorage.initialize()]);
      setProjects(await repository.listProjects());
      setStatus('ready');
    } catch (error) {
      setProjects([]);
      setErrorMessage(toProjectErrorMessage(error));
      setStatus('error');
    }
  }, [repository, imageStorage, patternStorage, progressStorage, analysisStorage]);

  useEffect(() => {
    let isActive = true;
    const initialize = async () => {
      try {
        await Promise.all([repository.initialize(), imageStorage.initialize(), patternStorage.initialize(), progressStorage.initialize(), analysisStorage.initialize()]);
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
  }, [repository, imageStorage, patternStorage, progressStorage, analysisStorage]);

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
      await progressStorage.delete(id).catch((error) => console.warn('删除项目制作进度失败', error));
      await analysisStorage.deleteProject(id).catch((error) => console.warn('删除项目自动提取数据失败', error));
      setProjects((current) => current.filter((item) => item.id !== id));
    }
    return deleted;
  }, [repository, imageImporter, patternStorage, progressStorage, analysisStorage]);

  const importProjectImage = useCallback(async (id: string, source: ImageSourceInput) => {
    const project = await repository.getProjectById(id);
    if (!project) throw new Error('找不到项目，无法导入图片。');
    setIsImageBusy(true);
    try {
      // 新图片已写入且项目记录更新成功后，才清除旧校准和标注，失败不会提前丢失旧标注。
      await imageImporter.importOrReplace(project, source);
      if (project.image || project.gridCalibration) await patternStorage.delete(id);
      await progressStorage.delete(id);
      await analysisStorage.deleteProject(id);
      const updated = await repository.updateProject(id, { gridCalibration: null, rows: null, columns: null });
      replaceProject(updated);
      return updated;
    }
    finally { setIsImageBusy(false); }
  }, [repository, imageImporter, patternStorage, progressStorage, analysisStorage, replaceProject]);

  const removeProjectImage = useCallback(async (id: string) => {
    const project = await repository.getProjectById(id);
    if (!project) throw new Error('找不到项目，无法移除图片。');
    setIsImageBusy(true);
    try {
      await imageImporter.remove(project);
      await patternStorage.delete(id);
      await progressStorage.delete(id);
      await analysisStorage.deleteProject(id);
      const updated = await repository.updateProject(id, { gridCalibration: null, rows: null, columns: null });
      replaceProject(updated);
      return updated;
    }
    finally { setIsImageBusy(false); }
  }, [repository, imageImporter, patternStorage, progressStorage, analysisStorage, replaceProject]);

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

  const savePatternMapWithReport = useCallback(async (id: string, map: PatternMapV1): Promise<PatternMapSaveReport> => {
    await patternStorage.save(id, map);
    try {
      const existingProgress = await progressStorage.load(id);
      if (!existingProgress) {
        return { patternMapSaved: true, patternMapUpdatedAt: map.updatedAt, workProgressStatus: 'not-found', clearedCompletedCells: 0, workProgressWarning: null };
      }
      const reconciled = reconcileWorkProgress(existingProgress, map);
      if (reconciled.cleared || reconciled.reset) await progressStorage.save(id, reconciled.progress);
      return {
        patternMapSaved: true,
        patternMapUpdatedAt: map.updatedAt,
        workProgressStatus: reconciled.cleared || reconciled.reset ? 'reconciled' : 'unchanged',
        clearedCompletedCells: reconciled.cleared,
        workProgressWarning: null,
      };
    } catch (error) {
      // 自动提取页需要把主数据成功与进度协调失败分开反馈，避免误以为结果没有写入。
      return {
        patternMapSaved: true,
        patternMapUpdatedAt: map.updatedAt,
        workProgressStatus: 'failed',
        clearedCompletedCells: 0,
        workProgressWarning: `PatternMap 已保存，但制作进度协调失败：${toProjectErrorMessage(error)}`,
      };
    }
  }, [patternStorage, progressStorage]);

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
      savePatternMap: async (id, map) => {
        const report = await savePatternMapWithReport(id, map);
        if (report.workProgressStatus === 'failed') throw new Error(report.workProgressWarning ?? 'PatternMap 已保存，但制作进度协调失败。');
      },
      savePatternMapWithReport,
      hasPatternMap: (id) => patternStorage.exists(id),
      // 图纸行列变化、色卡切换等会清空 PatternMap 的操作，也必须清空与索引绑定的制作进度。
      deletePatternMap: async (id) => { await patternStorage.delete(id); await progressStorage.delete(id); await analysisStorage.deleteProject(id); },
      loadWorkProgress: (id) => progressStorage.load(id),
      createEmptyWorkProgress: (id, map) => progressStorage.createEmpty(id, map),
      saveWorkProgress: (id, progress) => progressStorage.save(id, progress),
      deleteWorkProgress: (id) => progressStorage.delete(id),
      loadColorReferenceProfile: (id) => analysisStorage.loadReferenceProfile(id),
      saveColorReferenceProfile: (id, profile) => analysisStorage.saveReferenceProfile(id, profile),
      loadExtractionDraft: (id) => analysisStorage.loadDraft(id),
      saveExtractionDraft: (id, draft) => analysisStorage.saveDraft(id, draft),
      loadPatternMapBackup: (id) => analysisStorage.loadBackup(id),
      savePatternMapBackup: (id, backup) => analysisStorage.saveBackup(id, backup),
      loadLegendDraft: (id) => analysisStorage.loadLegendDraft(id),
      saveLegendDraft: (id, draft) => analysisStorage.saveLegendDraft(id, draft),
      loadColorReferenceProfileBackup: (id) => analysisStorage.loadReferenceProfileBackup(id),
      saveColorReferenceProfileBackup: (id, backup) => analysisStorage.saveReferenceProfileBackup(id, backup),
      deleteProjectAnalysis: (id) => analysisStorage.deleteProject(id),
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
