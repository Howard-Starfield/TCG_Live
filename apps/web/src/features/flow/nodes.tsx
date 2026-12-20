// Custom React Flow node: lifecycle step chips.
// Nodes are read-only; each renders its own focusable root with a descriptive label.
import { formatClock, remainingMsAt, type ClockDto } from '@tcg-live/core';
import { Handle, Position, type NodeProps, type NodeTypes } from '@xyflow/react';
import {
  Check, ClipboardCheck, Gavel, Handshake, MessageSquareWarning, Pause, Snowflake, Timer, Trophy, UserCheck, type LucideIcon
} from 'lucide-react';
import { memo } from 'react';
import { useServerNow } from './context';
import { describeStep, stepSubtitle } from './labels';
import { STEP_SIZE } from './layout';
import type { FlowNodeState, StepFlowNode, StepId } from './types';

const SIDES = [
  ['top', Position.Top],
  ['right', Position.Right],
  ['bottom', Position.Bottom],
  ['left', Position.Left]
] as const;

/** Invisible anchors on every side; layouts pick sides with `s-<side>` and `t-<side>` handle ids. */
function Anchors() {
  return (
    <>
      {SIDES.map(([side, position]) => (
        <Handle key={`s-${side}`} id={`s-${side}`} type="source" position={position} isConnectable={false} className="tcg-flow-anchor" />
      ))}
      {SIDES.map(([side, position]) => (
        <Handle key={`t-${side}`} id={`t-${side}`} type="target" position={position} isConnectable={false} className="tcg-flow-anchor" />
      ))}
    </>
  );
}

function StateBadge({ state }: { state: FlowNodeState }) {
  if (state === 'done') return <span className="tcg-flow-badge is-done" aria-hidden><Check strokeWidth={3} /></span>;
  if (state === 'waiting') return <span className="tcg-flow-badge is-waiting" aria-hidden>!</span>;
  if (state === 'interrupted') return <span className="tcg-flow-badge is-interrupted" aria-hidden><Snowflake strokeWidth={2.6} /></span>;
  return null;
}

/** Gap between a node's border and its ring, and the ring's stroke width, in flow pixels. */
const RING_GAP = 3;
const RING_STROKE = 2.5;

/**
 * Activity ring for live and judge-waiting nodes: a rounded-rect stroke just outside the border. A
 * faint full track carries a bright comet (head plus fading tail) that travels around it with an
 * animated `stroke-dashoffset`; `pathLength` makes the dash lengths percentages of the perimeter.
 * Under reduced motion the comet is hidden and the track is drawn solid (flow.css).
 */
function ActivityRing({ radius, state }: { radius: number; state: FlowNodeState }) {
  if (state !== 'live' && state !== 'waiting') return null;
  const { width, height } = STEP_SIZE;
  const pad = RING_GAP + RING_STROKE;
  const rect = {
    x: pad - RING_GAP, y: pad - RING_GAP,
    width: width + RING_GAP * 2, height: height + RING_GAP * 2,
    rx: radius + RING_GAP, pathLength: 100
  };
  return (
    <svg className={`tcg-flow-ring is-${state}`} aria-hidden focusable="false"
      width={width + pad * 2} height={height + pad * 2} style={{ left: -pad, top: -pad }}>
      <rect className="tcg-flow-ring-track" {...rect} />
      <rect className="tcg-flow-ring-tail" {...rect} />
      <rect className="tcg-flow-ring-head" {...rect} />
    </svg>
  );
}

/** Remaining time of a clock at the current server time; ticks only while the clock runs. */
function useRemaining(clock: ClockDto | null): number {
  const now = useServerNow(clock?.state === 'running');
  return clock ? remainingMsAt(clock, now) : 0;
}

const STEP_ICONS: Record<StepId, LucideIcon> = {
  ready: UserCheck, running: Timer, paused: Pause, proposal: ClipboardCheck, confirm: Handshake,
  dispute: MessageSquareWarning, judge: Gavel, final: Trophy
};

export const StepNode = memo(function StepNode({ data }: NodeProps<StepFlowNode>) {
  const Icon = STEP_ICONS[data.step];
  const remaining = useRemaining(data.clock);
  const subtitle = stepSubtitle(data, remaining);
  return (
    <div className={`tcg-flow-node tcg-flow-step is-${data.state}`} data-state={data.state} data-node={data.step}
      role="group" aria-roledescription="step" aria-label={describeStep(data, remaining)} tabIndex={0}>
      <Anchors />
      <ActivityRing radius={12} state={data.state} />
      <Icon className="tcg-flow-step-icon" aria-hidden />
      <div className="tcg-flow-step-text" aria-hidden>
        <b>{data.title}</b>
        <span data-clock-state={data.clock?.state} data-testid={data.clock ? `step-clock-${data.matchId}` : undefined}>{subtitle}</span>
      </div>
      <StateBadge state={data.state} />
    </div>
  );
});

/** Stable module-level map, as React Flow requires. */
export const nodeTypes: NodeTypes = { step: StepNode };
