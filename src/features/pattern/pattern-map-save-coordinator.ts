/**
 * 将 PatternMap 写入操作串行化。
 *
 * 用户连续标注时，较早的异步保存可能比后一次保存更晚结束。这个协调器保证
 * 实际写入顺序与入队顺序一致，因此旧快照不会在较新快照之后覆盖本地存储。
 */
export class PatternMapSaveCoordinator<T> {
  private queue: Promise<void> = Promise.resolve();

  private revision = 0;

  public constructor(private readonly save: (value: T) => Promise<void>) {}

  public enqueue(value: T): { revision: number; completed: Promise<void> } {
    const revision = ++this.revision;
    const completed = this.queue.then(() => this.save(value));

    // 失败不能阻断后续保存；调用方仍可通过 completed 处理这一次的错误。
    this.queue = completed.catch(() => undefined);

    return { revision, completed };
  }

  public get latestRevision(): number {
    return this.revision;
  }
}
