import type { ColorReferenceProfileV1, LegendConfirmedMapping, LegendDetectionDraftV1, LegendFilteredCandidate, LegendOcrCandidate, LegendSwatchCandidate, PaletteEntry, RgbColor } from '@/types/pattern';
import { addReferenceSample, createReferenceProfile } from './extraction-draft-service';

export function createLegendDraft(projectId: string, sourceImageFingerprint: string, paletteUpdatedAt: string, legendBounds: LegendDetectionDraftV1['legendBounds'], swatches: LegendSwatchCandidate[], ocrCandidates: LegendOcrCandidate[], now = new Date().toISOString(), filteredCandidates: LegendFilteredCandidate[] = []): LegendDetectionDraftV1 {
  return { version: 1, projectId, sourceImageFingerprint, paletteUpdatedAt, legendBounds, detectedSwatches: swatches, filteredCandidates, detectionReviewedAt: null, ocrCandidates, confirmedMappings: swatches.map((swatch) => ({ swatchId: swatch.id, paletteSlot: ocrCandidates.find((item) => item.swatchId === swatch.id)?.suggestedPaletteSlot ?? null, state: 'pending', sampleMode: 'append', confirmedAt: null })), createdAt: now, updatedAt: now };
}
export function markLegendDetectionReviewed(draft: LegendDetectionDraftV1, now = new Date().toISOString()): LegendDetectionDraftV1 { return { ...draft, detectionReviewedAt: now, updatedAt: now }; }
export function isLegendDraftReusable(draft: LegendDetectionDraftV1, sourceImageFingerprint: string, palette: PaletteEntry[]): boolean { return draft.sourceImageFingerprint === sourceImageFingerprint && draft.paletteUpdatedAt === paletteUpdatedAt(palette) && draft.confirmedMappings.every((mapping) => mapping.paletteSlot === null || palette.some((entry) => entry.slot === mapping.paletteSlot)); }
export function paletteUpdatedAt(palette: PaletteEntry[]): string { return palette.map((entry) => `${entry.slot}:${entry.updatedAt}`).sort().join('|'); }
export function updateLegendMapping(draft: LegendDetectionDraftV1, swatchId: string, change: Partial<LegendConfirmedMapping>, now = new Date().toISOString()): LegendDetectionDraftV1 {
  return {
    ...draft,
    confirmedMappings: draft.confirmedMappings.map((mapping) => {
      if (mapping.swatchId !== swatchId) return mapping;
      const next = { ...mapping, ...change };
      const state = change.confirmationStatus ?? (change.state === 'confirmed' ? 'confirmed' : change.state === 'ignored' ? 'ignored' : change.state === 'pending' ? 'unconfirmed' : mapping.confirmationStatus ?? (mapping.state === 'confirmed' ? 'confirmed' : mapping.state === 'ignored' ? 'ignored' : 'unconfirmed'));
      const selectedPaletteSlot = change.selectedPaletteSlot ?? (change.paletteSlot !== undefined ? change.paletteSlot : mapping.selectedPaletteSlot ?? mapping.paletteSlot);
      const confirmedPaletteSlot = state === 'confirmed' ? (change.confirmedPaletteSlot ?? change.paletteSlot ?? mapping.confirmedPaletteSlot ?? mapping.paletteSlot) : state === 'unconfirmed' || state === 'ignored' ? null : mapping.confirmedPaletteSlot ?? null;
      return {
        ...next,
        selectedPaletteSlot,
        confirmedPaletteSlot,
        confirmationStatus: state,
        state: state === 'confirmed' ? 'confirmed' : state === 'ignored' ? 'ignored' : 'pending',
        paletteSlot: state === 'confirmed' ? confirmedPaletteSlot : selectedPaletteSlot,
        confirmedAt: state === 'confirmed' ? now : state === 'unconfirmed' || state === 'ignored' ? null : mapping.confirmedAt,
      };
    }),
    updatedAt: now,
  };
}
export function confirmedLegendSlots(draft: LegendDetectionDraftV1): number[] { return draft.confirmedMappings.filter((mapping) => mapping.state === 'confirmed' && mapping.paletteSlot !== null).map((mapping) => mapping.paletteSlot!); }
export function applyLegendReferences(profile: ColorReferenceProfileV1 | null, projectId: string, paletteProfileId: string, draft: LegendDetectionDraftV1, colorsBySwatch: Record<string, RgbColor>, now = new Date().toISOString()): ColorReferenceProfileV1 {
  let next = profile ?? createReferenceProfile(projectId, paletteProfileId, now);
  for (const mapping of draft.confirmedMappings) {
    const confirmation = mapping.confirmationStatus ?? (mapping.state === 'confirmed' ? 'confirmed' : mapping.state === 'ignored' ? 'ignored' : 'unconfirmed');
    const slot = mapping.confirmedPaletteSlot ?? mapping.paletteSlot;
    if (confirmation !== 'confirmed' || slot === null || !colorsBySwatch[mapping.swatchId] || mapping.sampleMode === 'keep-manual') continue;
    if ((next.samplesByPaletteSlot[String(slot)] ?? []).some((sample) => sample.source === 'legend-auto' && sample.sourceSwatchId === mapping.swatchId)) continue;
    if (mapping.sampleMode === 'replace-auto') next = { ...next, samplesByPaletteSlot: { ...next.samplesByPaletteSlot, [String(slot)]: (next.samplesByPaletteSlot[String(slot)] ?? []).filter((sample) => sample.source !== 'legend-auto') }, updatedAt: now };
    const swatch = draft.detectedSwatches.find((item) => item.id === mapping.swatchId);
    next = addReferenceSample(next, slot, colorsBySwatch[mapping.swatchId], now, 'legend-auto', {
      sourceImageFingerprint: draft.sourceImageFingerprint,
      sourceBounds: swatch?.colorSampleBounds ?? swatch?.bounds,
      sourceSwatchId: mapping.swatchId,
    });
  }
  return next;
}
