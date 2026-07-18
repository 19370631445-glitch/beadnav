import type { ColorReferenceProfileV1, PatternExtractionDraftV1, PatternMapBackupV1 } from '@/types/pattern';
import type { ProjectAnalysisStorage } from './project-analysis-storage';

/** Phase 3A 明确只支持 Web 像素读取；原生端保留接口以便后续采用合适的本地图片解码器。 */
export class NativeProjectAnalysisStorage implements ProjectAnalysisStorage {
  async initialize() {}
  async loadReferenceProfile(_id: string): Promise<ColorReferenceProfileV1 | null> { return null; }
  async saveReferenceProfile(_id: string, _value: ColorReferenceProfileV1): Promise<void> { throw new Error('当前设备暂不支持自动提取，请在 Web 浏览器中打开项目。'); }
  async loadDraft(_id: string): Promise<PatternExtractionDraftV1 | null> { return null; }
  async saveDraft(_id: string, _value: PatternExtractionDraftV1): Promise<void> { throw new Error('当前设备暂不支持自动提取，请在 Web 浏览器中打开项目。'); }
  async loadBackup(_id: string): Promise<PatternMapBackupV1 | null> { return null; }
  async saveBackup(_id: string, _value: PatternMapBackupV1): Promise<void> { throw new Error('当前设备暂不支持自动提取，请在 Web 浏览器中打开项目。'); }
  async deleteProject(_id: string): Promise<void> {}
}
