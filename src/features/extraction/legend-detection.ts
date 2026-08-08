import type { LegendFilteredCandidate, LegendSwatchCandidate, NormalizedRect, RgbColor } from '@/types/pattern';
import type { PixelReader } from './extraction-engine';
import { medianRgb } from './color-math';
import { deriveLegendTextBounds } from './legend-text-layout';

export interface LegendDetectionOptions { sampleStep: number; minimumArea: number; maximumCandidates: number; maxVariance: number; maxNeighborDistance: number; }
export const defaultLegendDetectionOptions: LegendDetectionOptions = { sampleStep: 3, minimumArea: 36, maximumCandidates: 80, maxVariance: 18, maxNeighborDistance: 28 };
export interface LegendDetectionResult { swatches: LegendSwatchCandidate[]; filteredCandidates: LegendFilteredCandidate[]; directCount: number; gridInferredCount: number; }

/** 图例检测先找明显卡片作为锚点，再利用规则卡片网格补全浅色卡片。 */
export function detectLegendSwatches(reader: PixelReader, bounds: NormalizedRect, options: LegendDetectionOptions = defaultLegendDetectionOptions): LegendSwatchCandidate[] {
  return detectLegendSwatchesWithDiagnostics(reader, bounds, options).swatches;
}

export function normalizeLegendBounds(bounds: NormalizedRect): NormalizedRect {
  const x = clamp(bounds.x), y = clamp(bounds.y);
  return { x, y, width: Math.max(.01, Math.min(1 - x, bounds.width)), height: Math.max(.01, Math.min(1 - y, bounds.height)) };
}

export function detectLegendSwatchesWithDiagnostics(reader: PixelReader, bounds: NormalizedRect, options: LegendDetectionOptions = defaultLegendDetectionOptions): LegendDetectionResult {
  const area = normalizeLegendBounds(bounds);
  const direct = detectDirectCards(reader, area, options);
  const grid = inferGridCards(reader, area, direct.swatches);
  const swatches = [...direct.swatches, ...grid.inferred];
  if (swatches.length > options.maximumCandidates) throw new Error(`检测到超过 ${options.maximumCandidates} 个候选色块；请缩小图例框，排除二维码或图案主体。`);
  return { swatches, filteredCandidates: [...direct.filteredCandidates, ...grid.filteredCandidates], directCount: direct.swatches.length, gridInferredCount: grid.inferred.length };
}

/** 直接检测只负责得到足够可靠的深色或高对比“卡片锚点”。 */
function detectDirectCards(reader: PixelReader, area: NormalizedRect, options: LegendDetectionOptions): { swatches: LegendSwatchCandidate[]; filteredCandidates: LegendFilteredCandidate[] } {
  const left = Math.floor(area.x * (reader.width - 1)), top = Math.floor(area.y * (reader.height - 1));
  const right = Math.ceil((area.x + area.width) * (reader.width - 1)), bottom = Math.ceil((area.y + area.height) * (reader.height - 1));
  const step = Math.max(1, options.sampleStep), columns = Math.max(1, Math.floor((right - left) / step)), rows = Math.max(1, Math.floor((bottom - top) / step));
  const visited = new Uint8Array(rows * columns); const candidates: LegendSwatchCandidate[] = []; const filteredCandidates: LegendFilteredCandidate[] = [];
  const at = (row: number, column: number) => row * columns + column;
  const read = (row: number, column: number) => reader.read(left + column * step, top + row * step);
  const addFiltered = (reason: LegendFilteredCandidate['reason'], x: number, y: number, width: number, height: number) => {
    if (filteredCandidates.length >= 24 || width <= 0 || height <= 0) return;
    filteredCandidates.push({ id: `filtered-${filteredCandidates.length + 1}`, reason, bounds: toNormalizedRect({ x, y, width, height }, reader) });
  };
  for (let row = 0; row < rows; row += 1) for (let column = 0; column < columns; column += 1) {
    if (visited[at(row, column)]) continue;
    const seed = read(row, column);
    // 背景相近只会错过“直接”锚点；稍后由卡片网格和文字/边界证据补全，不能在最终阶段删除。
    if (!seed || isBackground(seed) || localVariance(reader, left + column * step, top + row * step, step) > options.maxVariance) { visited[at(row, column)] = 1; continue; }
    const queue: [number, number][] = [[row, column]]; visited[at(row, column)] = 1; const pixels: [number, number, RgbColor][] = [];
    while (queue.length) {
      const [currentRow, currentColumn] = queue.pop()!; const color = read(currentRow, currentColumn);
      if (!color || colorDistance(seed, color) > options.maxNeighborDistance || localVariance(reader, left + currentColumn * step, top + currentRow * step, step) > options.maxVariance) continue;
      pixels.push([currentRow, currentColumn, color]);
      for (const [nextRow, nextColumn] of [[currentRow - 1, currentColumn], [currentRow + 1, currentColumn], [currentRow, currentColumn - 1], [currentRow, currentColumn + 1]]) {
        if (nextRow < 0 || nextColumn < 0 || nextRow >= rows || nextColumn >= columns || visited[at(nextRow, nextColumn)]) continue;
        visited[at(nextRow, nextColumn)] = 1; queue.push([nextRow, nextColumn]);
      }
    }
    const minAreaInSamples = Math.max(1, Math.ceil(options.minimumArea / (step * step)));
    if (pixels.length < minAreaInSamples) { addFiltered('area-too-small', left + column * step, top + row * step, step, step); continue; }
    const rowValues = pixels.map((item) => item[0]), columnValues = pixels.map((item) => item[1]); const minRow = Math.min(...rowValues), maxRow = Math.max(...rowValues), minColumn = Math.min(...columnValues), maxColumn = Math.max(...columnValues);
    const width = (maxColumn - minColumn + 1) * step, height = (maxRow - minRow + 1) * step;
    if (width < step * 2 || height < step * 2) { addFiltered('aspect-ratio', left + minColumn * step, top + minRow * step, width, height); continue; }
    if (width * height > (right - left) * (bottom - top) * .55) { addFiltered('area-too-large', left + minColumn * step, top + minRow * step, width, height); continue; }
    const cardBounds = toNormalizedRect({ x: left + minColumn * step, y: top + minRow * step, width, height }, reader); const colors = pixels.map((item) => item[2]); const medianColor = medianRgb(colors); if (!medianColor) continue;
    const variance = colorVariance(colors, medianColor);
    const textBounds = deriveLegendTextBounds(cardBounds);
    candidates.push({ id: `swatch-${candidates.length + 1}`, bounds: cardBounds, cardBounds, codeBounds: textBounds.codeBounds, countBounds: textBounds.countBounds, colorSampleBounds: colorSampleBoundsForCard(cardBounds), center: { x: cardBounds.x + cardBounds.width / 2, y: cardBounds.y + cardBounds.height / 2 }, medianColor, pixelVariance: variance, area: width * height, detectionConfidence: Math.max(0, Math.min(1, (1 - variance / Math.max(1, options.maxVariance * 2)) * Math.min(1, pixels.length / (minAreaInSamples * 3)))), source: 'direct-detection', reason: 'direct-card-evidence' });
  }
  return { swatches: mergeSameColorNeighbors(candidates, reader), filteredCandidates };
}

/** 根据直接锚点的典型尺寸、行列中心和间距建立网格，再以文字/边界证据补全浅色卡片。 */
function inferGridCards(reader: PixelReader, area: NormalizedRect, direct: LegendSwatchCandidate[]): { inferred: LegendSwatchCandidate[]; filteredCandidates: LegendFilteredCandidate[] } {
  if (direct.length < 3) return { inferred: [], filteredCandidates: [] };
  const widths = direct.map((item) => item.bounds.width * reader.width), heights = direct.map((item) => item.bounds.height * reader.height);
  const cardWidth = medianNumber(widths), cardHeight = medianNumber(heights);
  if (!cardWidth || !cardHeight) return { inferred: [], filteredCandidates: [] };
  const centersX = direct.map((item) => (item.bounds.x + item.bounds.width / 2) * reader.width); const centersY = direct.map((item) => (item.bounds.y + item.bounds.height / 2) * reader.height);
  const gridX = inferAxisCenters(centersX, cardWidth, area.x * reader.width, (area.x + area.width) * reader.width);
  const gridY = inferAxisCenters(centersY, cardHeight, area.y * reader.height, (area.y + area.height) * reader.height);
  if (gridX.length < 2 || gridY.length < 2 || gridX.length * gridY.length > 160) return { inferred: [], filteredCandidates: [] };
  const inferred: LegendSwatchCandidate[] = []; const filteredCandidates: LegendFilteredCandidate[] = [];
  for (const centerY of gridY) for (const centerX of gridX) {
    const pixelRect = { x: Math.round(centerX - cardWidth / 2), y: Math.round(centerY - cardHeight / 2), width: Math.max(2, Math.round(cardWidth)), height: Math.max(2, Math.round(cardHeight)) };
    const cardBounds = normalizeLegendBounds(toNormalizedRect(pixelRect, reader));
    if (!inside(cardBounds, area) || direct.some((item) => overlapRatio(item.bounds, cardBounds) > .45)) continue;
    const evidence = cardEvidence(reader, pixelRect);
    // 浅色卡片不需要与背景有明显 RGB 差，只要规则网格位置和文字/边界任一证据成立即可保留。
    if (!evidence.hasTextOrBorder) { if (filteredCandidates.length < 24) filteredCandidates.push({ id: `grid-filtered-${filteredCandidates.length + 1}`, bounds: cardBounds, reason: 'background-similar' }); continue; }
    const sampleBounds = colorSampleBoundsForCard(cardBounds); const color = sampleLegendSwatch(reader, sampleBounds);
    if (!color) continue;
    const textBounds = deriveLegendTextBounds(cardBounds);
    inferred.push({ id: `inferred-${inferred.length + 1}`, bounds: cardBounds, cardBounds, codeBounds: textBounds.codeBounds, countBounds: textBounds.countBounds, colorSampleBounds: sampleBounds, center: { x: cardBounds.x + cardBounds.width / 2, y: cardBounds.y + cardBounds.height / 2 }, medianColor: color, pixelVariance: evidence.variance, area: pixelRect.width * pixelRect.height, detectionConfidence: Math.min(.86, .5 + evidence.score * .35), source: 'grid-inferred', reason: evidence.reason });
  }
  return { inferred, filteredCandidates };
}

function inferAxisCenters(values: number[], cardSize: number, lower: number, upper: number): number[] {
  const unique = [...values].sort((a, b) => a - b).filter((value, index, all) => index === 0 || value - all[index - 1] > cardSize * .35);
  if (unique.length < 2) return unique;
  const diffs = unique.slice(1).map((value, index) => value - unique[index]).filter((value) => value > cardSize * .7);
  const step = medianNumber(diffs);
  if (!step || step < cardSize * .75) return unique;
  const output: number[] = []; for (let value = unique[0]; value <= unique[unique.length - 1] + step * .25; value += step) if (value - cardSize / 2 >= lower - 2 && value + cardSize / 2 <= upper + 2) output.push(value);
  return output;
}

function cardEvidence(reader: PixelReader, rect: { x: number; y: number; width: number; height: number }) {
  let dark = 0, total = 0, edgeContrast = 0, edgeTotal = 0; const colors: RgbColor[] = [];
  for (let y = 1; y < rect.height - 1; y += Math.max(1, Math.floor(rect.height / 12))) for (let x = 1; x < rect.width - 1; x += Math.max(1, Math.floor(rect.width / 12))) {
    const color = reader.read(rect.x + x, rect.y + y); if (!color) continue; total += 1; colors.push(color); if (luminance(color) < 205) dark += 1;
  }
  for (let x = 0; x < rect.width; x += Math.max(1, Math.floor(rect.width / 10))) for (const y of [0, rect.height - 1]) { const inside = reader.read(rect.x + x, rect.y + y); const outside = reader.read(rect.x + x, rect.y + y - (y === 0 ? 1 : -1)); if (inside && outside) { edgeTotal += 1; if (Math.abs(luminance(inside) - luminance(outside)) > 8) edgeContrast += 1; } }
  const darkRatio = total ? dark / total : 0, edgeRatio = edgeTotal ? edgeContrast / edgeTotal : 0, variance = colorVariance(colors, medianRgb(colors) ?? { r: 255, g: 255, b: 255 });
  return { hasTextOrBorder: darkRatio >= .025 || edgeRatio >= .2, score: Math.max(darkRatio * 6, edgeRatio), variance, reason: darkRatio >= .025 ? 'grid-position-with-text-evidence' : 'grid-position-with-border-evidence' };
}

/** 卡片、OCR 和颜色取样范围互相独立；采样避开边缘及常见的顶端/右侧文字。 */
export function colorSampleBoundsForCard(card: NormalizedRect): NormalizedRect {
  return normalizeLegendBounds({ x: card.x + card.width * .16, y: card.y + card.height * .42, width: card.width * .52, height: card.height * .40 });
}

export function sampleLegendSwatch(reader: PixelReader, bounds: NormalizedRect): RgbColor | null {
  const samples: RgbColor[] = [];
  for (let row = 1; row <= 7; row += 1) for (let column = 1; column <= 7; column += 1) { const x = Math.round((bounds.x + bounds.width * (column / 8)) * (reader.width - 1)); const y = Math.round((bounds.y + bounds.height * (row / 8)) * (reader.height - 1)); const color = reader.read(x, y); if (color) samples.push(color); }
  return medianRgb(samples);
}

function mergeSameColorNeighbors(candidates: LegendSwatchCandidate[], reader: PixelReader): LegendSwatchCandidate[] {
  const output: LegendSwatchCandidate[] = [];
  for (const candidate of candidates) { const prior = output.find((item) => rectanglesTouch(item.bounds, candidate.bounds) && colorDistance(item.medianColor, candidate.medianColor) < 16); if (!prior) { output.push(candidate); continue; } const x = Math.min(prior.bounds.x, candidate.bounds.x), y = Math.min(prior.bounds.y, candidate.bounds.y); const right = Math.max(prior.bounds.x + prior.bounds.width, candidate.bounds.x + candidate.bounds.width), bottom = Math.max(prior.bounds.y + prior.bounds.height, candidate.bounds.y + candidate.bounds.height); prior.bounds = { x, y, width: right - x, height: bottom - y }; prior.cardBounds = prior.bounds; prior.colorSampleBounds = colorSampleBoundsForCard(prior.bounds); prior.center = { x: x + (right - x) / 2, y: y + (bottom - y) / 2 }; prior.area += candidate.area; prior.medianColor = sampleLegendSwatch(reader, prior.colorSampleBounds) ?? prior.medianColor; prior.detectionConfidence = Math.max(prior.detectionConfidence, candidate.detectionConfidence); }
  return output.map((item, index) => { const bounds = item.cardBounds ?? item.bounds; const textBounds = deriveLegendTextBounds(bounds); return { ...item, id: `swatch-${index + 1}`, codeBounds: textBounds.codeBounds, countBounds: textBounds.countBounds }; });
}
function toNormalizedRect(rect: { x: number; y: number; width: number; height: number }, reader: PixelReader): NormalizedRect { return { x: rect.x / (reader.width - 1), y: rect.y / (reader.height - 1), width: rect.width / (reader.width - 1), height: rect.height / (reader.height - 1) }; }
function inside(inner: NormalizedRect, outer: NormalizedRect) { return inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height; }
function overlapRatio(a: NormalizedRect, b: NormalizedRect) { const width = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)); const height = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)); return width * height / Math.max(.000001, Math.min(a.width * a.height, b.width * b.height)); }
function rectanglesTouch(left: NormalizedRect, right: NormalizedRect) { return left.x <= right.x + right.width + .01 && right.x <= left.x + left.width + .01 && left.y <= right.y + right.height + .01 && right.y <= left.y + left.height + .01; }
function localVariance(reader: PixelReader, x: number, y: number, radius: number): number { const colors: RgbColor[] = []; for (let row = -radius; row <= radius; row += radius) for (let column = -radius; column <= radius; column += radius) { const color = reader.read(x + column, y + row); if (color) colors.push(color); } const median = medianRgb(colors); return median ? colorVariance(colors, median) : Number.POSITIVE_INFINITY; }
function colorVariance(colors: RgbColor[], median: RgbColor) { return colors.length ? colors.reduce((total, color) => total + colorDistance(color, median), 0) / colors.length : Number.POSITIVE_INFINITY; }
function colorDistance(left: RgbColor, right: RgbColor) { return Math.sqrt((left.r - right.r) ** 2 + (left.g - right.g) ** 2 + (left.b - right.b) ** 2); }
function luminance(color: RgbColor) { return color.r * .2126 + color.g * .7152 + color.b * .0722; }
function isBackground(color: RgbColor) { return color.a === 0 || (color.r > 242 && color.g > 242 && color.b > 242); }
function medianNumber(values: number[]) { if (!values.length) return 0; const sorted = [...values].sort((a, b) => a - b); return sorted[Math.floor(sorted.length / 2)]; }
function clamp(value: number) { return Math.max(0, Math.min(1, value)); }
