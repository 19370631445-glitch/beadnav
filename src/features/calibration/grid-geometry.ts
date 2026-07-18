import type { GridCalibration, GridPoint } from '@/types/pattern';

export interface Viewport { x: number; y: number; width: number; height: number; scale: number; offsetX: number; offsetY: number; }
export interface GridLine { start: GridPoint; end: GridPoint; major: boolean; }
export interface ContainLayout { viewportWidth:number; viewportHeight:number; scale:number; displayedImageWidth:number; displayedImageHeight:number; offsetX:number; offsetY:number; }
export function calculateContainLayout(viewportWidth:number,viewportHeight:number,sourceWidth:number,sourceHeight:number):ContainLayout { const scale=Math.min(viewportWidth/sourceWidth,viewportHeight/sourceHeight); const displayedImageWidth=sourceWidth*scale,displayedImageHeight=sourceHeight*scale; return {viewportWidth,viewportHeight,scale,displayedImageWidth,displayedImageHeight,offsetX:(viewportWidth-displayedImageWidth)/2,offsetY:(viewportHeight-displayedImageHeight)/2}; }
export function normalizedPointToScreenPoint(point:GridPoint,layout:ContainLayout,zoom=1,panX=0,panY=0):GridPoint{return{x:layout.offsetX+panX+point.x*layout.displayedImageWidth*zoom,y:layout.offsetY+panY+point.y*layout.displayedImageHeight*zoom};}
export const normalizedPointToImagePoint=(point:GridPoint,width:number,height:number):GridPoint=>({x:point.x*width,y:point.y*height});
export const imagePointToNormalizedPoint=(point:GridPoint,width:number,height:number):GridPoint=>({x:point.x/width,y:point.y/height});
export const imagePointToViewportPoint=(point:GridPoint,view:Viewport):GridPoint=>({x:view.x+view.offsetX+point.x*view.scale,y:view.y+view.offsetY+point.y*view.scale});
export const viewportPointToImagePoint=(point:GridPoint,view:Viewport):GridPoint=>({x:(point.x-view.x-view.offsetX)/view.scale,y:(point.y-view.y-view.offsetY)/view.scale});
export const clampPointToImageBounds=(point:GridPoint):GridPoint=>({x:Math.min(1,Math.max(0,point.x)),y:Math.min(1,Math.max(0,point.y))});
export function createDefaultCalibration(width:number,height:number,now=new Date().toISOString()):GridCalibration { const p=.03; return {version:1,sourceImageWidth:width,sourceImageHeight:height,topLeft:{x:p,y:p},topRight:{x:1-p,y:p},bottomRight:{x:1-p,y:1-p},bottomLeft:{x:p,y:1-p},rows:1,columns:1,createdAt:now,updatedAt:now}; }
const lerp=(a:GridPoint,b:GridPoint,t:number):GridPoint=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t});
export function generateGridLines(c:GridCalibration):GridLine[] { const lines:GridLine[]=[]; for(let i=0;i<=c.columns;i++){const t=i/c.columns;lines.push({start:lerp(c.topLeft,c.topRight,t),end:lerp(c.bottomLeft,c.bottomRight,t),major:i%5===0});} for(let i=0;i<=c.rows;i++){const t=i/c.rows;lines.push({start:lerp(c.topLeft,c.bottomLeft,t),end:lerp(c.topRight,c.bottomRight,t),major:i%5===0});} return lines; }
export const normalizeCornerOrder=(c:GridCalibration):GridCalibration=>c;
export function compareCalibrationChanges(a:GridCalibration|null,b:GridCalibration|null):boolean{return JSON.stringify(a)!==JSON.stringify(b);}
