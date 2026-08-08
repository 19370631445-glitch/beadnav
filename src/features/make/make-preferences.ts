export type MakeCompletionMode = 'tap' | 'button';

export interface MakePreferences {
  completionMode: MakeCompletionMode;
  taskFilter: 'all' | 'unfinished' | 'in-progress' | 'completed';
  taskSort: 'current-order' | 'remaining' | 'code';
}

const STORAGE_PREFIX = 'beadnav.make.preferences.v1.';
const memoryPreferences = new Map<string, MakePreferences>();

export const defaultMakePreferences: MakePreferences = {
  completionMode: 'button',
  taskFilter: 'all',
  taskSort: 'current-order',
};

export function loadMakePreferences(projectId: string): MakePreferences {
  if (typeof localStorage === 'undefined') return memoryPreferences.get(projectId) ?? defaultMakePreferences;
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + projectId);
    return raw ? normalizeMakePreferences(JSON.parse(raw)) : defaultMakePreferences;
  } catch {
    return defaultMakePreferences;
  }
}

export function saveMakePreferences(projectId: string, preferences: MakePreferences): MakePreferences {
  const normalized = normalizeMakePreferences(preferences);
  memoryPreferences.set(projectId, normalized);
  if (typeof localStorage !== 'undefined') {
    try { localStorage.setItem(STORAGE_PREFIX + projectId, JSON.stringify(normalized)); } catch { /* 偏好写入失败不应破坏制作进度。 */ }
  }
  return normalized;
}

export function normalizeMakePreferences(value: unknown): MakePreferences {
  const raw = value && typeof value === 'object' ? value as Partial<MakePreferences> : {};
  return {
    completionMode: raw.completionMode === 'tap' ? 'tap' : 'button',
    taskFilter: raw.taskFilter === 'unfinished' || raw.taskFilter === 'in-progress' || raw.taskFilter === 'completed' ? raw.taskFilter : 'all',
    taskSort: raw.taskSort === 'remaining' || raw.taskSort === 'code' ? raw.taskSort : 'current-order',
  };
}
