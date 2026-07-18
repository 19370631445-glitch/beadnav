import type { RgbColor } from '@/types/pattern';

export interface LabColor { l: number; a: number; b: number; }

/** RGB 仅是图例/像素的测量值；转换为 Lab 后才参与感知距离计算。 */
export function rgbToLab(color: RgbColor): LabColor {
  const linear = [color.r, color.g, color.b].map((value) => {
    const channel = value / 255;
    return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
  });
  const x = (linear[0] * .4124 + linear[1] * .3576 + linear[2] * .1805) / .95047;
  const y = linear[0] * .2126 + linear[1] * .7152 + linear[2] * .0722;
  const z = (linear[0] * .0193 + linear[1] * .1192 + linear[2] * .9505) / 1.08883;
  const f = (value: number) => value > .008856 ? Math.cbrt(value) : 7.787 * value + 16 / 116;
  return { l: 116 * f(y) - 16, a: 500 * (f(x) - f(y)), b: 200 * (f(y) - f(z)) };
}

/** CIE76 ΔE：阈值可由用户在预览阶段调节，绝不把最接近值直接当作确定色号。 */
export function deltaE(left: LabColor, right: LabColor): number { return Math.hypot(left.l - right.l, left.a - right.a, left.b - right.b); }

export function medianRgb(colors: RgbColor[]): RgbColor | null {
  const valid = colors.filter((color) => Number.isFinite(color.r) && Number.isFinite(color.g) && Number.isFinite(color.b) && (color.a ?? 255) >= 16);
  if (!valid.length) return null;
  const median = (values: number[]) => { const ordered = [...values].sort((a, b) => a - b); return ordered[Math.floor(ordered.length / 2)]; };
  return { r: median(valid.map((color) => color.r)), g: median(valid.map((color) => color.g)), b: median(valid.map((color) => color.b)), a: 255 };
}

/** 去除每通道首尾 15% 极值，尽量忽略图例文字、网格线与 JPEG 噪声。 */
export function trimmedMeanRgb(colors: RgbColor[]): RgbColor | null {
  const valid = colors.filter((color) => (color.a ?? 255) >= 16);
  if (!valid.length) return null;
  const mean = (values: number[]) => { const ordered = [...values].sort((a, b) => a - b); const trim = Math.floor(ordered.length * .15); const kept = ordered.slice(trim, Math.max(trim + 1, ordered.length - trim)); return Math.round(kept.reduce((sum, value) => sum + value, 0) / kept.length); };
  return { r: mean(valid.map((color) => color.r)), g: mean(valid.map((color) => color.g)), b: mean(valid.map((color) => color.b)), a: 255 };
}
