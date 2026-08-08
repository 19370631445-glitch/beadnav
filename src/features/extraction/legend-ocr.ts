import type { LegendOcrCandidate, PaletteEntry } from '@/types/pattern';

/** OCR 仅为候选提供线索：只有与现有条目精确相符的 code 才有建议 slot。 */
export function normalizeLegendOcr(rawText: string): { rawText: string; normalizedText: string | null; correctionUsed: boolean } {
  const raw = rawText.trim().replace(/\s+/g, '').toUpperCase();
  const direct = /^[A-Z][0-9]{1,3}$/.test(raw) ? raw : null;
  if (direct) return { rawText: rawText.trim(), normalizedText: direct, correctionUsed: false };
  const corrected = raw.replace(/[O]/g, '0').replace(/[IL]/g, '1').replace(/S/g, '5').replace(/B/g, '8');
  const candidate = /^[A-Z][0-9]{1,3}$/.test(corrected) ? corrected : null;
  return { rawText: rawText.trim(), normalizedText: candidate, correctionUsed: candidate !== null };
}

export function associateLegendOcr(swatchId: string, rawText: string, confidence: number, palette: PaletteEntry[], ocrBounds: LegendOcrCandidate['ocrBounds'] = null, status: LegendOcrCandidate['status'] = 'success', errorMessage: string | null = null): LegendOcrCandidate {
  const normalized = normalizeLegendOcr(rawText);
  const matched = normalized.normalizedText ? palette.filter((entry) => entry.code.toUpperCase() === normalized.normalizedText) : [];
  // 被修正的易混淆字符不够可靠，保持候选但不直接给出建议 slot。
  const suggested = !normalized.correctionUsed && confidence >= .7 && matched.length === 1 ? matched[0].slot : null;
  return { swatchId, ocrBounds, rawText: normalized.rawText, normalizedText: normalized.normalizedText, confidence: Math.max(0, Math.min(1, normalized.correctionUsed ? confidence * .65 : confidence)), status, errorMessage, suggestedPaletteSlot: status === 'success' ? suggested : null, candidatePaletteSlots: matched.map((entry) => entry.slot) };
}
