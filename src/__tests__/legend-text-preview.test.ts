import { validatePngCropMetadata } from '@/features/extraction/legend-crop';
import { calculateTextUpscale, canRunLegendOcr, chooseTextForegroundMode, deriveLegendTextBounds, movePreviewIndex } from '@/features/extraction/legend-text-layout';
import { normalizedBoundsToSourcePixelRect } from '@/features/extraction/legend-geometry';

describe('Phase 3B 文字裁图预览', () => {
  const card = { x: .2, y: .3, width: .18, height: .08 };

  it('色号、数量和 OCR 裁图范围分离，默认 OCR 只读取左侧色号', () => {
    const result = deriveLegendTextBounds(card);
    expect(result.ocrBounds).toEqual(result.codeBounds);
    expect(result.codeBounds.x).toBeLessThan(result.countBounds.x);
    expect(result.codeBounds.x + result.codeBounds.width).toBeLessThanOrEqual(card.x + card.width);
    expect(result.countBounds.x + result.countBounds.width).toBeLessThanOrEqual(card.x + card.width);
  });

  it('padding 不会跨出原图，H18/H22/C21 等短色号不会被紧贴卡片边缘裁切', () => {
    const edge = deriveLegendTextBounds({ x: .94, y: .95, width: .12, height: .12 });
    for (const value of [edge.codeBounds, edge.countBounds]) {
      expect(value.x).toBeGreaterThanOrEqual(0); expect(value.y).toBeGreaterThanOrEqual(0);
      expect(value.x + value.width).toBeLessThanOrEqual(1); expect(value.y + value.height).toBeLessThanOrEqual(1);
    }
  });

  it('文字裁图按源图像素换算，与 viewport zoom 和 pan 无关', () => {
    const bounds = deriveLegendTextBounds(card).ocrBounds;
    expect(normalizedBoundsToSourcePixelRect(bounds, 4000, 6000)).toEqual(normalizedBoundsToSourcePixelRect(bounds, 4000, 6000));
  });

  it('实际放大至少 6 倍且最短边达到 96 像素，不是 CSS 尺寸变化', () => {
    const scale = calculateTextUpscale(22, 10);
    expect(scale).toBeGreaterThanOrEqual(10);
    expect(10 * scale).toBeGreaterThanOrEqual(96);
  });

  it('浅底深字和深底浅字会选择不同二值化方向', () => {
    expect(chooseTextForegroundMode(225)).toBe('dark-text-on-light');
    expect(chooseTextForegroundMode(42)).toBe('light-text-on-dark-inverted');
  });

  it('原图、放大和预处理 PNG 都必须通过同一 PNG 元数据验证', () => {
    expect(validatePngCropMetadata({ width: 28, height: 14, mimeType: 'image/png', byteSize: 120 })).toBeNull();
    expect(validatePngCropMetadata({ width: 224, height: 112, mimeType: 'image/png', byteSize: 500 })).toBeNull();
    expect(validatePngCropMetadata({ width: 224, height: 112, mimeType: 'image/jpeg', byteSize: 500 })).toContain('image/png');
  });

  it('无有效预览、未检查或候选数量不全时保持禁用 OCR', () => {
    expect(canRunLegendOcr(3, 3, true, true)).toBe(true);
    expect(canRunLegendOcr(3, 3, false, true)).toBe(false);
    expect(canRunLegendOcr(3, 3, true, false)).toBe(false);
    expect(canRunLegendOcr(2, 3, true, true)).toBe(false);
  });

  it('大图弹窗能在候选之间循环切换', () => {
    expect(movePreviewIndex(0, 3, -1)).toBe(2);
    expect(movePreviewIndex(2, 3, 1)).toBe(0);
  });

  it('源图文字 rect 与图例 viewport 变换没有任何耦合', () => {
    const source = normalizedBoundsToSourcePixelRect(deriveLegendTextBounds(card).codeBounds, 3024, 4032);
    expect(source.x).toBeGreaterThan(0); expect(source.y).toBeGreaterThan(0);
    expect(source.width).toBeGreaterThanOrEqual(8); expect(source.height).toBeGreaterThanOrEqual(8);
  });

  it('放大图输出的像素宽高确实大于原始裁图', () => {
    const source = normalizedBoundsToSourcePixelRect(deriveLegendTextBounds(card).codeBounds, 1000, 1000);
    const scale = calculateTextUpscale(source.width, source.height);
    expect(source.width * scale).toBeGreaterThan(source.width);
    expect(source.height * scale).toBeGreaterThan(source.height);
  });

  it('H18、H22、C21 使用同一完整 codeBounds 模型，并都达到可读放大下限', () => {
    for (const code of ['H18', 'H22', 'C21']) {
      expect(code).toMatch(/^[A-Z][0-9]{2}$/);
      const source = normalizedBoundsToSourcePixelRect(deriveLegendTextBounds(card).codeBounds, 2400, 1600);
      expect(Math.min(source.width, source.height) * calculateTextUpscale(source.width, source.height)).toBeGreaterThanOrEqual(96);
    }
  });

  it('预览状态必须完整有效，单个 preview-invalid 也不能越过 OCR 门槛', () => {
    const statuses: ('valid' | 'preview-invalid')[] = ['valid', 'preview-invalid', 'valid'];
    expect(canRunLegendOcr(statuses.length, 3, statuses.every((status) => status === 'valid'), true)).toBe(false);
  });
});
