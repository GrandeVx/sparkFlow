import { flowSchema, type Flow } from '@spark-flow/core';

type Viewport = Flow['viewport'];
const viewportSchema = flowSchema.shape.viewport;
const keyOf = (flowId: string) => `spark-flow:viewport:${flowId}`;

// Where the user last left the view of flow `flowId` in this browser; else `stored`, the one the flow file has. The
// view is not saved to the server: moving it would rewrite the whole flow.
export function viewportOf(flowId: string, stored: Viewport): Viewport {
  try {
    const kept = viewportSchema.safeParse(JSON.parse(localStorage.getItem(keyOf(flowId)) ?? 'null'));
    return kept.success ? kept.data : stored;
  } catch {
    return stored;
  }
}

export function keepViewport(flowId: string, viewport: Viewport): void {
  try {
    localStorage.setItem(keyOf(flowId), JSON.stringify({ x: viewport.x, y: viewport.y, zoom: viewport.zoom }));
  } catch (error) {
    // Storage full or blocked: the view just opens where the flow file says next time.
    console.warn('[viewport] keeping the view failed:', error);
  }
}
