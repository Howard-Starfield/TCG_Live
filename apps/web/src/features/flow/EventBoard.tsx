// The Event view, read top to bottom: stages, matches that need a judge, then everyone grouped by points.
// BoardTop (stages and the judge band) is shared with the Top cut view.
import { formatClock, remainingMsAt, type EventSnapshotDto, type JudgeReason } from '@tcg-live/core';
import { Bell, Check, Circle, Pause, Play, Snowflake, type LucideIcon } from 'lucide-react';
import { useMemo, useRef } from 'react';
import { formatElapsed } from '../../data';
import { buildTiers, eventStages, judgeQueue, type JudgeMatch, type Tier, type TierMatch } from './board';
import { useFlowContext, useServerNow } from './context';
import { describeMatch, seatName, stateWord } from './labels';
import type { MatchStatus } from './types';

export const STATUS: Record<MatchStatus, { label: string; Icon: LucideIcon }> = {
  waiting: { label: 'Not started', Icon: Circle },
  setup: { label: 'Setup', Icon: Circle },
  live: { label: 'Live', Icon: Play },
  paused: { label: 'Paused', Icon: Pause },
  judge: { label: 'Needs judge', Icon: Bell },
  interrupted: { label: 'Interrupted', Icon: Snowflake },
  final: { label: 'Final', Icon: Check }
};

const REASON: Record<JudgeReason, string> = { dispute: 'Result disputed', called: 'Judge called', expired: 'Time ran out' };

export const pointsLabel = (points: number): string => `${points} ${points === 1 ? 'point' : 'points'}`;

export function EventBoard({ snapshot }: { snapshot: EventSnapshotDto }) {
  const tiers = useMemo(() => buildTiers(snapshot), [snapshot]);
  return (
    <div className="tcg-board">
      <BoardTop snapshot={snapshot} />
      <div className="tcg-board-tiers">
        {tiers.length === 0 && <p className="tcg-board-empty">Matches appear here once the round is paired.</p>}
        {tiers.map(tier => <TierSection key={tier.points} tier={tier} ranked={tiers.length > 1} top={tiers[0]!.points} />)}
      </div>
    </div>
  );
}

/** Judge calls that arrived after the band first rendered, for the length of their cue. Calls already there at load get none. */
export function useArrivals(keys: string[]): (key: string) => boolean {
  const arrived = useRef<Map<string, number> | null>(null);
  const now = Date.now();
  if (!arrived.current) arrived.current = new Map(keys.map(key => [key, 0]));
  else for (const key of keys) if (!arrived.current.has(key)) arrived.current.set(key, now);
  const map = arrived.current;
  return key => now - (map.get(key) ?? 0) < ARRIVAL_CUE_MS;
}
const ARRIVAL_CUE_MS = 900;

/** The event's stages, then every open match that needs a judge, pinned above whatever the view scrolls. */
export function BoardTop({ snapshot }: { snapshot: EventSnapshotDto }) {
  const stages = useMemo(() => eventStages(snapshot), [snapshot]);
  const queue = useMemo(() => judgeQueue(snapshot), [snapshot]);
  const fresh = useArrivals(queue.map(match => `${match.id}:${match.judge.sinceMs}`));
  return (
    <>
      <ol className="tcg-board-stages" aria-label="Event stages">
        {stages.map(stage => (
          <li key={stage.stage} className={`is-${stage.state}`} data-node={stage.stage} data-state={stage.state}>
            <b>{stage.state === 'done' && <Check aria-hidden strokeWidth={3} />}{stage.title}</b>
            <span className="sr-only">{stateWord(stage.state)}</span>
            <span>{stage.subtitle}</span>
          </li>
        ))}
      </ol>
      {queue.length > 0 && (
        <section className="tcg-board-judge" aria-label="Needs a judge" data-testid="judge-band">
          <h3>Needs a judge <span>{queue.length}</span></h3>
          <ul>{queue.map(match => <li key={match.id}>
            <JudgeRow snapshot={snapshot} match={match} fresh={fresh(`${match.id}:${match.judge.sinceMs}`)} />
          </li>)}</ul>
        </section>
      )}
    </>
  );
}

function JudgeRow({ snapshot, match, fresh }: { snapshot: EventSnapshotDto; match: JudgeMatch; fresh: boolean }) {
  const { openMatch } = useFlowContext();
  const now = useServerNow(true, 1_000);
  const names = match.seats.map(seat => seatName(snapshot, seat)).join(' vs ');
  const reasons = match.judge.reasons.map(reason => REASON[reason]).join(', ');
  return (
    <button type="button" data-judge={match.id} onClick={() => openMatch?.(match.id)}
      aria-label={`Open ${match.id}, needs a judge: ${reasons}, ${names}`}>
      {/* Job 3 (arrival): a call that comes in while the pane is open rings once, then holds its red. */}
      {fresh && <span className="tcg-cue" aria-hidden />}
      <span className="tcg-board-mid">{match.id}</span>
      <span className="tcg-board-judge-names"><b>{names}</b><small>{reasons}{match.phase === 'running' && ', still playing'}</small></span>
      <span className="tcg-board-wait">{formatElapsed(match.judge.sinceMs, now)}</span>
    </button>
  );
}

function TierSection({ tier, ranked, top }: { tier: Tier; ranked: boolean; top: number }) {
  return (
    <section className="tcg-board-tier" aria-label={pointsLabel(tier.points)} data-tier={tier.points}
      style={{ '--tcg-tier': `${top > 0 ? Math.round((tier.points / top) * 18) : 0}%` } as React.CSSProperties}>
      <header>
        <strong>{tier.points}</strong><span>{tier.points === 1 ? 'point' : 'points'}</span>
        <small>{tier.players.length} {tier.players.length === 1 ? 'player' : 'players'}</small>
        {ranked && <small>Rank {tier.players[0]?.rank}</small>}
      </header>
      <div className="tcg-board-matches">
        {tier.matches.map(match => <MatchRow key={match.card.matchId} match={match} points={tier.points} ranked={ranked} />)}
        {tier.elsewhere.length > 0 && (
          <p className="tcg-board-elsewhere">
            <span>{tier.matches.length > 0 ? `Also on ${pointsLabel(tier.points)}`
              : tier.elsewhere.every(player => player.bye) ? 'No match this round' : 'Match shown above'}</span>
            {tier.elsewhere.map(player => <b key={player.seat}>{player.name}{player.bye && ' (bye)'}</b>)}
          </p>
        )}
      </div>
    </section>
  );
}

function MatchRow({ match: { card, sides }, points, ranked }: { match: TierMatch; points: number; ranked: boolean }) {
  const { openMatch } = useFlowContext();
  const now = useServerNow(card.clock.state === 'running');
  const remaining = remainingMsAt(card.clock, now);
  const { label, Icon } = STATUS[card.status];
  const final = card.status === 'final';
  return (
    <button type="button" className={`tcg-board-match is-${card.state}`} data-node={card.matchId} data-state={card.state}
      aria-label={describeMatch(card, remaining)} title={`Open ${card.matchId} lifecycle`} onClick={() => openMatch?.(card.matchId)}>
      <span className="tcg-board-sides">
        {sides.map(side => {
          const row = card.seats.find(item => item.seat === side.seat)!;
          // A player from a lower tier shows their points, unless the row has something more urgent to say.
          const below = side.points !== points && (final || !row.meta);
          return (
            <span key={side.seat} className={final && row.tone !== 'success' ? 'is-out' : undefined}>
              {ranked && <i>{side.rank}</i>}
              <b>{side.name}</b>
              <em>{side.seat}</em>
              <small className={`tone-${below ? 'default' : row.tone}`}>{below ? pointsLabel(side.points) : row.meta}</small>
            </span>
          );
        })}
      </span>
      <span className="tcg-board-state">
        <span className="tcg-board-mid">{card.matchId}</span>
        <span className={`tcg-board-status is-${card.status}`}><Icon aria-hidden />{label}</span>
        {!final && <span className="tcg-board-clock" data-clock-state={card.clock.state} data-testid={`clock-${card.matchId}`}>{formatClock(remaining)}</span>}
      </span>
    </button>
  );
}
