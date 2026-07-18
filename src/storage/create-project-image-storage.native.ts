import { NativeProjectImageStorage } from './project-image-storage.native';
import type { ProjectImageStorage } from './project-image-storage';
export function createProjectImageStorage(): ProjectImageStorage { return new NativeProjectImageStorage(); }
