import { liveDispute, snapshots } from '@tcg-live/core/fixtures';
import { describe, expect, it } from 'vitest';
import { buildMatchGraph, STEP_SIZE } from './layout';
import type { FlowRect } from './types';
import { computeViewport, fitZoom, MAX_FIT_ZOOM, MIN_AUTO_ZOOM, PANE_PADDING } from './viewport';

function overlaps(a: FlowRect, b: FlowRect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

describe('match layout', () => {
  it('reads top to bottom: each step of the main path is below the one before', () => {
    const graph = buildMatchGraph(liveDispute, 'M2');
    const y = (id: string) => graph.nodes.find(node => node.id === id)!.position.y;
    const path = ['ready', 'running', 'proposal', 'confirm', 'final'].map(y);
    expect(path).toEqual([...path].sort((a, b) => a - b));
    expect(new Set(path).size).toBe(path.length);
  });

  it('no two steps overlap, and bounds cover them all', () => {
    const graph = buildMatchGraph(liveDispute, 'M2');
    const rects = graph.nodes.map(node => ({ ...node.position, ...STEP_SIZE }));
    rects.forEach((rect, index) => {
      for (const other of rects.slice(index + 1)) expect(overlaps(rect, other)).toBe(false);
      expect(rect.x + rect.width).toBeLessThanOrEqual(graph.bounds.x + graph.bounds.width);
      expect(rect.y + rect.height).toBeLessThanOrEqual(graph.bounds.y + graph.bounds.height);
    });
  });

  it('fits the default dock pane (466 px wide) at full size', () => {
    const graph = buildMatchGraph(liveDispute, 'M2');
    expect(computeViewport(graph, { width: 466, height: 700 }).zoom).toBeGreaterThanOrEqual(0.96);
  });

  it('focuses where play is happening, and nowhere once the match is final', () => {
    const graph = buildMatchGraph(liveDispute, 'M1');
    const running = graph.nodes.find(node => node.id === 'running')!.position;
    expect(graph.focus).toEqual({ x: running.x + STEP_SIZE.width / 2, y: running.y + STEP_SIZE.height / 2 });
    expect(buildMatchGraph(snapshots.final, 'M1').focus).toBeNull();
  });
});

describe('computeViewport', () => {
  const graph = { bounds: { x: 0, y: 0, width: 400, height: 200 }, focus: { x: 300, y: 150 } };

  it('fits and centres a graph that fits, never above the zoom cap', () => {
    const viewport = computeViewport(graph, { width: 1000, height: 600 });
    expect(viewport.zoom).toBe(MAX_FIT_ZOOM);
    const width = 1000 - PANE_PADDING.left - PANE_PADDING.right;
    expect(viewport.x).toBeCloseTo(PANE_PADDING.left + (width - 400 * MAX_FIT_ZOOM) / 2);
  });

  it('shows everything when that needs a zoom of at least MIN_AUTO_ZOOM', () => {
    const pane = { width: 380, height: 600 };
    const whole = fitZoom(graph.bounds, pane);
    expect(whole).toBeLessThan(1);
    expect(whole).toBeGreaterThanOrEqual(MIN_AUTO_ZOOM);
    const viewport = computeViewport(graph, pane);
    expect(viewport.zoom).toBeCloseTo(whole);
    expect(viewport.x).toBeCloseTo(PANE_PADDING.left);
  });

  it('below the floor it stays at the floor, keeps the full width and clips vertically around the action', () => {
    // Wide enough for the whole width at 0.9, far too short for the height.
    const pane = { width: 400 * 0.9 + 28, height: 200 };
    expect(fitZoom(graph.bounds, pane)).toBeLessThan(MIN_AUTO_ZOOM);
    const viewport = computeViewport(graph, pane);
    // No zooming up to fill the width: that would only clip more of the height.
    expect(viewport.zoom).toBe(MIN_AUTO_ZOOM);
    const width = pane.width - PANE_PADDING.left - PANE_PADDING.right;
    expect(viewport.x).toBeCloseTo(PANE_PADDING.left + (width - 400 * MIN_AUTO_ZOOM) / 2);
    const room = 200 - PANE_PADDING.top - PANE_PADDING.bottom;
    const centred = PANE_PADDING.top + room / 2 - 150 * MIN_AUTO_ZOOM;
    const lowest = PANE_PADDING.top + room - 200 * MIN_AUTO_ZOOM;
    expect(viewport.y).toBeCloseTo(Math.max(lowest, centred));
  });

  it('never goes below the floor: a very narrow pane pans horizontally too', () => {
    const pane = { width: 200, height: 200 };
    const viewport = computeViewport(graph, pane);
    expect(viewport.zoom).toBe(MIN_AUTO_ZOOM);
    // Never empty space before the first node.
    expect(viewport.x).toBeLessThanOrEqual(PANE_PADDING.left);
  });

  it('the Fit view button (floor 0) shows everything however small', () => {
    const pane = { width: 300, height: 600 };
    const viewport = computeViewport(graph, pane, 0);
    expect(viewport.zoom).toBeCloseTo(fitZoom(graph.bounds, pane));
    expect(viewport.zoom).toBeLessThan(1);
    expect(viewport.x).toBeCloseTo(PANE_PADDING.left);
  });
});
