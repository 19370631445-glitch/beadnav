import type { ColorReferenceProfileV1, PaletteEntry, PatternProject } from '@/types/pattern';
import { rgbToLab, type LabColor } from './color-math';

export type ReferenceSlotState = 'legend-auto' | 'manual' | 'mixed' | 'missing' | 'invalid' | 'deleted';

export interface ReferenceSlotSummary {
  slot: number;
  code: string;
  legendAuto: number;
  manual: number;
  invalid: number;
  usable: number;
  state: ReferenceSlotState;
  samples: ReferenceSampleDiagnostic[];
}

/** 仅用于扫描页诊断：把“无效”拆成可以反馈给用户的具体原因。 */
export interface ReferenceSampleDiagnostic {
  source: 'manual' | 'legend-auto';
  rgb: { r: number; g: number; b: number } | null;
  lab: LabColor | null;
  valid: boolean;
  reason: 'valid' | 'missing-rgb' | 'fingerprint-mismatch' | 'deleted-palette-entry';
}

/** 原始持久化形状摘要：专门用于区分“没有写入”与“写入后被判为无效”。 */
export function rawReferenceProfileSummary(profile: ColorReferenceProfileV1 | null) {
  if (!profile) return { profileRevision: null, projectId: null, paletteProfileId: null, samplesByPaletteSlot: {} as Record<string, { count: number; sources: string[] }> };
  return {
    profileRevision: profile.updatedAt,
    projectId: profile.projectId,
    paletteProfileId: profile.paletteProfileId,
    samplesByPaletteSlot: Object.fromEntries(Object.entries(profile.samplesByPaletteSlot).map(([slot, samples]) => [slot, { count: samples.length, sources: samples.map((sample) => sample.source ?? 'manual') }])),
  };
}

export function imageFingerprint(project: PatternProject): string | null {
  if (!project.image) return null;
  const image = project.image;
  // 图例页旧版本已用此格式写入 legend-auto 样本。这里统一格式，避免同一张图被误判为已替换。
  return `${image.storageKey}:${image.width}x${image.height}:${image.fileSize}`;
}

/** 图片已替换时，带有旧图片指纹的图例自动样本不参与扫描；旧手工样本仍保留以便用户审查。 */
export function summarizeReferenceProfile(palette: PaletteEntry[], profile: ColorReferenceProfileV1, currentFingerprint: string | null): ReferenceSlotSummary[] {
  const paletteSlots = new Set(palette.map((entry) => entry.slot));
  const visible: ReferenceSlotSummary[] = palette.map((entry) => {
    const samples = profile.samplesByPaletteSlot[String(entry.slot)] ?? [];
    const diagnostics = samples.map((sample): ReferenceSampleDiagnostic => {
      const rgb = Number.isFinite(sample.color?.r) && Number.isFinite(sample.color?.g) && Number.isFinite(sample.color?.b) ? { r: sample.color.r, g: sample.color.g, b: sample.color.b } : null;
      if (!rgb) return { source: sample.source ?? 'manual', rgb: null, lab: null, valid: false, reason: 'missing-rgb' };
      if (sample.source === 'legend-auto' && Boolean(sample.sourceImageFingerprint) && sample.sourceImageFingerprint !== currentFingerprint) return { source: 'legend-auto', rgb, lab: rgbToLab(rgb), valid: false, reason: 'fingerprint-mismatch' };
      return { source: sample.source ?? 'manual', rgb, lab: rgbToLab(rgb), valid: true, reason: 'valid' };
    });
    const invalid = diagnostics.filter((sample) => !sample.valid).length;
    const legendAuto = samples.filter((sample) => sample.source === 'legend-auto').length;
    const manual = samples.length - legendAuto;
    const usable = diagnostics.filter((sample) => sample.valid).length;
    const state: ReferenceSlotState = invalid > 0 && usable === 0 ? 'invalid' : usable === 0 ? 'missing' : legendAuto > 0 && manual > 0 ? 'mixed' : legendAuto > 0 ? 'legend-auto' : 'manual';
    return { slot: entry.slot, code: entry.code, legendAuto, manual, invalid, usable, state, samples: diagnostics };
  });
  Object.keys(profile.samplesByPaletteSlot).forEach((rawSlot) => {
    const slot = Number(rawSlot);
    if (!paletteSlots.has(slot)) visible.push({ slot, code: '已删除色号', legendAuto: 0, manual: 0, invalid: profile.samplesByPaletteSlot[rawSlot].length, usable: 0, state: 'deleted', samples: profile.samplesByPaletteSlot[rawSlot].map((sample) => ({ source: sample.source ?? 'manual', rgb: null, lab: null, valid: false, reason: 'deleted-palette-entry' })) });
  });
  return visible;
}

export function filterUsableReferenceProfile(profile: ColorReferenceProfileV1, currentFingerprint: string | null): ColorReferenceProfileV1 {
  return {
    ...profile,
    samplesByPaletteSlot: Object.fromEntries(Object.entries(profile.samplesByPaletteSlot).map(([slot, samples]) => [slot, samples.filter((sample) => Number.isFinite(sample.color?.r) && Number.isFinite(sample.color?.g) && Number.isFinite(sample.color?.b) && (sample.source !== 'legend-auto' || !sample.sourceImageFingerprint || sample.sourceImageFingerprint === currentFingerprint))])),
  };
}
