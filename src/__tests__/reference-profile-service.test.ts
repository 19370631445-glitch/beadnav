import { addPaletteEntry, createEmptyPatternMap, updatePaletteEntry } from '@/features/pattern/pattern-map-service';
import { addReferenceSample, createReferenceProfile } from '@/features/extraction/extraction-draft-service';
import { filterUsableReferenceProfile, imageFingerprint, rawReferenceProfileSummary, summarizeReferenceProfile } from '@/features/extraction/reference-profile-service';
import { applyLegendReferences, createLegendDraft, paletteUpdatedAt, updateLegendMapping } from '@/features/extraction/legend-draft-service';
import { referenceColorForSlot } from '@/features/extraction/extraction-engine';
import type { PatternProject } from '@/types/pattern';

const now = '2026-07-20T00:00:00.000Z';
const project = { id: 'project-1', image: { storageKey: 'image-a', fileSize: 12, width: 100, height: 200, importedAt: now } } as unknown as PatternProject;
function fixtureMap() {
  let map = createEmptyPatternMap('project-1', 2, 2, now, now);
  map = addPaletteEntry(map, { code: 'H18', displayColor: '#FFFFFF', expectedCount: null, note: null }, now);
  map = addPaletteEntry(map, { code: 'H22', displayColor: '#FFFFFF', expectedCount: null, note: null }, now);
  return map;
}

describe('图例参考色与自动提取衔接', () => {
  it('legend-auto 样本按稳定 slot 被自动提取页读取，不会被当成 manual-only 忽略', () => {
    const map = fixtureMap();
    const profile = addReferenceSample(createReferenceProfile('project-1', map.paletteProfileId, now), 1, { r: 220, g: 220, b: 220 }, now, 'legend-auto', { sourceImageFingerprint: imageFingerprint(project) ?? undefined, sourceSwatchId: 'swatch-h18' });
    const summary = summarizeReferenceProfile(map.palette, profile, imageFingerprint(project));
    expect(summary[0]).toMatchObject({ slot: 1, legendAuto: 1, manual: 0, usable: 1, state: 'legend-auto' });
    expect(filterUsableReferenceProfile(profile, imageFingerprint(project)).samplesByPaletteSlot['1']).toHaveLength(1);
  });

  it('没有样本的色号会明确标为 missing，但不会让已有样本的色号无法参与扫描', () => {
    const map = fixtureMap();
    const profile = addReferenceSample(createReferenceProfile('project-1', map.paletteProfileId, now), 1, { r: 12, g: 23, b: 34 }, now, 'legend-auto', { sourceImageFingerprint: imageFingerprint(project) ?? undefined });
    const summary = summarizeReferenceProfile(map.palette, profile, imageFingerprint(project));
    expect(summary.find((item) => item.slot === 1)?.usable).toBe(1);
    expect(summary.find((item) => item.slot === 2)?.state).toBe('missing');
  });

  it('修改 code 不会丢失已按 slot 绑定的图例样本', () => {
    let map = fixtureMap();
    const profile = addReferenceSample(createReferenceProfile('project-1', map.paletteProfileId, now), 1, { r: 1, g: 2, b: 3 }, now, 'legend-auto', { sourceImageFingerprint: imageFingerprint(project) ?? undefined });
    map = updatePaletteEntry(map, 1, { code: 'H18-NEW' }, '2026-07-20T00:00:01.000Z');
    const summary = summarizeReferenceProfile(map.palette, profile, imageFingerprint(project));
    expect(summary[0]).toMatchObject({ code: 'H18-NEW', slot: 1, legendAuto: 1, usable: 1 });
  });

  it('原图变化后旧图例样本会显示 invalid 并被扫描 profile 排除', () => {
    const map = fixtureMap();
    const profile = addReferenceSample(createReferenceProfile('project-1', map.paletteProfileId, now), 1, { r: 1, g: 2, b: 3 }, now, 'legend-auto', { sourceImageFingerprint: 'old-image' });
    const summary = summarizeReferenceProfile(map.palette, profile, imageFingerprint(project));
    expect(summary[0]).toMatchObject({ state: 'invalid', invalid: 1, usable: 0 });
    expect(filterUsableReferenceProfile(profile, imageFingerprint(project)).samplesByPaletteSlot['1']).toEqual([]);
  });

  it('人工与图例样本可以同时保留，且删除色号只作为审查状态显示', () => {
    const map = fixtureMap();
    let profile = addReferenceSample(createReferenceProfile('project-1', map.paletteProfileId, now), 1, { r: 1, g: 2, b: 3 }, now, 'legend-auto', { sourceImageFingerprint: imageFingerprint(project) ?? undefined });
    profile = addReferenceSample(profile, 1, { r: 4, g: 5, b: 6 }, now, 'manual');
    profile = addReferenceSample(profile, 99, { r: 7, g: 8, b: 9 }, now, 'legend-auto');
    const summary = summarizeReferenceProfile(map.palette, profile, imageFingerprint(project));
    expect(summary.find((item) => item.slot === 1)?.state).toBe('mixed');
    expect(summary.find((item) => item.slot === 99)?.state).toBe('deleted');
  });

  it('OCR 确认 H18 后写入 legend-auto，重新读取 profile 仍会通过指纹校验并参与扫描', () => {
    const map = fixtureMap();
    const fingerprint = imageFingerprint(project)!;
    const draft = createLegendDraft('project-1', fingerprint, paletteUpdatedAt(map.palette), { x: .1, y: .1, width: .3, height: .2 }, [{ id: 'swatch-h18', bounds: { x: .2, y: .2, width: .1, height: .1 }, center: { x: .25, y: .25 }, medianColor: { r: 220, g: 220, b: 220 }, pixelVariance: 1, area: 100, detectionConfidence: 1 }], []);
    const confirmed = updateLegendMapping(draft, 'swatch-h18', { paletteSlot: 1, confirmedPaletteSlot: 1, confirmedCode: 'H18', state: 'confirmed' }, now);
    const written = applyLegendReferences(null, 'project-1', map.paletteProfileId, confirmed, { 'swatch-h18': { r: 220, g: 220, b: 220 } }, now);
    const reloaded = JSON.parse(JSON.stringify(written));
    const usable = filterUsableReferenceProfile(reloaded, imageFingerprint(project));
    expect(usable.samplesByPaletteSlot['1']).toHaveLength(1);
    expect(usable.samplesByPaletteSlot['1'][0]).toMatchObject({ paletteSlot: 1, source: 'legend-auto', sourceImageFingerprint: fingerprint, sourceSwatchId: 'swatch-h18' });
    expect(referenceColorForSlot(usable, 1)).toEqual({ r: 220, g: 220, b: 220, a: 255 });
    expect(summarizeReferenceProfile(map.palette, reloaded, imageFingerprint(project))[0].samples[0]).toMatchObject({ valid: true, source: 'legend-auto' });
    expect(rawReferenceProfileSummary(reloaded).samplesByPaletteSlot).toEqual({ '1': { count: 1, sources: ['legend-auto'] } });
  });
});
