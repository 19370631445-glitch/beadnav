import type { PaletteEntry, PatternMapV1 } from '@/types/pattern';
import { CUSTOM_PALETTE_PROFILE_ID, isKnownPaletteProfile } from './palette-profiles';

export class PatternMapDataError extends Error {
  constructor(message: string) { super(message); this.name = 'PatternMapDataError'; }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const positiveInteger = (value: unknown): value is number => Number.isInteger(value) && (value as number) > 0;
const isoString = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

/** 读取本地 JSON 时做完整检查，避免损坏数据让标注页白屏。 */
export function validatePatternMap(value: unknown): PatternMapV1 {
  if (!isRecord(value) || value.version !== 1) throw new PatternMapDataError('色号标注数据版本无效。');
  if (!isoString(value.projectId) || !positiveInteger(value.rows) || !positiveInteger(value.columns) || !isoString(value.calibrationUpdatedAt) || !isoString(value.createdAt) || !isoString(value.updatedAt)) {
    throw new PatternMapDataError('色号标注数据的基础字段无效。');
  }
  if (!Array.isArray(value.palette) || !Array.isArray(value.cellPaletteSlots)) throw new PatternMapDataError('色号标注数据缺少调色板或格子数组。');
  // Phase 2A 早期的本地 map 没有来源信息，迁移为“自定义”而不是擅自认定为 MARD。
  const paletteProfileId = typeof value.paletteProfileId === 'string' ? value.paletteProfileId : CUSTOM_PALETTE_PROFILE_ID;
  if (!isKnownPaletteProfile(paletteProfileId)) throw new PatternMapDataError('色卡档案不存在或已损坏。');
  const palette = value.palette.map((entry) => validatePaletteEntry(entry, paletteProfileId));
  const slots = new Set<number>(); const codes = new Set<string>();
  palette.forEach((entry) => {
    if (slots.has(entry.slot)) throw new PatternMapDataError('调色板存在重复 slot。');
    if (codes.has(entry.code.toUpperCase())) throw new PatternMapDataError('调色板存在重复色号。');
    slots.add(entry.slot); codes.add(entry.code.toUpperCase());
  });
  const expectedLength = value.rows * value.columns;
  if (value.cellPaletteSlots.length !== expectedLength) throw new PatternMapDataError(`格子数组长度应为 ${expectedLength}。`);
  const cellPaletteSlots = value.cellPaletteSlots.map((slot) => {
    if (!Number.isInteger(slot) || slot < 0 || (slot > 0 && !slots.has(slot))) throw new PatternMapDataError('格子引用了不存在的色号。');
    return slot;
  });
  return { version: 1, projectId: value.projectId, rows: value.rows, columns: value.columns, calibrationUpdatedAt: value.calibrationUpdatedAt, paletteProfileId, palette, cellPaletteSlots, createdAt: value.createdAt, updatedAt: value.updatedAt };
}

function validatePaletteEntry(value: unknown, mapProfileId: string): PaletteEntry {
  if (!isRecord(value) || !isoString(value.id) || !positiveInteger(value.slot) || !isoString(value.code) || !isoString(value.displayColor) || !isoString(value.createdAt) || !isoString(value.updatedAt)) {
    throw new PatternMapDataError('调色板条目无效。');
  }
  if (value.code.trim() !== value.code || value.code !== value.code.toUpperCase()) throw new PatternMapDataError('色号必须为已规范化的大写文本。');
  if (value.expectedCount !== null && !positiveInteger(value.expectedCount)) throw new PatternMapDataError('预计数量必须为正整数或空。');
  if (value.note !== null && typeof value.note !== 'string') throw new PatternMapDataError('色号备注无效。');
  const paletteProfileId = typeof value.paletteProfileId === 'string' ? value.paletteProfileId : mapProfileId;
  if (paletteProfileId !== mapProfileId) throw new PatternMapDataError('色号条目不属于当前色卡档案。');
  return { id: value.id, slot: value.slot, paletteProfileId, code: value.code, displayColor: value.displayColor, expectedCount: value.expectedCount as number | null, note: value.note as string | null, createdAt: value.createdAt, updatedAt: value.updatedAt };
}
