export interface BatchRunOptions { total: number; batchSize: number; isCancelled: () => boolean; processBatch: (start: number, end: number) => void; onProgress?: (completed: number) => void; yieldControl?: () => Promise<void>; }

/** 分批让出浏览器主线程；取消只停止草稿生成，绝不触碰已保存 PatternMap。 */
export async function runExtractionBatches(options: BatchRunOptions): Promise<boolean> {
  for (let start = 0; start < options.total; start += options.batchSize) {
    if (options.isCancelled()) return false;
    const end = Math.min(options.total, start + options.batchSize);
    options.processBatch(start, end); options.onProgress?.(end);
    await (options.yieldControl?.() ?? new Promise<void>((resolve) => setTimeout(resolve, 0)));
  }
  return true;
}
