import type { PaletteColor, PatternProject } from '@/types/pattern';

/** 根据格子状态计算进度，避免页面自行重复统计。 */
export function getCompletionPercent(project: PatternProject): number {
  if (project.completionProgress.totalCells === 0) return 0;
  return Math.round(
    (project.completionProgress.completedCells / project.completionProgress.totalCells) * 100,
  );
}

/** 返回某个色号还未完成的拼豆数量。 */
export function getRemainingCount(project: PatternProject, colorCode: string): number {
  return project.cells.filter(
    (cell) => cell.colorCode === colorCode && cell.status !== 'completed',
  ).length;
}

/** 为列表页准备含剩余数量的调色板信息。 */
export function getPaletteWithRemaining(project: PatternProject): (PaletteColor & { remainingCount: number })[] {
  return project.palette.map((color) => ({
    ...color,
    remainingCount: getRemainingCount(project, color.code),
  }));
}
