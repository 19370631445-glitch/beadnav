import { bilinearPoint } from '@/features/pattern/cell-geometry';
import type { ColorReferenceProfileV1, ExtractionCellStatus, ExtractionThresholds, PaletteEntry, PatternExtractionCell, PatternExtractionStatistics, RgbColor } from '@/types/pattern';
import { deltaE, medianRgb, rgbToLab, trimmedMeanRgb } from './color-math';

export const defaultExtractionThresholds: ExtractionThresholds = { maxDistance: 18, minDistanceGap: 4, minReferenceSeparation: 3 };
export interface PixelReader { width: number; height: number; read(x: number, y: number): RgbColor | null; }

/** 在格子 20%–80% 的内区进行 5×5 分布采样，避开边线并支持轻微透视四边形。 */
export function sampleCellInterior(reader: PixelReader, row: number, column: number, rows: number, columns: number, calibration: Parameters<typeof bilinearPoint>[0]): RgbColor | null {
  const colors: RgbColor[] = [];
  for (let y = 0; y < 5; y += 1) for (let x = 0; x < 5; x += 1) {
    const u = (column + .2 + x * .15) / columns;
    const v = (row + .2 + y * .15) / rows;
    const point = bilinearPoint(calibration, u, v);
    const color = reader.read(Math.round(point.x * (reader.width - 1)), Math.round(point.y * (reader.height - 1)));
    if (color) colors.push(color);
  }
  return trimmedMeanRgb(colors);
}

export function sampleReferenceArea(reader: PixelReader, normalizedX: number, normalizedY: number, radius: number): RgbColor | null {
  const colors: RgbColor[] = [];
  for (let y = -radius; y <= radius; y += 1) for (let x = -radius; x <= radius; x += 1) {
    const color = reader.read(Math.round(normalizedX * (reader.width - 1)) + x, Math.round(normalizedY * (reader.height - 1)) + y);
    if (color) colors.push(color);
  }
  return medianRgb(colors);
}

export function referenceColorForSlot(profile: ColorReferenceProfileV1, slot: number): RgbColor | null { return medianRgb(profile.samplesByPaletteSlot[String(slot)]?.map((sample) => sample.color) ?? []); }

export function classifySample(sampledColor: RgbColor | null, palette: PaletteEntry[], profile: ColorReferenceProfileV1, thresholds: ExtractionThresholds): PatternExtractionCell {
  if (!sampledColor) return emptyCell('unassigned');
  const measured = rgbToLab(sampledColor);
  const candidates = palette.map((entry) => ({ slot: entry.slot, distance: referenceColorForSlot(profile, entry.slot) })).filter((item): item is { slot: number; distance: RgbColor } => item.distance !== null).map((item) => ({ slot: item.slot, distance: deltaE(measured, rgbToLab(item.distance)) })).sort((left, right) => left.distance - right.distance);
  if (!candidates.length) return { ...emptyCell('unassigned'), sampledColor };
  const best = candidates[0], second = candidates[1] ?? null;
  const gap = second ? second.distance - best.distance : Number.POSITIVE_INFINITY;
  const status: ExtractionCellStatus = best.distance > thresholds.maxDistance ? 'unassigned' : gap < thresholds.minDistanceGap ? 'uncertain' : 'confident';
  return { index: -1, sampledColor, bestPaletteSlot: best.slot, bestDistance: best.distance, secondPaletteSlot: second?.slot ?? null, secondDistance: second?.distance ?? null, confidence: status === 'confident' ? Math.max(0, Math.min(1, (thresholds.maxDistance - best.distance + gap) / (thresholds.maxDistance + thresholds.minDistanceGap))) : 0, status, review: 'none', reviewPaletteSlot: null };
}

export function referenceWarnings(palette: PaletteEntry[], profile: ColorReferenceProfileV1, thresholds: ExtractionThresholds): string[] {
  const warnings: string[] = [];
  for (let left = 0; left < palette.length; left += 1) for (let right = left + 1; right < palette.length; right += 1) {
    const leftColor = referenceColorForSlot(profile, palette[left].slot), rightColor = referenceColorForSlot(profile, palette[right].slot);
    if (leftColor && rightColor && deltaE(rgbToLab(leftColor), rgbToLab(rightColor)) < thresholds.minReferenceSeparation) warnings.push(`${palette[left].code} 与 ${palette[right].code} 的参考色过于接近，相关格子会保留为不确定。`);
  }
  return warnings;
}

export function calculateExtractionStatistics(cells: PatternExtractionCell[]): PatternExtractionStatistics {
  const byPaletteSlot: Record<string, number> = {}; let confident = 0; let uncertain = 0; let unassigned = 0;
  cells.forEach((cell) => { const assigned = cell.review === 'slot' ? cell.reviewPaletteSlot : cell.status === 'confident' ? cell.bestPaletteSlot : null; if (assigned) byPaletteSlot[String(assigned)] = (byPaletteSlot[String(assigned)] ?? 0) + 1; if (cell.status === 'confident') confident += 1; else if (cell.status === 'uncertain') uncertain += 1; else unassigned += 1; });
  return { confident, uncertain, unassigned, elapsedMs: 0, averageCellMs: 0, byPaletteSlot };
}

function emptyCell(status: ExtractionCellStatus): PatternExtractionCell { return { index: -1, sampledColor: null, bestPaletteSlot: null, bestDistance: null, secondPaletteSlot: null, secondDistance: null, confidence: 0, status, review: 'none', reviewPaletteSlot: null }; }
