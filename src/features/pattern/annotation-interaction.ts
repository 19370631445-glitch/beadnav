/** 标注页与 Web Pointer Events 共用的纯交互规则。 */
export type AnnotationInteractionMode = 'select' | 'brush' | 'erase' | 'pan';

export interface WebPointerSession {
  activePointerId: number | null;
  isPointerDown: boolean;
  visitedIndices: ReadonlySet<number>;
}

export const createIdlePointerSession = (): WebPointerSession => ({
  activePointerId: null,
  isPointerDown: false,
  visitedIndices: new Set<number>(),
});

export function beginPointerSession(pointerId: number): WebPointerSession {
  return { activePointerId: pointerId, isPointerDown: true, visitedIndices: new Set<number>() };
}

export function canHandlePointer(session: WebPointerSession, pointerId: number): boolean {
  return session.isPointerDown && session.activePointerId === pointerId;
}

/** 返回新的 session，避免拖动去重状态被原地修改后难以调试。 */
export function rememberPointerIndex(session: WebPointerSession, index: number): { session: WebPointerSession; isNew: boolean } {
  if (session.visitedIndices.has(index)) return { session, isNew: false };
  const visitedIndices = new Set(session.visitedIndices);
  visitedIndices.add(index);
  return { session: { ...session, visitedIndices }, isNew: true };
}

export function finishPointerSession(): WebPointerSession {
  return createIdlePointerSession();
}

/** 选择与平移绝不写入格子；擦除固定写入 0。 */
export function slotForAnnotationMode(mode: AnnotationInteractionMode, brushSlot: number | null): number | null {
  if (mode === 'erase') return 0;
  if (mode === 'brush' && Number.isInteger(brushSlot) && (brushSlot ?? 0) > 0) return brushSlot;
  return null;
}

export interface RectBounds { left: number; top: number; width: number; height: number; }
export interface ClientPoint { x: number; y: number; }
export interface ClientToViewportResult { point: ClientPoint | null; reason: 'ok' | 'invalid_interaction_bounds' | 'outside_interaction_bounds'; }

/** Web 统一从 client 坐标反算到视口局部坐标；不使用 pageX、scrollY 或 RN Web 的 offsetX。 */
export function clientPointToViewportPoint(client: ClientPoint, bounds: RectBounds): ClientToViewportResult {
  if (bounds.width <= 0 || bounds.height <= 0) return { point: null, reason: 'invalid_interaction_bounds' };
  if (client.x < bounds.left || client.x > bounds.left + bounds.width || client.y < bounds.top || client.y > bounds.top + bounds.height) return { point: null, reason: 'outside_interaction_bounds' };
  return { point: { x: client.x - bounds.left, y: client.y - bounds.top }, reason: 'ok' };
}

/** 交互层只应与其局部 viewport 完全重合，不能延伸到下方工具栏。 */
export function interactionBoundsForViewport(viewport: RectBounds): RectBounds {
  return { ...viewport };
}

export function rectanglesOverlap(first: RectBounds, second: RectBounds): boolean {
  return first.left < second.left + second.width && first.left + first.width > second.left && first.top < second.top + second.height && first.top + first.height > second.top;
}
