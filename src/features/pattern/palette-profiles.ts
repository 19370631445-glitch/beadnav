import type { PaletteEntry } from '@/types/pattern';

/** 色卡档案描述只保存来源信息，不把 displayColor 当成颜色识别依据。 */
export interface PaletteProfile {
  id: string;
  brand: string;
  series: string | null;
  beadSize: string | null;
  version: number;
  sourceName: string | null;
  sourceUrl: string | null;
  isBuiltIn: boolean;
  isEditable: boolean;
}

/** 为后续离线 JSON / CSV 色卡导入预留的数据契约；当前阶段不提供读取或导入 UI。 */
export interface PaletteProfileImportPayload {
  format: 'json' | 'csv';
  profile: PaletteProfile;
  entries: {
    code: string;
    displayColor?: string | null;
    note?: string | null;
  }[];
}

export const CUSTOM_PALETTE_PROFILE_ID = 'custom';
export const MARD_221_PALETTE_PROFILE_ID = 'mard-221';

export const PALETTE_PROFILES: readonly PaletteProfile[] = [
  { id: MARD_221_PALETTE_PROFILE_ID, brand: 'MARD', series: '221', beadSize: null, version: 1, sourceName: 'MARD 221（开发示例）', sourceUrl: null, isBuiltIn: true, isEditable: false },
  { id: CUSTOM_PALETTE_PROFILE_ID, brand: '自定义', series: null, beadSize: null, version: 1, sourceName: null, sourceUrl: null, isBuiltIn: true, isEditable: true },
];

/** 仅为开发和测试提供的快捷示例；中性灰只是预览占位，绝非品牌官方色值。 */
export const MARD_221_EXAMPLE_CODES = ['H7', 'H18', 'H22', 'C12', 'M15'] as const;

export function getPaletteProfile(profileId: string): PaletteProfile | null { return PALETTE_PROFILES.find((profile) => profile.id === profileId) ?? null; }
export function isKnownPaletteProfile(profileId: string): boolean { return getPaletteProfile(profileId) !== null; }
export function examplePaletteEntryInput(code: string): Omit<PaletteEntry, 'id' | 'slot' | 'paletteProfileId' | 'createdAt' | 'updatedAt'> { return { code, displayColor: '#808080', expectedCount: null, note: '开发示例；显示颜色可手动修改，不代表官方色值。' }; }
