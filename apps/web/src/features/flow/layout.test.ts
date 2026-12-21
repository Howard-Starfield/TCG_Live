import type { EventSnapshotDto, MatchDto } from '@tcg-live/core';
import { checkin, final, liveDispute, liveInterrupted, signupOpen, snapshots, FIXTURE_NOW_MS } from '@tcg-live/core/fixtures';
import { describe, expect, it } from 'vitest';
import { describeStep } from './labels';
import { buildMatchGraph, reconcileGraph, resolveMatchId, STEP_SIZE } from './layout';
import type { FlowEdgeState, FlowGraph, FlowNodeState, StepNodeData } from './types';

function nodeStates(graph: FlowGraph): Record<string, FlowNodeState> {
  return Object.fromEntries(graph.nodes.map(node => [node.id, node.data.state]));
}

function edgeStates(graph: FlowGraph): Record<string, FlowEdgeState> {
  return Object.fromEntries(graph.edges.map(edge => [edge.id, edge.data!.state]));
}

function edgeLabel(graph: FlowGraph, id: string): string | null {
  return graph.edges.find(edge => edge.id === id)?.data?.label ?? null;
}

function nodeData<T>(graph: FlowGraph, id: string): T {
  const node = graph.nodes.find(item => item.id === id);
  if (!node) throw new Error(`no node ${id}`);
  return node.data as T;
}

/** liveDispute with M1 replaced. */
function withM1(patch: Partial<MatchDto>): EventSnapshotDto {
  return { ...liveDispute, matches: [{ ...liveDispute.matches[0]!, ...patch }, liveDispute.matches[1]!] };
}

describe('Match view mapping', () => {
  const STEPS = ['ready', 'running', 'paused', 'proposal', 'confirm', 'dispute', 'judge', 'final'];

  it('has the full lifecycle, with Running ⇄ Paused drawn both ways', () => {
    const graph = buildMatchGraph(liveDispute, 'M1');
    expect(graph.nodes.map(node => node.id)).toEqual(STEPS);
    expect(graph.layoutKey).toBe('match:M1');
    expect(graph.edges.find(edge => edge.id === 'running->paused')!.data!.bidirectional).toBe(true);
    expect(buildMatchGraph(liveDispute, 'M1')).toEqual(graph);
  });

  it('before publication every step is pending', () => {
    for (const snapshot of [signupOpen, checkin]) {
      const graph = buildMatchGraph(snapshot, 'M1');
      expect(new Set(Object.values(nodeStates(graph)))).toEqual(new Set(['pending']));
      expect(new Set(Object.values(edgeStates(graph)))).toEqual(new Set(['pending']));
      expect(nodeData<StepNodeData>(graph, 'ready').subtitle).toBe('unpublished');
      expect(nodeData<StepNodeData>(graph, 'running')).toMatchObject({ clock: null, subtitle: '50:00 clock' });
    }
  });

  it('running: Ready done, the edge flows into the live Running step carrying the clock', () => {
    const graph = buildMatchGraph(liveDispute, 'M1');
    expect(nodeStates(graph)).toMatchObject({ ready: 'done', running: 'live', paused: 'pending', judge: 'pending', final: 'pending' });
    expect(edgeStates(graph)).toMatchObject({ 'ready->running': 'active', 'running->proposal': 'pending', 'judge->final': 'pending' });
    expect(nodeData<StepNodeData>(graph, 'running').clock).toBe(liveDispute.matches[0]!.clock);
  });

  it('paused with a dispute: Paused current, Dispute alert, Judge waiting with a slow red edge', () => {
    const graph = buildMatchGraph(liveDispute, 'M2');
    expect(nodeStates(graph)).toEqual({
      ready: 'done', running: 'done', paused: 'current', proposal: 'done', confirm: 'pending',
      dispute: 'alert', judge: 'waiting', final: 'pending'
    });
    expect(edgeStates(graph)).toEqual({
      'ready->running': 'done', 'running->paused': 'current', 'running->proposal': 'done',
      'proposal->confirm': 'pending', 'confirm->final': 'pending', 'proposal->dispute': 'done',
      'dispute->judge': 'waiting', 'running->judge': 'pending', 'judge->final': 'pending'
    });
    expect(nodeData<StepNodeData>(graph, 'judge').subtitle).toBe('dispute');
    expect(nodeData<StepNodeData>(graph, 'dispute').subtitle).toBe('by D');
    expect(nodeData<StepNodeData>(graph, 'proposal').subtitle).toBe('C won? · r1');
    expect(nodeData<StepNodeData>(graph, 'paused').subtitle).toBe('0 / 2 to resume');
  });

  it('interrupted running clock: Running is interrupted (no ring) and its edge is blocked', () => {
    const graph = buildMatchGraph(liveInterrupted, 'M1');
    expect(nodeStates(graph).running).toBe('interrupted');
    expect(edgeStates(graph)['ready->running']).toBe('blocked');
    expect(Object.values(nodeStates(graph))).not.toContain('live');
  });

  it('final by agreement: the confirm path is done and the judge branch muted', () => {
    const graph = buildMatchGraph(final, 'M1');
    expect(nodeStates(graph)).toEqual({
      ready: 'done', running: 'done', paused: 'muted', proposal: 'done', confirm: 'done',
      dispute: 'muted', judge: 'muted', final: 'done'
    });
    expect(edgeStates(graph)).toMatchObject({
      'proposal->confirm': 'done', 'confirm->final': 'done', 'judge->final': 'muted', 'dispute->judge': 'muted'
    });
    expect(nodeData<StepNodeData>(graph, 'confirm').subtitle).toBe('by B');
  });

  it('final by the judge after a dispute: the dispute and judge path is done, confirm muted', () => {
    const graph = buildMatchGraph(final, 'M2');
    expect(nodeStates(graph)).toEqual({
      ready: 'done', running: 'done', paused: 'done', proposal: 'done', confirm: 'muted',
      dispute: 'done', judge: 'done', final: 'done'
    });
    expect(edgeStates(graph)).toMatchObject({
      'proposal->dispute': 'done', 'dispute->judge': 'done', 'judge->final': 'done',
      'running->judge': 'muted', 'proposal->confirm': 'muted', 'running->paused': 'done'
    });
    expect(nodeData<StepNodeData>(graph, 'final').subtitle).toBe('D won · judge');
  });

  it('setup: Ready is live with the ready count', () => {
    const setup = withM1({ phase: 'setup', ready: ['A'], clock: { durationMs: 3_000_000, remainingMs: 3_000_000, runningSinceMs: null, state: 'frozen' } });
    const graph = buildMatchGraph(setup, 'M1');
    expect(nodeStates(graph)).toMatchObject({ ready: 'live', running: 'pending' });
    expect(nodeData<StepNodeData>(graph, 'ready').subtitle).toBe('1 / 2 ready');
    expect(edgeLabel(graph, 'ready->running')).toBe('1 / 2');
  });

  it('a called judge waits on the call · expiry branch', () => {
    const called = withM1({ judge: { reasons: ['called'], sinceMs: FIXTURE_NOW_MS, raisedBy: ['B'] } });
    const graph = buildMatchGraph(called, 'M1');
    expect(nodeStates(graph)).toMatchObject({ running: 'live', judge: 'waiting' });
    expect(edgeStates(graph)).toMatchObject({ 'running->judge': 'waiting', 'dispute->judge': 'pending' });
    expect(edgeLabel(graph, 'running->judge')).toBe('called');
  });

  it('an expired clock: Running alert, judge waiting on expiry', () => {
    const expired = withM1({
      phase: 'expired', clock: { durationMs: 3_000_000, remainingMs: 0, runningSinceMs: null, state: 'frozen' },
      judge: { reasons: ['expired'], sinceMs: FIXTURE_NOW_MS, raisedBy: [] }
    });
    const graph = buildMatchGraph(expired, 'M1');
    expect(nodeStates(graph)).toMatchObject({ running: 'alert', judge: 'waiting' });
    expect(edgeStates(graph)['running->judge']).toBe('waiting');
  });

  it('an open proposal while running: a static current edge into Proposal, Confirm awaits the opponent', () => {
    const proposing = withM1({ proposal: { revision: 1, winner: 'A', reporter: 'A', decision: 'open' } });
    const graph = buildMatchGraph(proposing, 'M1');
    expect(nodeStates(graph)).toMatchObject({ running: 'live', proposal: 'current', confirm: 'pending' });
    expect(edgeStates(graph)['running->proposal']).toBe('current');
    expect(edgeStates(graph)['ready->running']).toBe('active');
    expect(nodeData<StepNodeData>(graph, 'confirm').subtitle).toBe('awaiting B');
  });
});

describe('React Flow stability', () => {
  const allGraphs = (): FlowGraph[] => Object.values(snapshots).flatMap(snapshot =>
    snapshot.matches.map(match => buildMatchGraph(snapshot, match.id)));

  it('every node carries its measured size and explicit anchors, so updates never drop handle bounds', () => {
    for (const graph of allGraphs()) {
      for (const node of graph.nodes) {
        const size = STEP_SIZE;
        expect(node.measured).toEqual(size);
        expect(node).toMatchObject(size);
        const ids = node.handles!.map(handle => `${handle.type}:${handle.id}`).sort();
        expect(ids).toEqual(['source:s-bottom', 'source:s-left', 'source:s-right', 'source:s-top',
          'target:t-bottom', 'target:t-left', 'target:t-right', 'target:t-top']);
        for (const handle of node.handles!) {
          expect(handle.x).toBeGreaterThanOrEqual(0);
          expect(handle.x + (handle.width ?? 1)).toBeLessThanOrEqual(size.width);
          expect(handle.y + (handle.height ?? 1)).toBeLessThanOrEqual(size.height);
        }
      }
      // Every edge refers to anchors that exist on its nodes.
      for (const edge of graph.edges) {
        const source = graph.nodes.find(node => node.id === edge.source)!;
        const target = graph.nodes.find(node => node.id === edge.target)!;
        expect(source.handles!.some(handle => handle.id === edge.sourceHandle && handle.type === 'source')).toBe(true);
        expect(target.handles!.some(handle => handle.id === edge.targetHandle && handle.type === 'target')).toBe(true);
      }
    }
  });

  it('anchors sit on the midpoint of each side', () => {
    const anchors = buildMatchGraph(liveDispute, 'M1').nodes[0]!.handles!;
    const at = (id: string) => anchors.find(handle => handle.id === id && handle.type === 'source')!;
    expect(at('s-top')).toMatchObject({ x: 58.5, y: 0 });
    expect(at('s-right')).toMatchObject({ x: 117, y: 25.5 });
    expect(at('s-bottom')).toMatchObject({ x: 58.5, y: 51 });
    expect(at('s-left')).toMatchObject({ x: 0, y: 25.5 });
  });

  it('reconcileGraph keeps unchanged nodes and edges, and the whole graph when nothing changed', () => {
    const first = buildMatchGraph(liveDispute, 'M1');
    expect(reconcileGraph(first, buildMatchGraph({ ...liveDispute, version: 99 }, 'M1'))).toBe(first);

    const later = buildMatchGraph(liveInterrupted, 'M1');
    const merged = reconcileGraph(first, later);
    expect(merged).not.toBe(first);
    const same = (id: string) => merged.nodes.find(node => node.id === id) === first.nodes.find(node => node.id === id);
    expect(same('ready')).toBe(true);
    expect(same('running')).toBe(false);
    const sameEdge = (id: string) => merged.edges.find(edge => edge.id === id) === first.edges.find(edge => edge.id === id);
    expect(sameEdge('proposal->confirm')).toBe(true);
    expect(sameEdge('ready->running')).toBe(false);
    expect(merged).toEqual(later);
  });

  it('reconcileGraph never mixes matches', () => {
    const m1 = buildMatchGraph(liveDispute, 'M1');
    const m2 = buildMatchGraph(liveDispute, 'M2');
    expect(reconcileGraph(m1, m2)).toBe(m2);
    expect(reconcileGraph(null, m1)).toBe(m1);
  });
});

describe('view resolution', () => {
  it('picks the requested match, else the first needing a judge, else the first', () => {
    expect(resolveMatchId(liveDispute, 'M1')).toBe('M1');
    expect(resolveMatchId(liveDispute, null)).toBe('M2');
    expect(resolveMatchId(final, null)).toBe('M1');
  });

  it('maps every fixture without throwing, and an event with no matches to an empty graph', () => {
    for (const snapshot of Object.values(snapshots)) {
      for (const match of snapshot.matches) expect(buildMatchGraph(snapshot, match.id).nodes).toHaveLength(8);
    }
    expect(buildMatchGraph({ ...liveDispute, matches: [] }, 'M1')).toMatchObject({ layoutKey: 'match:M1', nodes: [], edges: [] });
  });
});

describe('labels', () => {
  it('describes steps', () => {
    const judge = nodeData<StepNodeData>(buildMatchGraph(liveDispute, 'M2'), 'judge');
    expect(describeStep(judge, 0)).toBe('M2 Judge, waiting on a judge, dispute');
    const running = nodeData<StepNodeData>(buildMatchGraph(liveInterrupted, 'M1'), 'running');
    expect(describeStep(running, 840_000)).toBe('M1 Running, clock interrupted, 14:00 left, frozen');
    const ticking = nodeData<StepNodeData>(buildMatchGraph(liveDispute, 'M1'), 'running');
    expect(describeStep(ticking, 839_000)).toBe('M1 Running, in progress, about 14 minutes left');
  });
});
