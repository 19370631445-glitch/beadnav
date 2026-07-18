export type CoordinateSort = 'row' | 'column';

export interface WorkbenchPreferences {
  showGrid: boolean;
  dimOpacity: number;
  highlightOpacity: number;
  lastSelectedSlot: number | null;
  coordinateSort: CoordinateSort;
  sidebarCollapsed: boolean;
}

const STORAGE_PREFIX = 'beadnav.workbench.preferences.v1.';

export const defaultWorkbenchPreferences: WorkbenchPreferences = {
  showGrid: true,
  dimOpacity: 0.42,
  highlightOpacity: 0.7,
  lastSelectedSlot: null,
  coordinateSort: 'row',
  sidebarCollapsed: false,
};

/** Web 独立 localStorage key；原生端不新增依赖，当前会话保留默认/内存状态。 */
export function loadWorkbenchPreferences(projectId: string): WorkbenchPreferences {
  if (typeof localStorage === 'undefined') return defaultWorkbenchPreferences;
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + projectId);
    if (!raw) return defaultWorkbenchPreferences;
    return normalizePreferences(JSON.parse(raw));
  } catch {
    return defaultWorkbenchPreferences;
  }
}

export function saveWorkbenchPreferences(projectId: string, preferences: WorkbenchPreferences): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_PREFIX + projectId, JSON.stringify(normalizePreferences(preferences)));
  } catch {
    // 偏好写入失败不影响只读工作台，也不触碰 PatternMap 或项目时间戳。
  }
}

function normalizePreferences(value: unknown): WorkbenchPreferences {
  const raw = value && typeof value === 'object' ? value as Partial<WorkbenchPreferences> : {};
  return {
    showGrid: typeof raw.showGrid === 'boolean' ? raw.showGrid : defaultWorkbenchPreferences.showGrid,
    dimOpacity: clampNumber(raw.dimOpacity, defaultWorkbenchPreferences.dimOpacity),
    highlightOpacity: clampNumber(raw.highlightOpacity, defaultWorkbenchPreferences.highlightOpacity),
    lastSelectedSlot: Number.isInteger(raw.lastSelectedSlot) && (raw.lastSelectedSlot ?? 0) > 0 ? raw.lastSelectedSlot! : null,
    coordinateSort: raw.coordinateSort === 'column' ? 'column' : 'row',
    sidebarCollapsed: typeof raw.sidebarCollapsed === 'boolean' ? raw.sidebarCollapsed : false,
  };
}

function clampNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : fallback;
}
