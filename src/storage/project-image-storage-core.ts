import type { ProjectImageMetadata } from '@/types/pattern';

export const MAX_PROJECT_IMAGE_SIZE_BYTES = 25 * 1024 * 1024;
export const WEB_IMAGE_DATABASE_NAME = 'beadnav-image-assets';
export const WEB_IMAGE_DATABASE_VERSION = 1;
export const WEB_IMAGE_OBJECT_STORE = 'projectImages';

export interface ImageSourceInput {
  uri: string;
  fileName?: string | null;
  mimeType?: string | null;
  fileSize?: number | null;
  width?: number | null;
  height?: number | null;
  source: 'library' | 'camera';
}

export interface ValidImageSource {
  uri: string; fileName: string; mimeType: string; fileSize: number; width: number; height: number; source: 'library' | 'camera';
}

export interface ProjectImageStorage {
  initialize(): Promise<void>;
  save(projectId: string, source: ImageSourceInput): Promise<ProjectImageMetadata>;
  resolveDisplayUri(storageKey: string): Promise<string | null>;
  releaseDisplayUri(uri: string): void;
  exists(storageKey: string): Promise<boolean>;
  delete(storageKey: string): Promise<void>;
  deleteProjectAssets(projectId: string): Promise<void>;
}

export class ImageValidationError extends Error {
  constructor(message: string) { super(message); this.name = 'ImageValidationError'; }
}

export function validateImageSource(source: ImageSourceInput): ValidImageSource {
  const mimeType = source.mimeType?.toLowerCase() ?? '';
  const width = source.width; const height = source.height; const fileSize = source.fileSize;
  if (!mimeType.startsWith('image/') || mimeType === 'image/svg+xml') throw new ImageValidationError('请选择可显示的图片文件（建议 PNG 或 JPEG）。');
  if (!Number.isInteger(width) || !width || width <= 0 || !Number.isInteger(height) || !height || height <= 0) throw new ImageValidationError('无法读取图片尺寸，请重新选择 PNG 或 JPEG 图片。');
  if (!Number.isFinite(fileSize) || !fileSize || fileSize <= 0) throw new ImageValidationError('无法读取图片大小，请重新选择图片。');
  if (fileSize > MAX_PROJECT_IMAGE_SIZE_BYTES) throw new ImageValidationError(`图片不能超过 ${MAX_PROJECT_IMAGE_SIZE_BYTES / 1024 / 1024} MB。`);
  if (!source.uri) throw new ImageValidationError('图片地址无效，请重新选择。');
  return { ...source, fileName: source.fileName?.trim() || 'source-image', mimeType, fileSize, width, height };
}

export function createImageMetadata(projectId: string, source: ValidImageSource, now = new Date().toISOString()): ProjectImageMetadata {
  return { storageKey: `beadnav/projects/${safeProjectId(projectId)}/source.${extensionForMimeType(source.mimeType)}`, originalFileName: source.fileName, mimeType: source.mimeType, fileSize: source.fileSize, width: source.width, height: source.height, importedAt: now, source: source.source };
}

export function safeProjectId(projectId: string): string {
  const safe = projectId.replace(/[^a-zA-Z0-9_-]/g, '_');
  if (!safe) throw new ImageValidationError('项目 ID 无效，无法保存图片。');
  return safe;
}

export function extensionForMimeType(mimeType: string): string {
  if (mimeType === 'image/png') return 'png'; if (mimeType === 'image/webp') return 'webp'; if (mimeType === 'image/heic' || mimeType === 'image/heif') return 'heic'; return 'jpg';
}
