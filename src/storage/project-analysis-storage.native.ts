import type { ColorReferenceProfileBackupV1, ColorReferenceProfileV1, LegendDetectionDraftV1, PatternExtractionDraftV1, PatternMapBackupV1 } from '@/types/pattern';
import type { ProjectAnalysisStorage } from './project-analysis-storage';

/** 图例检测同样仅在 Web 提供真实像素/OCR 能力，原生端保留明确且不误导的接口。 */
export class NativeProjectAnalysisStorage implements ProjectAnalysisStorage {
  async initialize() {}
  async loadReferenceProfile(_id: string): Promise<ColorReferenceProfileV1 | null> { return null; }
  async saveReferenceProfile(_id: string, _value: ColorReferenceProfileV1): Promise<void> { throw new Error('当前设备暂不支持自动提取，请在 Web 浏览器中打开项目。'); }
  async loadDraft(_id: string): Promise<PatternExtractionDraftV1 | null> { return null; }
  async saveDraft(_id: string, _value: PatternExtractionDraftV1): Promise<void> { throw new Error('当前设备暂不支持自动提取，请在 Web 浏览器中打开项目。'); }
  async loadBackup(_id: string): Promise<PatternMapBackupV1 | null> { return null; }
  async saveBackup(_id: string, _value: PatternMapBackupV1): Promise<void> { throw new Error('当前设备暂不支持自动提取，请在 Web 浏览器中打开项目。'); }
  async loadLegendDraft(_id: string): Promise<LegendDetectionDraftV1 | null> { return null; }
  async saveLegendDraft(_id: string, _value: LegendDetectionDraftV1): Promise<void> { throw new Error('当前设备暂不支持图例自动检测，请在 Web 浏览器中打开项目。'); }
  async loadReferenceProfileBackup(_id: string): Promise<ColorReferenceProfileBackupV1 | null> { return null; }
  async saveReferenceProfileBackup(_id: string, _value: ColorReferenceProfileBackupV1): Promise<void> { throw new Error('当前设备暂不支持图例自动检测，请在 Web 浏览器中打开项目。'); }
  async deleteProject(_id: string): Promise<void> {}
}
