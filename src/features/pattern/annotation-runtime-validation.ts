import type { GridCalibration, PatternMapV1, ProjectImageMetadata } from '@/types/pattern';

/** 标注前对真实项目的校准、图片与 PatternMap 进行严格一致性校验，不让不匹配数据被静默写入。 */
export function validateAnnotationRuntime(map: PatternMapV1, calibration: GridCalibration, image: ProjectImageMetadata): string | null {
  if (map.rows !== calibration.rows || map.columns !== calibration.columns) return `PatternMap ${map.rows}×${map.columns} 与校准 ${calibration.rows}×${calibration.columns} 不一致。`;
  if (map.cellPaletteSlots.length !== map.rows * map.columns) return `slots 长度 ${map.cellPaletteSlots.length} 不等于 ${map.rows * map.columns}。`;
  if (calibration.sourceImageWidth !== image.width || calibration.sourceImageHeight !== image.height) return `校准图片 ${calibration.sourceImageWidth}×${calibration.sourceImageHeight} 与当前图片 ${image.width}×${image.height} 不一致。`;
  if (map.palette.some((entry) => entry.paletteProfileId !== map.paletteProfileId)) return '色号条目与 PatternMap 的色卡档案不一致。';
  const availableSlots = new Set(map.palette.map((entry) => entry.slot));
  if (map.cellPaletteSlots.some((slot) => slot !== 0 && !availableSlots.has(slot))) return '格子中存在不属于当前色号列表的 slot。';
  return null;
}
