/** Native 端保留与 Web 一致的接口，但不在本阶段读取图片像素或启动 OCR。 */
export type LegendOcrEngineStage = 'initializing-worker' | 'loading-language' | 'recognizing';
export interface LegendOcrWorkerSession { recognize: (pngBlob: Blob, onProgress?: (progress: number) => void) => Promise<{ text: string; confidence: number }>; terminate: () => Promise<void>; }
export interface LegendOcrWorkerOptions { onStage?: (stage: LegendOcrEngineStage, detail?: string) => void; }
export async function recognizeLegendText(_input?: Blob, _onProgress?: (progress: number) => void): Promise<{ text: string; confidence: number }> { throw new Error('当前设备暂不支持图例 OCR，请在 Web 浏览器中打开项目。'); }
export async function createLegendOcrWorker(_options: LegendOcrWorkerOptions = {}): Promise<LegendOcrWorkerSession> { throw new Error('当前设备暂不支持图例 OCR，请在 Web 浏览器中打开项目。'); }
