import { PatternMapSaveCoordinator } from '@/features/pattern/pattern-map-save-coordinator';

describe('PatternMapSaveCoordinator', () => {
  it('按入队顺序串行写入，旧快照不会在新快照之后覆盖它', async () => {
    const calls: string[] = [];
    let releaseFirst: (() => void) | undefined;
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const coordinator = new PatternMapSaveCoordinator<string>(async (value) => {
      calls.push(`start:${value}`);
      if (value === 'old') await firstGate;
      calls.push(`end:${value}`);
    });

    const first = coordinator.enqueue('old');
    const second = coordinator.enqueue('new');
    await Promise.resolve();
    expect(calls).toEqual(['start:old']);

    releaseFirst?.();
    await Promise.all([first.completed, second.completed]);
    expect(calls).toEqual(['start:old', 'end:old', 'start:new', 'end:new']);
    expect(coordinator.latestRevision).toBe(second.revision);
  });

  it('单次保存失败不会阻断后续更高 revision 的保存', async () => {
    const calls: string[] = [];
    const coordinator = new PatternMapSaveCoordinator<string>(async (value) => {
      calls.push(value);
      if (value === 'broken') throw new Error('write failed');
    });

    const broken = coordinator.enqueue('broken');
    const current = coordinator.enqueue('current');
    await expect(broken.completed).rejects.toThrow('write failed');
    await expect(current.completed).resolves.toBeUndefined();
    expect(calls).toEqual(['broken', 'current']);
  });
});
