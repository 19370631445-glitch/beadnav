/** 防止较早的异步读取在较晚的本地编辑之后覆盖页面草稿。 */
export class LatestAsyncRevision {
  private current = 0;

  public begin(): number {
    this.current += 1;
    return this.current;
  }

  public isCurrent(revision: number): boolean {
    return revision === this.current;
  }
}
