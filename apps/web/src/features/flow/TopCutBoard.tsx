// The Top cut view: the bracket the standings would seed right now, the players tied for seeds, and everyone
// chasing below the cut line. Ties are shown as ties: the tie-break rules are not decided, so none is applied.
// Motion follows .claude/skills/unslop: each player is one element that travels when results move them (job 1),
// and the bracket's connectors draw upward when the view opens (job 4, CSS only).
import { formatClock, remainingMsAt, type EventSnapshotDto } from '@tcg-live/core';
import { LayoutGroup, motion } from 'motion/react';
import { useMemo } from 'react';
import { springs, useSafeTransition } from '../../ui';
import { BRACKET_ORDER, buildTopCut, type CutPlayer, type CutSlot, type CutTie, type TopCut } from './board';
import { useFlowContext, useServerNow } from './context';
import { BoardTop, pointsLabel, STATUS } from './EventBoard';

const STAGE: Record<number, string> = { 2: 'Final', 4: 'Semifinals', 8: 'Quarterfinals', 16: 'Round of 16' };

export function TopCutBoard({ snapshot }: { snapshot: EventSnapshotDto }) {
  const cut = useMemo(() => buildTopCut(snapshot), [snapshot]);
  return (
    <div className="tcg-board">
      <BoardTop snapshot={snapshot} />
      <div className="tcg-board-tiers tcg-cut" data-testid="top-cut">
        {cut ? <CutBody cut={cut} group={snapshot.eventId} />
          : <p className="tcg-board-empty">The top cut appears here once the round is paired.</p>}
      </div>
    </div>
  );
}

function CutBody({ cut, group }: { cut: TopCut; group: string }) {
  const levels: number[] = [];
  for (let size = 2; size < cut.size; size *= 2) levels.push(size);
  const order = BRACKET_ORDER[cut.size]!;
  const pairs = Array.from({ length: order.length / 2 }, (_, index) => [order[index * 2]!, order[index * 2 + 1]!]);
  const slot = (seed: number) => cut.slots[seed - 1]!;
  return (
    <LayoutGroup id={`cut-${group}`}>
      <p className="tcg-cut-hint">
        {cut.size < cut.requested
          ? `The event's top ${cut.requested} needs more players, so this shows the top ${cut.size}. `
          : `If the top ${cut.size} were cut now. `}
        It redraws as results come in.
      </p>
      <div className="tcg-cut-tree" style={{ '--tcg-cut-pairs': pairs.length } as React.CSSProperties}>
        <div className="tcg-cut-crown" style={{ '--i': levels.length + 1 } as React.CSSProperties}>Champion</div>
        {levels.map((size, depth) => (
          <div key={size} className="tcg-cut-level" style={{ '--slots': size, '--i': levels.length - depth } as React.CSSProperties}>
            <span className="tcg-cut-stage">{STAGE[size]}</span>
            {Array.from({ length: size }, (_, index) => {
              const span = cut.size / size;
              const seeds = order.slice(index * span, (index + 1) * span).sort((a, b) => a - b);
              return <span key={index} className="tcg-cut-slot">{seeds.length === 2 ? `${seeds[0]} or ${seeds[1]}` : `Seeds ${seeds.join(', ')}`}</span>;
            })}
          </div>
        ))}
        <div className={`tcg-cut-level is-base${pairs.length > 4 ? ' is-many' : ''}`} style={{ '--slots': pairs.length, '--i': 0 } as React.CSSProperties}>
          <span className="tcg-cut-stage">{STAGE[cut.size]}</span>
          {pairs.map(pair => (
            <div key={pair[0]} className="tcg-cut-pair">
              {pair.map(seed => <SeedSlot key={seed} slot={slot(seed)} />)}
            </div>
          ))}
        </div>
      </div>
      {cut.ties.map(tie => <TieGroup key={tie.points} tie={tie} size={cut.size} />)}
      {cut.chasing.length > 0 && (
        <section className="tcg-cut-chase" aria-label="Outside the cut">
          <h3><span>Cut line</span><small>{pointsLabel(cut.line)} to get in</small></h3>
          <ol>{cut.chasing.map(player => <li key={player.seat}><ChaseRow player={player} /></li>)}</ol>
        </section>
      )}
    </LayoutGroup>
  );
}

/** Job 1 (continuity): the same player element travels between the bracket, a tie group and the chase list. */
function Traveller({ player, className, label, children }: {
  player: CutPlayer; className: string; label: string; children: React.ReactNode;
}) {
  const { openMatch } = useFlowContext();
  const transition = useSafeTransition(springs.listItem);
  const card = player.card;
  const common = { layoutId: `cut-${player.seat}`, layout: 'position' as const, transition, 'data-seat': player.seat, 'aria-label': label };
  if (!card || !openMatch) return <motion.div {...common} className={className}>{children}</motion.div>;
  return (
    <motion.button {...common} type="button" className={`${className} is-${card.state}`} title={`Open ${card.matchId} lifecycle`}
      onClick={() => openMatch(card.matchId)}>{children}</motion.button>
  );
}

/** A player's match in a few words: where they are and its clock, or the bye. */
function MatchState({ player }: { player: CutPlayer }) {
  const card = player.card;
  const now = useServerNow(card?.clock.state === 'running');
  if (!card) return <span className="tcg-cut-state">{player.bye ? 'Bye this round' : 'No match'}</span>;
  const { label, Icon } = STATUS[card.status];
  return (
    <span className={`tcg-cut-state tcg-board-status is-${card.status}`}>
      <Icon aria-hidden />{card.matchId} {label}
      {card.status !== 'final' && <span className="tcg-board-clock">{formatClock(remainingMsAt(card.clock, now))}</span>}
    </span>
  );
}

const stateWords = (player: CutPlayer): string => !player.card ? (player.bye ? 'bye this round' : 'no match')
  : `${player.card.matchId} ${STATUS[player.card.status].label.toLowerCase()}`;

function SeedSlot({ slot }: { slot: CutSlot }) {
  if ('tie' in slot) {
    return (
      <span className="tcg-cut-open" data-seed={slot.seed}>
        <b>{slot.seed}</b><span>{slot.tie.allIn ? `Seeds ${slot.tie.seeds[0]}–${slot.tie.seeds[1]} tied` : 'Tie at the line'}</span>
      </span>
    );
  }
  const { player, seed } = slot;
  return (
    <Traveller player={player} className="tcg-cut-seed"
      label={`Seed ${seed}, ${player.name}, ${pointsLabel(player.points)}, ${stateWords(player)}`}>
      <span className="tcg-cut-seed-no">{seed}</span>
      <b>{player.name}</b>
      <small>{pointsLabel(player.points)}</small>
      <MatchState player={player} />
    </Traveller>
  );
}

function TieGroup({ tie, size }: { tie: CutTie; size: number }) {
  const places = tie.seeds[1] - tie.seeds[0] + 1;
  const title = tie.allIn ? `Tied for seeds ${tie.seeds[0]}–${tie.seeds[1]}`
    : places === 1 ? 'Tied for the last place' : `Tied for the last ${places} places`;
  const note = tie.allIn
    ? `${tie.players.length} players on ${pointsLabel(tie.points)}. All are in the top ${size}; a tie-break rule decides their seeds.`
    : `${tie.players.length} players on ${pointsLabel(tie.points)} for ${places === 1 ? '1 place' : `${places} places`}. A tie-break rule decides who gets in.`;
  return (
    <section className={`tcg-cut-tie ${tie.allIn ? 'is-in' : 'is-line'}`} aria-label={title} data-tie={tie.points}>
      <h3>{title}</h3>
      <p>{note}</p>
      <ul>
        {tie.players.map(player => (
          <li key={player.seat}>
            <Traveller player={player} className="tcg-cut-chip" label={`${player.name}, ${pointsLabel(player.points)}, ${stateWords(player)}`}>
              <b>{player.name}</b><MatchState player={player} />
            </Traveller>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ChaseRow({ player }: { player: CutPlayer & { behind: number } }) {
  return (
    <Traveller player={player} className="tcg-cut-row"
      label={`Rank ${player.rank}, ${player.name}, ${pointsLabel(player.points)}, ${pointsLabel(player.behind)} behind the cut, ${stateWords(player)}`}>
      <i>{player.rank}</i><b>{player.name}</b><small>{pointsLabel(player.behind)} behind</small><MatchState player={player} />
    </Traveller>
  );
}
