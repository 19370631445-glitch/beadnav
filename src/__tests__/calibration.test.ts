import { calculateContainLayout, createDefaultCalibration, generateGridLines, imagePointToNormalizedPoint, normalizedPointToImagePoint, normalizedPointToScreenPoint } from '@/features/calibration/grid-geometry';
import { calculateQuadrilateralArea, validateCalibration, validateGridCount } from '@/features/calibration/calibration-validation';

describe('手动网格校准几何', () => {
  it('创建位于图片内侧的默认四角', () => { const c=createDefaultCalibration(100,200,'now'); expect(c.topLeft).toEqual({x:.03,y:.03}); expect(c.bottomRight).toEqual({x:.97,y:.97}); });
  it('归一化坐标与图片坐标可互转',()=>{expect(imagePointToNormalizedPoint(normalizedPointToImagePoint({x:.2,y:.75},100,200),100,200)).toEqual({x:.2,y:.75});});
  it('正确计算四边形面积',()=>expect(calculateQuadrilateralArea([{x:0,y:0},{x:1,y:0},{x:1,y:1},{x:0,y:1}])).toBe(1));
  it('拒绝自相交四边形',()=>{const c=createDefaultCalibration(100,100);c.topRight={x:.97,y:.97};c.bottomRight={x:.97,y:.03};expect(validateCalibration(c)).toContain('相交');});
  it('验证行列最小、最大和小数',()=>{expect(validateGridCount(1,'行数')).toBeNull();expect(validateGridCount(300,'行数')).toBeNull();expect(validateGridCount(0,'行数')).not.toBeNull();expect(validateGridCount(301,'行数')).not.toBeNull();expect(validateGridCount(1.2,'行数')).not.toBeNull();});
  it('网格只生成行列线，不生成单元格组件',()=>{const c=createDefaultCalibration(100,100);c.rows=2;c.columns=3;const lines=generateGridLines(c);expect(lines).toHaveLength(7);expect(lines[0].start).toEqual(c.topLeft);expect(lines[3].end).toEqual(c.bottomRight);});
  it('竖向图片放进横向 viewport 时计算 contain 偏移',()=>{const layout=calculateContainLayout(400,300,100,400);expect(layout.displayedImageWidth).toBe(75);expect(layout.offsetX).toBe(162.5);expect(layout.offsetY).toBe(0);});
  it('横向图片放进竖向 viewport 时计算 contain 偏移',()=>{const layout=calculateContainLayout(300,500,600,200);expect(layout.displayedImageHeight).toBe(100);expect(layout.offsetY).toBe(200);});
  it('screen 坐标同时应用 contain offset、zoom 和 pan',()=>{const layout=calculateContainLayout(400,300,100,400);expect(normalizedPointToScreenPoint({x:.03,y:.03},layout,2,10,20)).toEqual({x:177, y:38});});
});
