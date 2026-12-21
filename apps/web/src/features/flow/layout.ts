// Deterministic Match view layout, mapped purely from an event snapshot and always drawn top to bottom.
// No clocks are read here: countdowns tick inside the node components, so a tick never re-runs it.
import { formatClock, type EventSnapshotDto, type MatchDto, type MatchId } from '@tcg-live/core';
import { Position, type NodeHandle } from '@xyflow/react';
import type {
  FlowEdge, FlowEdgeData, FlowEdgeState, FlowGraph, FlowNode, FlowNodeState, FlowRect, StepId, StepNodeData
} from './types';

/** Rendered step size in flow pixels; flow.css uses the same values. */
export const STEP_SIZE = { width: 118, height: 52 } as const;

type Side = 'top' | 'right' | 'bottom' | 'left';

const SIDE_POSITIONS: [Side, Position][] = [
  ['top', Position.Top], ['right', Position.Right], ['bottom', Position.Bottom], ['left', Position.Left]
];

/**
 * Explicit 1px anchors on each side's midpoint, as both source (`s-<side>`) and target (`t-<side>`).
 * With `measured` and `handles` set, React Flow never has to re-measure a node when the snapshot
 * changes, so edges stay mounted between updates.
 */
export function nodeAnchors(width: number, height: number): NodeHandle[] {
  const box: Record<Side, { x: number; y: number }> = {
    top: { x: width / 2 - 0.5, y: 0 },
    right: { x: width - 1, y: height / 2 - 0.5 },
    bottom: { x: width / 2 - 0.5, y: height - 1 },
    left: { x: 0, y: height / 2 - 0.5 }
  };
  return (['source', 'target'] as const).flatMap(type => SIDE_POSITIONS.map(([side, position]) => ({
    id: `${type === 'source' ? 's' : 't'}-${side}`, type, position, ...box[side], width: 1, height: 1
  })));
}

/** The match shown in the Match view: the requested one, else the first needing a judge, else the first. */
export function resolveMatchId(snapshot: EventSnapshotDto, requested: MatchId | null): MatchId {
  if (requested && snapshot.matches.some(match => match.id === requested)) return requested;
  return (snapshot.matches.find(match => match.judge !== null) ?? snapshot.matches[0])?.id ?? 'M1';
}

type Point = { x: number; y: number };

/** States that mark where play is happening; the viewport keeps them in view. */
const FOCUS_STATES: ReadonlySet<FlowNodeState> = new Set(['live', 'waiting', 'interrupted', 'current', 'alert']);

function union(rects: FlowRect[]): FlowRect {
  if (rects.length === 0) return { x: 0, y: 0, width: 0, height: 0 };
  const left = Math.min(...rects.map(rect => rect.x));
  const top = Math.min(...rects.map(rect => rect.y));
  const right = Math.max(...rects.map(rect => rect.x + rect.width));
  const bottom = Math.max(...rects.map(rect => rect.y + rect.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

function finishGraph(layoutKey: string, nodes: FlowNode[], edges: FlowEdge[]): FlowGraph {
  const box = (node: FlowNode): FlowRect => ({ ...node.position, ...STEP_SIZE });
  const active = nodes.filter(node => FOCUS_STATES.has(node.data.state)).map(box);
  const area = active.length > 0 ? union(active) : null;
  return {
    layoutKey, nodes, edges, bounds: union(nodes.map(box)),
    focus: area ? { x: area.x + area.width / 2, y: area.y + area.height / 2 } : null
  };
}

/** Top to bottom: the main path in the middle column, Paused to its left, Dispute and Judge to its right. */
const STEP_COLUMN = [0, 150, 326] as const;
const STEP_LEVEL = [0, 104, 208, 312, 416] as const;
const STEP_PLACE: Record<StepId, Point> = {
  ready: { x: STEP_COLUMN[1], y: STEP_LEVEL[0] },
  running: { x: STEP_COLUMN[1], y: STEP_LEVEL[1] },
  paused: { x: STEP_COLUMN[0], y: STEP_LEVEL[1] },
  proposal: { x: STEP_COLUMN[1], y: STEP_LEVEL[2] },
  dispute: { x: STEP_COLUMN[2], y: STEP_LEVEL[2] },
  confirm: { x: STEP_COLUMN[1], y: STEP_LEVEL[3] },
  judge: { x: STEP_COLUMN[2], y: STEP_LEVEL[3] },
  final: { x: STEP_COLUMN[1], y: STEP_LEVEL[4] }
};

/** Where each lifecycle edge leaves and enters. */
const STEP_EDGE_SIDES: Record<string, [from: Side, to: Side]> = {
  'ready->running': ['bottom', 'top'],
  'running->paused': ['left', 'right'],
  'running->proposal': ['bottom', 'top'],
  'proposal->confirm': ['bottom', 'top'],
  'confirm->final': ['bottom', 'top'],
  'proposal->dispute': ['right', 'left'],
  'dispute->judge': ['bottom', 'top'],
  'running->judge': ['right', 'left'],
  'judge->final': ['bottom', 'right']
};

const STEP_TITLES: Record<StepId, string> = {
  ready: 'Ready', running: 'Running', paused: 'Paused', proposal: 'Proposal',
  confirm: 'Confirm', dispute: 'Dispute', judge: 'Judge', final: 'Final'
};

/** Steps in reading and focus order. */
const STEP_ORDER: StepId[] = ['ready', 'running', 'paused', 'proposal', 'confirm', 'dispute', 'judge', 'final'];

/** Match view: Ready → Running ⇄ Paused → Proposal → Confirm / Dispute → Final, with the Judge branch. */
export function buildMatchGraph(snapshot: EventSnapshotDto, matchId: MatchId): FlowGraph {
  const match = snapshot.matches.find(item => item.id === matchId) ?? snapshot.matches[0];
  if (!match) return finishGraph(`match:${matchId}`, [], []);
  const edge = (source: StepId, target: StepId, data: FlowEdgeData): FlowEdge => {
    const id = `${source}->${target}`;
    const [from, to] = STEP_EDGE_SIDES[id]!;
    return { id, type: 'flow', source, target, sourceHandle: `s-${from}`, targetHandle: `t-${to}`, data };
  };

  const published = snapshot.published;
  const phase = match.phase;
  const started = published && phase !== 'setup';
  const final = phase === 'final';
  const proposal = match.proposal;
  const disputed = proposal?.decision === 'disputed';
  const openProposal = proposal?.decision === 'open' && !final;
  const judge = match.judge;
  const agreed = final && match.finalSource === 'agreed';
  const adminFinal = final && match.finalSource === 'admin';
  const everPaused = match.pauseGeneration > 0;
  const interrupted = match.clock.state === 'interrupted';
  const otherReasons = judge?.reasons.filter(reason => reason !== 'dispute') ?? [];
  const reporterOpponent = proposal ? match.seats.find(seat => seat !== proposal.reporter) ?? null : null;
  /** Untaken branches are muted once the match is final, and otherwise not reached yet. */
  const untaken: FlowNodeState = final ? 'muted' : 'pending';
  const untakenEdge: FlowEdgeState = final ? 'muted' : 'pending';

  const states: Record<StepId, FlowNodeState> = {
    ready: !published ? 'pending' : phase === 'setup' ? (judge ? 'current' : 'live') : 'done',
    running: !started ? 'pending'
      : phase === 'running' ? (interrupted ? 'interrupted' : 'live')
        : phase === 'expired' ? 'alert' : 'done',
    paused: phase === 'paused' ? 'current' : everPaused ? 'done' : untaken,
    proposal: proposal ? (openProposal ? 'current' : 'done') : untaken,
    confirm: agreed ? 'done' : untaken,
    dispute: disputed ? (final ? 'done' : 'alert') : untaken,
    judge: judge ? 'waiting' : adminFinal ? 'done' : untaken,
    final: final ? 'done' : 'pending'
  };

  const subtitles: Record<StepId, string> = {
    ready: !published ? 'unpublished' : phase === 'setup' ? `${match.ready.length} / 2 ready` : `${match.seats[0]} vs ${match.seats[1]}`,
    running: started ? '' : `${formatClock(match.clock.durationMs)} clock`,
    paused: phase === 'paused' ? `${match.resumeConsents.length} / 2 to resume` : everPaused ? `paused ×${match.pauseGeneration}` : '—',
    proposal: proposal ? `${proposal.winner} won? · r${proposal.revision}` : '—',
    confirm: agreed && match.confirmedBy ? `by ${match.confirmedBy}` : openProposal && reporterOpponent ? `awaiting ${reporterOpponent}` : '—',
    dispute: disputed && reporterOpponent ? `by ${reporterOpponent}` : '—',
    judge: judge ? judge.reasons.join(' · ') : adminFinal ? 'resolved' : '—',
    final: final && match.finalWinner ? `${match.finalWinner} won${adminFinal ? ' · judge' : ''}` : '—'
  };

  const nodes: FlowNode[] = STEP_ORDER.map(step => {
    const data: StepNodeData = {
      matchId: match.id, step, title: STEP_TITLES[step], subtitle: subtitles[step], state: states[step],
      clock: step === 'running' && started ? match.clock : null, phase
    };
    return {
      id: step, type: 'step', position: STEP_PLACE[step], data, ...STEP_SIZE, measured: { ...STEP_SIZE },
      handles: nodeAnchors(STEP_SIZE.width, STEP_SIZE.height)
    };
  });

  const edges: FlowEdge[] = [
    edge('ready', 'running', {
      state: !started ? 'pending' : phase === 'running' ? (interrupted ? 'blocked' : 'active') : 'done',
      label: published ? `${match.ready.length} / 2` : null
    }),
    // Paused sits in a narrow gap beside Running: the double arrow speaks for itself.
    edge('running', 'paused', {
      state: phase === 'paused' ? 'current' : everPaused ? 'done' : untakenEdge,
      label: null, bidirectional: true
    }),
    edge('running', 'proposal', {
      state: proposal ? (openProposal ? 'current' : 'done') : untakenEdge, label: 'report'
    }),
    edge('proposal', 'confirm', {
      state: agreed ? 'done' : untakenEdge, label: 'confirm'
    }),
    edge('confirm', 'final', { state: agreed ? 'done' : untakenEdge, label: null }),
    edge('proposal', 'dispute', {
      state: disputed ? 'done' : untakenEdge, label: 'dispute'
    }),
    edge('dispute', 'judge', {
      state: judge?.reasons.includes('dispute') ? 'waiting' : adminFinal && disputed ? 'done' : untakenEdge, label: null
    }),
    edge('running', 'judge', {
      state: otherReasons.length > 0 ? 'waiting' : adminFinal && !disputed ? 'done' : untakenEdge,
      label: otherReasons.length > 0 ? otherReasons.join(' · ') : 'call · expiry',
      // This curve crosses the dispute edge's midpoint; lift its label into the row gap.
      labelOffset: { x: 0, y: -50 }
    }),
    edge('judge', 'final', {
      state: adminFinal ? 'done' : judge ? 'pending' : untakenEdge, label: 'resolve'
    })
  ];

  return finishGraph(`match:${match.id}`, nodes, edges);
}

function sameValue(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

/**
 * `next`, reusing every node and edge object from `previous` that did not change, and `previous`
 * itself when nothing changed. React Flow then keeps its internal node state and edge components.
 */
export function reconcileGraph(previous: FlowGraph | null, next: FlowGraph): FlowGraph {
  if (!previous || previous.layoutKey !== next.layoutKey) return next;
  const oldNodes = new Map(previous.nodes.map(node => [node.id, node]));
  const oldEdges = new Map(previous.edges.map(edge => [edge.id, edge]));
  let changed = previous.nodes.length !== next.nodes.length || previous.edges.length !== next.edges.length;
  const nodes = next.nodes.map((node, index) => {
    const old = oldNodes.get(node.id);
    if (old && sameValue(old, node)) {
      if (previous.nodes[index] !== old) changed = true;
      return old;
    }
    changed = true;
    return node;
  });
  const edges = next.edges.map((edge, index) => {
    const old = oldEdges.get(edge.id);
    if (old && sameValue(old, edge)) {
      if (previous.edges[index] !== old) changed = true;
      return old;
    }
    changed = true;
    return edge;
  });
  return changed ? { ...next, nodes, edges } : previous;
}
