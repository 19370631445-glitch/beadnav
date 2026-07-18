import type { PaletteEntry, PatternMapV1 } from '@/types/pattern';
import { CUSTOM_PALETTE_PROFILE_ID, isKnownPaletteProfile } from './palette-profiles';

export interface AnnotationOperation { changedCells: number[]; previousSlots: number[]; nextSlots: number[]; timestamp: string; }
export interface PatternCounts { annotated: number; unannotated: number; bySlot: Map<number, number>; }

export function createEmptyPatternMap(projectId: string, rows: number, columns: number, calibrationUpdatedAt: string, now = new Date().toISOString(), paletteProfileId = CUSTOM_PALETTE_PROFILE_ID): PatternMapV1 {
  if (!Number.isInteger(rows) || rows <= 0 || !Number.isInteger(columns) || columns <= 0) throw new Error('图纸行列数必须是正整数。');
  if (!isKnownPaletteProfile(paletteProfileId)) throw new Error('色卡档案不存在。');
  return { version: 1, projectId, rows, columns, calibrationUpdatedAt, paletteProfileId, palette: [], cellPaletteSlots: Array(rows * columns).fill(0), createdAt: now, updatedAt: now };
}

export function normalizeColorCode(code: string): string {
  const normalized = code.trim().toUpperCase();
  if (!normalized) throw new Error('色号不能为空。');
  return normalized;
}

/** 快捷色号与手动输入共用查找规则：同一档案内 code 忽略大小写。 */
export function findPaletteEntryByCode(map: PatternMapV1, code: string): PaletteEntry | null {
  const normalized = normalizeColorCode(code);
  return map.palette.find((entry) => entry.code.toUpperCase() === normalized) ?? null;
}

export function addPaletteEntry(map: PatternMapV1, input: Omit<PaletteEntry, 'id' | 'slot' | 'paletteProfileId' | 'createdAt' | 'updatedAt'> & { id?: string }, now = new Date().toISOString()): PatternMapV1 {
  const code = normalizeColorCode(input.code);
  if (map.palette.some((entry) => entry.code.toUpperCase() === code)) throw new Error(`色号 ${code} 已存在。`);
  const slot = Math.max(0, ...map.palette.map((entry) => entry.slot)) + 1;
  const entry: PaletteEntry = { id: input.id ?? `palette-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, slot, paletteProfileId: map.paletteProfileId, code, displayColor: input.displayColor.trim() || '#808080', expectedCount: normalizeExpectedCount(input.expectedCount), note: input.note?.trim() || null, createdAt: now, updatedAt: now };
  return { ...map, palette: [...map.palette, entry], updatedAt: now };
}

export function updatePaletteEntry(map: PatternMapV1, slot: number, changes: Partial<Pick<PaletteEntry, 'code' | 'displayColor' | 'expectedCount' | 'note'>>, now = new Date().toISOString()): PatternMapV1 {
  const current = map.palette.find((entry) => entry.slot === slot); if (!current) throw new Error('找不到要编辑的色号。');
  const code = changes.code === undefined ? current.code : normalizeColorCode(changes.code);
  if (map.palette.some((entry) => entry.slot !== slot && entry.code.toUpperCase() === code)) throw new Error(`色号 ${code} 已存在。`);
  return { ...map, palette: map.palette.map((entry) => entry.slot === slot ? { ...entry, code, displayColor: changes.displayColor?.trim() || entry.displayColor, expectedCount: changes.expectedCount === undefined ? entry.expectedCount : normalizeExpectedCount(changes.expectedCount), note: changes.note === undefined ? entry.note : changes.note?.trim() || null, updatedAt: now } : entry), updatedAt: now };
}

/** 删除被使用色号时，调用方必须先征得用户确认；只清掉该 slot，不重排其余 slot。 */
export function deletePaletteEntry(map: PatternMapV1, slot: number, now = new Date().toISOString()): PatternMapV1 {
  if (!map.palette.some((entry) => entry.slot === slot)) throw new Error('找不到要删除的色号。');
  return { ...map, palette: map.palette.filter((entry) => entry.slot !== slot), cellPaletteSlots: map.cellPaletteSlots.map((value) => value === slot ? 0 : value), updatedAt: now };
}

export function countPatternMap(map: PatternMapV1): PatternCounts {
  const bySlot = new Map<number, number>(); let annotated = 0;
  map.cellPaletteSlots.forEach((slot) => { if (slot > 0) { annotated += 1; bySlot.set(slot, (bySlot.get(slot) ?? 0) + 1); } });
  return { annotated, unannotated: map.cellPaletteSlots.length - annotated, bySlot };
}

export function applySlots(map: PatternMapV1, indices: Iterable<number>, slot: number, now = new Date().toISOString()): { map: PatternMapV1; operation: AnnotationOperation | null } {
  const unique = [...new Set(indices)].filter((index) => Number.isInteger(index) && index >= 0 && index < map.cellPaletteSlots.length);
  if (slot !== 0 && !map.palette.some((entry) => entry.slot === slot)) throw new Error('当前画笔色号不存在。');
  const changedCells = unique.filter((index) => map.cellPaletteSlots[index] !== slot);
  if (!changedCells.length) return { map, operation: null };
  const previousSlots = changedCells.map((index) => map.cellPaletteSlots[index]);
  const nextSlots = changedCells.map(() => slot);
  const cellPaletteSlots = [...map.cellPaletteSlots]; changedCells.forEach((index) => { cellPaletteSlots[index] = slot; });
  return { map: { ...map, cellPaletteSlots, updatedAt: now }, operation: { changedCells, previousSlots, nextSlots, timestamp: now } };
}

/** 自动提取审查通过后的多 slot 原子写入：先完整校验，再复制一次 slots 数组并统一返回一个历史操作。 */
export function applySlotAssignments(map: PatternMapV1, assignments: ReadonlyMap<number, number>, now = new Date().toISOString()): { map: PatternMapV1; operation: AnnotationOperation | null } {
  const validSlots = new Set(map.palette.map((entry) => entry.slot));
  const entries = [...assignments.entries()].filter(([index]) => Number.isInteger(index) && index >= 0 && index < map.cellPaletteSlots.length);
  entries.forEach(([, slot]) => { if (!validSlots.has(slot)) throw new Error('自动提取结果包含已删除的色号，不能应用。'); });
  const changed = entries.filter(([index, slot]) => map.cellPaletteSlots[index] !== slot);
  if (!changed.length) return { map, operation: null };
  const cellPaletteSlots = [...map.cellPaletteSlots];
  changed.forEach(([index, slot]) => { cellPaletteSlots[index] = slot; });
  return { map: { ...map, cellPaletteSlots, updatedAt: now }, operation: { changedCells: changed.map(([index]) => index), previousSlots: changed.map(([index]) => map.cellPaletteSlots[index]), nextSlots: changed.map(([, slot]) => slot), timestamp: now } };
}

export function replayOperation(map: PatternMapV1, operation: AnnotationOperation, direction: 'undo' | 'redo', now = new Date().toISOString()): PatternMapV1 {
  const cellPaletteSlots = [...map.cellPaletteSlots]; const slots = direction === 'undo' ? operation.previousSlots : operation.nextSlots;
  operation.changedCells.forEach((index, position) => { cellPaletteSlots[index] = slots[position]; });
  return { ...map, cellPaletteSlots, updatedAt: now };
}

/**
 * 仅构造切换结果，不修改原 map。调用方先保存候选结果，保存成功后才替换 UI 状态，
 * 从而避免档案切换失败留下半清空数据。
 */
export function switchPaletteProfile(map: PatternMapV1, paletteProfileId: string, now = new Date().toISOString()): PatternMapV1 {
  if (!isKnownPaletteProfile(paletteProfileId)) throw new Error('色卡档案不存在。');
  if (map.paletteProfileId === paletteProfileId) return map;
  return { ...map, paletteProfileId, palette: [], cellPaletteSlots: Array(map.rows * map.columns).fill(0), updatedAt: now };
}

export function hasPaletteData(map: PatternMapV1): boolean { return map.palette.length > 0 || map.cellPaletteSlots.some((slot) => slot !== 0); }

/** 预计数量不是识别依据，但仍需保证可以安全用于未来的数量核对。 */
function normalizeExpectedCount(value: number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  if (!Number.isInteger(value) || value <= 0) throw new Error('预计数量必须是正整数或留空。');
  return value;
}
