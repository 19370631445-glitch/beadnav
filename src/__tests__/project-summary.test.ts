import { mockProjects } from '@/features/projects/mock-projects';
import { getCompletionPercent, getPaletteWithRemaining, getRemainingCount } from '@/features/projects/project-summary';

describe('项目摘要', () => {
  const project = mockProjects[0];

  it('按已完成格子计算百分比', () => {
    expect(getCompletionPercent(project)).toBe(25);
  });

  it('按完整色号统计剩余数量，而不是按显示颜色合并', () => {
    expect(getRemainingCount(project, 'H18')).toBe(1);
    expect(getRemainingCount(project, 'H22')).toBe(2);
  });

  it('为调色板生成剩余数量', () => {
    expect(getPaletteWithRemaining(project).find((color) => color.code === 'C12')?.remainingCount).toBe(1);
  });
});
