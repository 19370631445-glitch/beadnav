import type { ColorReferenceProfileV1, LegendDetectionDraftV1, PaletteEntry, RgbColor } from '@/types/pattern';

export interface WritableLegendReference {
  swatchId: string;
  slot: number;
  code: string;
  color: RgbColor;
  sampleMode: 'append' | 'replace-auto' | 'keep-manual';
}

export interface LegendReferenceWritePlan {
  confirmedIds: string[];
  writable: WritableLegendReference[];
  skipped: { swatchId: string; reason: string }[];
  conflicts: { slot: number; swatchIds: string[] }[];
}

export function confirmedSlot(mapping: LegendDetectionDraftV1['confirmedMappings'][number]): number | null {
  const status = mapping.confirmationStatus ?? (mapping.state === 'confirmed' ? 'confirmed' : mapping.state === 'ignored' ? 'ignored' : 'unconfirmed');
  if (status !== 'confirmed') return null;
  return mapping.confirmedPaletteSlot ?? mapping.paletteSlot;
}

/** 从完整 draft 而不是筛选后的 UI 列表构建计划，保证部分确认不会被遗漏。 */
export function buildLegendReferenceWritePlan(draft: LegendDetectionDraftV1, palette: PaletteEntry[], colorsBySwatch: Record<string, RgbColor>, profile: ColorReferenceProfileV1 | null): LegendReferenceWritePlan {
  const validSlots = new Map(palette.map((entry) => [entry.slot, entry]));
  // 只有重新读取到的 Profile 样本才是“已经写入”的事实。
  // 草稿的 writtenReferenceSwatchIds 可能来自一次已中断或旧实现的写入，不能阻止用户修复空 Profile。
  const alreadyWritten = new Set<string>(Object.values(profile?.samplesByPaletteSlot ?? {}).flat()
    .filter((sample) => sample.source === 'legend-auto' && sample.sourceSwatchId)
    .map((sample) => sample.sourceSwatchId!));
  const confirmedIds: string[] = [];
  const writable: WritableLegendReference[] = [];
  const skipped: { swatchId: string; reason: string }[] = [];
  for (const mapping of draft.confirmedMappings) {
    const slot = confirmedSlot(mapping);
    if (slot === null) continue;
    confirmedIds.push(mapping.swatchId);
    const entry = validSlots.get(slot);
    if (!entry) { skipped.push({ swatchId: mapping.swatchId, reason: 'confirmed slot 不存在于当前 PaletteEntry。' }); continue; }
    if (!colorsBySwatch[mapping.swatchId]) { skipped.push({ swatchId: mapping.swatchId, reason: '候选缺少有效颜色样本。' }); continue; }
    if (mapping.sampleMode === 'keep-manual') { skipped.push({ swatchId: mapping.swatchId, reason: '用户选择了仅保留人工样本。' }); continue; }
    if (alreadyWritten.has(mapping.swatchId)) { skipped.push({ swatchId: mapping.swatchId, reason: '该图例候选已写入，已去重。' }); continue; }
    writable.push({ swatchId: mapping.swatchId, slot, code: entry.code, color: colorsBySwatch[mapping.swatchId], sampleMode: mapping.sampleMode });
  }
  const grouped = new Map<number, string[]>();
  writable.forEach((item) => grouped.set(item.slot, [...(grouped.get(item.slot) ?? []), item.swatchId]));
  const conflicts = [...grouped.entries()].filter(([, swatchIds]) => swatchIds.length > 1).map(([slot, swatchIds]) => ({ slot, swatchIds }));
  return { confirmedIds, writable, skipped, conflicts };
}
