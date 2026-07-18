import { WebProjectImageStorage } from './project-image-storage.web';
import type { ProjectImageStorage } from './project-image-storage';
export function createProjectImageStorage(): ProjectImageStorage { return new WebProjectImageStorage(); }
