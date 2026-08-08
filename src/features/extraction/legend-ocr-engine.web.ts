export type LegendOcrEngineStage = 'initializing-worker' | 'loading-language' | 'recognizing';
export interface LegendOcrWorkerSession {
  recognize: (pngBlob: Blob, onProgress?: (progress: number) => void) => Promise<{ text: string; confidence: number }>;
  terminate: () => Promise<void>;
}

export interface LegendOcrWorkerOptions { onStage?: (stage: LegendOcrEngineStage, detail?: string) => void; }

/**
 * 一个批次只建立一个 Worker。阶段回调用于页面诊断：若资源加载失败，用户能看到
 * 它卡在“初始化”还是“语言加载”，而不是只看到没有反应的按钮。
 */
export async function createLegendOcrWorker(options: LegendOcrWorkerOptions = {}): Promise<LegendOcrWorkerSession> {
  options.onStage?.('initializing-worker');
  const { createWorker, PSM } = await import('tesseract.js');
  let worker: Awaited<ReturnType<typeof createWorker>> | null = null;
  let activeProgress: ((progress: number) => void) | undefined;
  try {
    options.onStage?.('loading-language');
    worker = await withTimeout(createWorker('eng', undefined, { logger: (message) => {
      if (message.status === 'loading language traineddata' || message.status === 'initializing tesseract') options.onStage?.('loading-language', `${message.status} ${Math.round(message.progress * 100)}%`);
      if (message.status === 'recognizing text') activeProgress?.(message.progress);
    } }), 20_000, '初始化 OCR 引擎超时');
    await worker.setParameters({ tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', tessedit_pageseg_mode: PSM.SINGLE_WORD });
    return {
      recognize: async (pngBlob, onProgress) => {
        if (pngBlob.type !== 'image/png' || pngBlob.size <= 0) throw new Error('OCR 输入不是有效的 PNG Blob。');
        options.onStage?.('recognizing');
        activeProgress = onProgress;
        const result = await withTimeout(worker!.recognize(pngBlob), 25_000, '单个候选 OCR 超时');
        activeProgress = undefined;
        return { text: result.data.text, confidence: Math.max(0, Math.min(1, result.data.confidence / 100)) };
      },
      terminate: async () => { if (worker) { const current = worker; worker = null; await current.terminate(); } },
    };
  } catch (error) {
    if (worker) await worker.terminate().catch(() => undefined);
    throw error;
  }
}

/** 保留单项入口，供小范围调用或测试使用。 */
export async function recognizeLegendText(pngBlob: Blob, onProgress?: (progress: number) => void): Promise<{ text: string; confidence: number }> {
  const worker = await createLegendOcrWorker();
  try { return await worker.recognize(pngBlob, onProgress); } finally { await worker.terminate(); }
}

function withTimeout<T>(promise: Promise<T>, milliseconds: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), milliseconds);
    promise.then((value) => { clearTimeout(timer); resolve(value); }, (error: unknown) => { clearTimeout(timer); reject(error); });
  });
}
