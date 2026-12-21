// Pure camera maths for the Match view. Everything is shown while its text stays readable; in a pane too
// small for that, the zoom stops at a floor and the camera centres on where play is happening.
import type { FlowRect } from './types';

export interface PaneSize { width: number; height: number }
export interface Viewport { x: number; y: number; zoom: number }
export interface Padding { top: number; right: number; bottom: number; left: number }

/** Lowest automatic zoom: titles still render at about 10 px. Below it the canvas pans instead. */
export const MIN_AUTO_ZOOM = 0.8;
/** Never blow small graphs up beyond this. */
export const MAX_FIT_ZOOM = 1.15;
/** Screen pixels kept clear: a margin, plus the zoom controls and attribution along the bottom. */
export const PANE_PADDING: Padding = { top: 14, right: 14, bottom: 48, left: 14 };

function available(pane: PaneSize, padding: Padding): { width: number; height: number } {
  return {
    width: Math.max(1, pane.width - padding.left - padding.right),
    height: Math.max(1, pane.height - padding.top - padding.bottom)
  };
}

/** The zoom at which all of `bounds` fits the pane inside `padding`, capped at `MAX_FIT_ZOOM`. */
export function fitZoom(bounds: FlowRect, pane: PaneSize, padding: Padding = PANE_PADDING): number {
  if (bounds.width <= 0 || bounds.height <= 0) return 1;
  const room = available(pane, padding);
  return Math.min(MAX_FIT_ZOOM, room.width / bounds.width, room.height / bounds.height);
}

function axisOffset(start: number, size: number, focus: number, zoom: number, padStart: number, room: number): number {
  const scaled = size * zoom;
  if (scaled <= room + 0.5) return padStart + (room - scaled) / 2 - start * zoom;
  // Too big: centre the focus, but never leave empty space before the first or after the last node.
  const centred = padStart + room / 2 - focus * zoom;
  const lowest = padStart + room - (start + size) * zoom;
  const highest = padStart - start * zoom;
  return Math.min(highest, Math.max(lowest, centred));
}

/**
 * Camera for a graph. If everything fits at `minZoom` or more, everything is shown. Otherwise the zoom
 * is `minZoom` and the camera centres the focus, clamped so no space is wasted before the first or
 * after the last node. Pass `minZoom` 0 to show everything however small (the Fit view button).
 */
export function computeViewport(graph: { bounds: FlowRect; focus: { x: number; y: number } | null }, pane: PaneSize,
  minZoom: number = MIN_AUTO_ZOOM, padding: Padding = PANE_PADDING): Viewport {
  const { bounds } = graph;
  const whole = fitZoom(bounds, pane, padding);
  const zoom = Math.max(minZoom, whole);
  const focus = graph.focus ?? { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  const room = available(pane, padding);
  return {
    x: axisOffset(bounds.x, bounds.width, focus.x, zoom, padding.left, room.width),
    y: axisOffset(bounds.y, bounds.height, focus.y, zoom, padding.top, room.height),
    zoom
  };
}
