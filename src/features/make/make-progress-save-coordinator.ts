import type { WorkProgressV1 } from '@/types/pattern';

export type MakeSaveState = 'saved' | 'saving' | 'failed';

export interface MakeSaveSnapshot {
  state: MakeSaveState;
  savedAt: string | null;
  error: unknown | null;
}

/**
 * 把快速连续的完成、导航和切板保存串行化。旧请求结束时不能覆盖较新的页面状态；
 * 失败时保留最新 WorkProgress，用户可以显式重试。
 */
export class MakeProgressSaveCoordinator {
  private queue: Promise<void> = Promise.resolve();
  private revision = 0;
  private latest: WorkProgressV1 | null = null;

  constructor(
    private readonly save: (progress: WorkProgressV1) => Promise<void>,
    private readonly onState: (snapshot: MakeSaveSnapshot) => void,
  ) {}

  enqueue(progress: WorkProgressV1): Promise<void> {
    this.latest = progress;
    const revision = ++this.revision;
    this.onState({ state: 'saving', savedAt: null, error: null });
    this.queue = this.queue.catch(() => undefined).then(async () => {
      try {
        await this.save(progress);
        if (revision === this.revision) this.onState({ state: 'saved', savedAt: new Date().toISOString(), error: null });
      } catch (error) {
        if (revision === this.revision) this.onState({ state: 'failed', savedAt: null, error });
        throw error;
      }
    });
    return this.queue;
  }

  retry(): Promise<void> {
    if (!this.latest) return Promise.resolve();
    return this.enqueue(this.latest);
  }

  waitForIdle(): Promise<void> {
    return this.queue;
  }
}
