// Plain data for the Live preview, produced by the pure functions in board.ts (Event view) and layout.ts
// (Match view); the components only render it.
import type { Edge, Node } from '@xyflow/react';
import type { ClockDto, JudgeReason, MatchId, MatchPhase, Seat } from '@tcg-live/core';

/**
 * Node states (see Canvas semantics in docs/ADMIN_DASHBOARD_PLAN.md):
 * - `done`: completed, static green;
 * - `live`: happening now, rotating clay ring;
 * - `waiting`: waiting on a judge, slow red ring;
 * - `interrupted`: a persisted running clock owned by another process; frozen, never a ring;
 * - `current`: the current step, but nothing is running (for example a player pause);
 * - `alert`: a step that went wrong and is now in the judge's hands (a disputed result);
 * - `pending`: not reached yet;
 * - `muted`: a branch this match did not take.
 */
export const NODE_STATES = ['done', 'live', 'waiting', 'interrupted', 'current', 'alert', 'pending', 'muted'] as const;
export type FlowNodeState = typeof NODE_STATES[number];

/**
 * Edge states. Active (live play) and waiting (a judge) edges flow toward the node where something is
 * happening; `current` leads to a current step where nothing runs, so it is clay but static.
 */
export const EDGE_STATES = ['done', 'active', 'current', 'waiting', 'blocked', 'pending', 'muted'] as const;
export type FlowEdgeState = typeof EDGE_STATES[number];

export type StageId = 'signup' | 'checkin' | 'round' | 'standings';
export type StepId = 'ready' | 'running' | 'paused' | 'proposal' | 'confirm' | 'dispute' | 'judge' | 'final';

export type StageData = {
  stage: StageId;
  title: string;
  subtitle: string;
  state: FlowNodeState;
};

/** Header status of a match card. */
export type MatchStatus = 'waiting' | 'setup' | 'live' | 'paused' | 'judge' | 'interrupted' | 'final';

export type SeatTone = 'default' | 'success' | 'danger' | 'accent';

export type SeatRow = {
  seat: Seat;
  name: string;
  meta: string;
  tone: SeatTone;
};

export type MatchCardData = {
  matchId: MatchId;
  state: FlowNodeState;
  status: MatchStatus;
  phase: MatchPhase;
  published: boolean;
  clock: ClockDto;
  judgeReasons: JudgeReason[] | null;
  winnerName: string | null;
  seats: [SeatRow, SeatRow];
};

export type StepNodeData = {
  matchId: MatchId;
  step: StepId;
  title: string;
  /** Static subtitle; the running step derives its subtitle from `clock` at render time instead. */
  subtitle: string;
  state: FlowNodeState;
  clock: ClockDto | null;
  phase: MatchPhase;
};

export type StepFlowNode = Node<StepNodeData, 'step'>;
export type FlowNode = StepFlowNode;

export type FlowEdgeData = {
  state: FlowEdgeState;
  label: string | null;
  /** Shift the label away from the curve's midpoint, in flow pixels. */
  labelOffset?: { x: number; y: number };
  /** Draw arrowheads at both ends (Running ⇄ Paused). */
  bidirectional?: boolean;
};

export type FlowEdge = Edge<FlowEdgeData, 'flow'>;

export interface FlowRect { x: number; y: number; width: number; height: number }

export interface FlowGraph {
  /** Changes only with the match shown, never on a data update. */
  layoutKey: string;
  nodes: FlowNode[];
  edges: FlowEdge[];
  /** Everything drawn, in flow pixels: every node box. */
  bounds: FlowRect;
  /** Where play is happening (the centre of live, waiting and current nodes), or null. */
  focus: { x: number; y: number } | null;
}
