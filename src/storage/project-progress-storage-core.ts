import { safeProjectId } from './project-image-storage-core';

export const WORK_PROGRESS_FILE_NAME = 'work-progress-v1.json';

/** Native 端进度文件的稳定相对路径，便于测试且避免把原始项目 id 直接拼进文件系统路径。 */
export function nativeWorkProgressRelativePath(projectId: string): string {
  return `beadnav/projects/${safeProjectId(projectId)}/${WORK_PROGRESS_FILE_NAME}`;
}
