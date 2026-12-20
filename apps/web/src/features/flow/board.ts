// What the Event view shows, mapped purely from an event snapshot: stages, score tiers and the judge queue.
// No clocks are read here: countdowns tick inside the components.
import type { EventSnapshotDto, EventStage, MatchDto, Seat } from '@tcg-live/core';
import { seatName } from './labels';
import type { FlowNodeState, MatchCardData, MatchStatus, SeatRow, StageData } from './types';

const STAGE_INDEX: Record<EventStage, number> = { signup: 0, checkin: 1, live: 2, complete: 3 };

/** State of a match. A judge outranks an interrupted clock; neither is ever live. */
export function matchNodeState(snapshot: EventSnapshotDto, match: MatchDto): FlowNodeState {
  if (!snapshot.published) return 'pending';
  if (match.phase === 'final') return 'done';
  if (match.judge) return 'waiting';
  if (match.clock.state === 'interrupted') return 'interrupted';
  if (match.phase === 'running' || match.phase === 'setup') return 'live';
  return 'current';
}

function matchStatus(snapshot: EventSnapshotDto, match: MatchDto): MatchStatus {
  if (!snapshot.published) return 'waiting';
  if (match.phase === 'final') return 'final';
  if (match.judge) return 'judge';
  if (match.clock.state === 'interrupted') return 'interrupted';
  if (match.phase === 'running') return 'live';
  if (match.phase === 'paused') return 'paused';
  return 'setup';
}

function seatRow(snapshot: EventSnapshotDto, match: MatchDto, seat: Seat): SeatRow {
  const row: SeatRow = { seat, name: seatName(snapshot, seat), meta: '', tone: 'default' };
  const proposal = match.proposal;
  if (match.phase === 'final') {
    if (match.finalWinner === seat) Object.assign(row, { meta: match.finalSource === 'admin' ? 'winner · judge' : 'winner', tone: 'success' });
    else if (match.confirmedBy === seat) row.meta = 'confirmed';
  } else if (proposal?.decision === 'disputed' && proposal.reporter !== seat) {
    Object.assign(row, { meta: 'disputed', tone: 'danger' });
  } else if (match.judge?.raisedBy.includes(seat)) {
    Object.assign(row, { meta: 'called judge', tone: 'danger' });
  } else if (proposal && proposal.reporter === seat) {
    row.meta = proposal.winner === seat ? 'reported win' : `reported ${proposal.winner} won`;
  } else if (proposal?.decision === 'open') {
    row.meta = 'to confirm';
  } else if (match.phase === 'setup' && snapshot.published) {
    Object.assign(row, match.ready.includes(seat) ? { meta: 'ready', tone: 'success' } : { meta: 'not ready' });
  } else if (match.phase === 'paused' && match.resumeConsents.includes(seat)) {
    row.meta = 'resume ok';
  }
  return row;
}

export function matchCard(snapshot: EventSnapshotDto, match: MatchDto): MatchCardData {
  return {
    matchId: match.id, state: matchNodeState(snapshot, match), status: matchStatus(snapshot, match), phase: match.phase,
    published: snapshot.published, clock: match.clock,
    judgeReasons: match.judge ? [...match.judge.reasons] : null,
    winnerName: match.finalWinner ? seatName(snapshot, match.finalWinner) : null,
    seats: [seatRow(snapshot, match, match.seats[0]), seatRow(snapshot, match, match.seats[1])]
  };
}

/** Signup, check-in, the round and the standings, in order. */
export function eventStages(snapshot: EventSnapshotDto): StageData[] {
  const index = STAGE_INDEX[snapshot.stage];
  const { signup, matches } = snapshot;
  const open = matches.filter(match => match.phase !== 'final').length;
  const expected = snapshot.dynamicRound ? signup?.roster.length ?? 0 : 4;
  return [
    { stage: 'signup', title: 'Signup', state: index === 0 ? 'live' : 'done',
      subtitle: signup ? `${signup.roster.length} / ${signup.capacity} joined` : 'seats assigned' },
    { stage: 'checkin', title: 'Check-in', state: index < 1 ? 'pending' : index === 1 ? 'live' : 'done',
      subtitle: index === 0 ? 'after signup' : `${snapshot.checkins.length} / ${expected} in` },
    { stage: 'round', title: 'Round 1', state: !snapshot.published ? 'pending' : open > 0 ? 'live' : 'done',
      subtitle: !snapshot.published ? 'not published' : open > 0 ? `${open} in play` : 'complete' },
    { stage: 'standings', title: 'Standings', state: index === 3 ? 'done' : 'pending',
      subtitle: index === 3 ? 'final' : snapshot.published ? `waiting on ${open}` : 'after the round' }
  ];
}

export interface TierPlayer {
  seat: Seat; name: string; points: number;
  /** Shared by everyone on the same points: the tie-break rules are not decided, so none is applied. */
  rank: number;
  bye: boolean;
}
export interface TierMatch {
  card: MatchCardData;
  /** The player with more points first; otherwise in seat order. */
  sides: [TierPlayer, TierPlayer];
}
export interface Tier {
  points: number;
  players: TierPlayer[];
  /** Matches whose better-placed player is in this tier, in match order. */
  matches: TierMatch[];
  /** Players of this tier without a match here: paired with someone on more points, or on a bye. */
  elsewhere: TierPlayer[];
}

/** Players and matches grouped by points, most points first. Empty until there are seated matches. */
export function buildTiers(snapshot: EventSnapshotDto): Tier[] {
  if (snapshot.signup?.status === 'open' || snapshot.matches.length === 0) return [];
  const { standings } = snapshot;
  const players = new Map(standings.map(({ seat, points }): [Seat, TierPlayer] => [seat, {
    seat, points, name: seatName(snapshot, seat), bye: snapshot.pairingBye === seat,
    rank: 1 + standings.filter(other => other.points > points).length
  }]));
  const tiers = new Map<number, Tier>();
  const tierOf = (points: number): Tier => {
    let tier = tiers.get(points);
    if (!tier) tiers.set(points, tier = { points, players: [], matches: [], elsewhere: [] });
    return tier;
  };
  for (const player of players.values()) tierOf(player.points).players.push(player);

  const shownHere = new Set<Seat>();
  for (const match of snapshot.matches) {
    const a = players.get(match.seats[0]), b = players.get(match.seats[1]);
    if (!a || !b) continue;
    const sides: TierMatch['sides'] = b.points > a.points ? [b, a] : [a, b];
    tierOf(sides[0].points).matches.push({ card: matchCard(snapshot, match), sides });
    for (const side of sides) if (side.points === sides[0].points) shownHere.add(side.seat);
  }
  for (const tier of tiers.values()) tier.elsewhere = tier.players.filter(player => !shownHere.has(player.seat));
  return [...tiers.values()].sort((a, b) => b.points - a.points);
}

export type JudgeMatch = MatchDto & { judge: NonNullable<MatchDto['judge']> };

/** Open matches with judge attention: stopped play first, then the longest wait. Empty once the event is closed. */
export function judgeQueue(snapshot: EventSnapshotDto): JudgeMatch[] {
  if (snapshot.status === 'retired') return [];
  return snapshot.matches
    .filter((match): match is JudgeMatch => match.judge !== null && match.phase !== 'final')
    .sort((a, b) => Number(a.phase === 'running') - Number(b.phase === 'running') || a.judge.sinceMs - b.judge.sinceMs);
}
