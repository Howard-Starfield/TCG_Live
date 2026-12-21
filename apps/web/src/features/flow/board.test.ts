import type { EventSnapshotDto, MatchDto, MatchId, Seat } from '@tcg-live/core';
import { checkin, final, liveDispute, liveInterrupted, signupOpen, FIXTURE_NOW_MS } from '@tcg-live/core/fixtures';
import { describe, expect, it } from 'vitest';
import { buildTiers, buildTopCut, eventStages, judgeQueue, matchCard, matchNodeState } from './board';
import { describeMatch, seatName } from './labels';

/** liveDispute with M1 replaced. */
function withM1(patch: Partial<MatchDto>): EventSnapshotDto {
  return { ...liveDispute, matches: [{ ...liveDispute.matches[0]!, ...patch }, liveDispute.matches[1]!] };
}

const card = (snapshot: EventSnapshotDto, id: MatchId) => matchCard(snapshot, snapshot.matches.find(match => match.id === id)!);
const stage = (snapshot: EventSnapshotDto, id: string) => eventStages(snapshot).find(item => item.stage === id)!;
const ids = (snapshot: EventSnapshotDto) => buildTiers(snapshot).map(tier => [tier.points, tier.matches.map(match => match.card.matchId)]);

/** A published round of `points.length` players P1, P2, ...: M1 is P1 against P2, and so on; the last odd player has the bye. */
function round(points: number[], patch: (id: MatchId) => Partial<MatchDto> = () => ({})): EventSnapshotDto {
  const seats = points.map((_, index) => `P${index + 1}` as Seat);
  const matches = Array.from({ length: Math.floor(seats.length / 2) }, (_, index): MatchDto => {
    const id = `M${index + 1}` as MatchId;
    return { ...liveDispute.matches[0]!, id, seats: [seats[index * 2]!, seats[index * 2 + 1]!], ...patch(id) };
  });
  return {
    ...liveDispute, dynamicRound: true, matches,
    seats: Object.fromEntries(seats.map((seat, index) => [seat, `9300000000000000${index + 10}`])) as EventSnapshotDto['seats'],
    members: Object.fromEntries(seats.map((_, index) => [`9300000000000000${index + 10}`,
      { id: `9300000000000000${index + 10}`, displayName: `Player ${index + 1}`, avatarUrl: null }])),
    standings: seats.map((seat, index) => ({ seat, points: points[index]!, rating: 1200 })),
    ...(seats.length % 2 ? { pairingBye: seats[seats.length - 1]! } : {})
  };
}

describe('score tiers', () => {
  it('puts the most points first and keeps each match in the tier of its higher-placed player', () => {
    const tiers = buildTiers(round([0, 3, 3, 6, 0, 0]));
    expect(tiers.map(tier => [tier.points, tier.matches.map(match => match.card.matchId)])).toEqual([[6, ['M2']], [3, ['M1']], [0, ['M3']]]);
    // The better-placed player is listed first, whatever seat they hold.
    expect(tiers[0]!.matches[0]!.sides.map(side => side.seat)).toEqual(['P4', 'P3']);
    expect(tiers[1]!.matches[0]!.sides.map(side => side.seat)).toEqual(['P2', 'P1']);
  });

  it('lists players whose match is shown higher up, so every player appears in their own tier', () => {
    const snapshot = round([0, 3, 3, 6, 0, 0]);
    const tiers = buildTiers(snapshot);
    expect(tiers.map(tier => tier.elsewhere.map(player => player.seat))).toEqual([[], ['P3'], ['P1']]);
    expect(tiers.reduce((sum, tier) => sum + tier.players.length, 0)).toBe(snapshot.standings.length);
  });

  it('shares a rank between equal points and never breaks the tie by rating', () => {
    const snapshot = round([3, 0, 3, 0]);
    snapshot.standings[2]!.rating = 1500;
    const players = buildTiers(snapshot).flatMap(tier => tier.players);
    expect(players.map(player => [player.seat, player.rank])).toEqual([['P1', 1], ['P3', 1], ['P2', 3], ['P4', 3]]);
  });

  it('shows every match once in match order while nobody has scored', () => {
    expect(ids(round(Array<number>(32).fill(0)))).toEqual([[0, Array.from({ length: 16 }, (_, index) => `M${index + 1}`)]]);
  });

  it('keeps the bye player, who has points and no match', () => {
    const top = buildTiers(round([0, 0, 3]))[0]!;
    expect(top).toMatchObject({ points: 3, matches: [] });
    expect(top.elsewhere).toEqual([expect.objectContaining({ seat: 'P3', bye: true })]);
  });

  it('moves finished matches up with their winners', () => {
    expect(ids(liveDispute)).toEqual([[0, ['M1', 'M2']]]);
    expect(ids(final)).toEqual([[3, ['M1', 'M2']], [0, []]]);
  });

  it('is empty until there are matches to show', () => {
    expect(buildTiers(signupOpen)).toEqual([]);
    expect(buildTiers({ ...round([0, 0]), matches: [], published: false })).toEqual([]);
    expect(ids(checkin)).toEqual([[0, ['M1', 'M2']]]);
  });
});

describe('judge queue', () => {
  const judge = (sinceMs: number, reason: 'called' | 'dispute' | 'expired' = 'called') => ({ reasons: [reason], sinceMs, raisedBy: [] });

  it('puts stopped matches first, then the longest wait', () => {
    const snapshot = round([0, 0, 0, 0, 0, 0, 0, 0], id => id === 'M1' ? { judge: judge(100) }
      : id === 'M2' ? { phase: 'paused', judge: judge(300) } : id === 'M3' ? { phase: 'expired', judge: judge(200, 'expired') } : {});
    expect(judgeQueue(snapshot).map(match => match.id)).toEqual(['M3', 'M2', 'M1']);
  });

  it('leaves out final matches and closed events', () => {
    expect(judgeQueue(liveDispute).map(match => match.id)).toEqual(['M2']);
    expect(judgeQueue(final)).toEqual([]);
    expect(judgeQueue({ ...liveDispute, status: 'retired' })).toEqual([]);
    expect(judgeQueue(withM1({ phase: 'final', judge: judge(1) })).map(match => match.id)).toEqual(['M2']);
  });
});

describe('event stages', () => {
  const states = (snapshot: EventSnapshotDto) => eventStages(snapshot).map(item => [item.stage, item.state]);

  it('follows the event from signup to standings', () => {
    expect(states(signupOpen)).toEqual([['signup', 'live'], ['checkin', 'pending'], ['round', 'pending'], ['standings', 'pending']]);
    expect(states(checkin)).toEqual([['signup', 'done'], ['checkin', 'live'], ['round', 'pending'], ['standings', 'pending']]);
    expect(states(liveDispute)).toEqual([['signup', 'done'], ['checkin', 'done'], ['round', 'live'], ['standings', 'pending']]);
    expect(states(final)).toEqual([['signup', 'done'], ['checkin', 'done'], ['round', 'done'], ['standings', 'done']]);
  });

  it('counts joins, check-ins and open matches', () => {
    expect(stage(signupOpen, 'signup').subtitle).toBe('3 / 4 joined');
    expect(stage(liveDispute, 'round').subtitle).toBe('2 in play');
    expect(stage({ ...liveDispute, kind: 'legacy', signup: null }, 'signup').subtitle).toBe('seats assigned');
    expect(stage(checkin, 'checkin').subtitle).toBe('3 / 4 in');
  });
});

describe('match cards', () => {
  it('a judge outranks an interrupted clock, a final match outranks everything', () => {
    const both = withM1({
      clock: { ...liveDispute.matches[0]!.clock, state: 'interrupted' },
      judge: { reasons: ['called'], sinceMs: FIXTURE_NOW_MS, raisedBy: ['A'] }
    });
    expect(matchNodeState(both, both.matches[0]!)).toBe('waiting');
    expect(matchNodeState(final, final.matches[0]!)).toBe('done');
    const paused = withM1({ phase: 'paused', clock: { ...liveDispute.matches[0]!.clock, state: 'frozen', runningSinceMs: null } });
    expect(matchNodeState(paused, paused.matches[0]!)).toBe('current');
  });

  it('says what each player did', () => {
    const called = withM1({ judge: { reasons: ['called'], sinceMs: FIXTURE_NOW_MS, raisedBy: ['B'] } });
    expect(card(called, 'M1').seats[1]).toMatchObject({ meta: 'called judge', tone: 'danger' });
    const proposing = withM1({ proposal: { revision: 1, winner: 'A', reporter: 'A', decision: 'open' } });
    expect(card(proposing, 'M1').seats.map(row => row.meta)).toEqual(['reported win', 'to confirm']);
  });

  it('names seats from the members directory', () => {
    expect(seatName(liveDispute, 'C')).toBe('Cy Park');
    expect(seatName(signupOpen, 'A')).toBe('Seat A');
    expect(seatName({ ...liveDispute, members: {} }, 'D')).toBe('Member …0014');
  });

  it('describes paused, interrupted, running, final and unpublished matches', () => {
    expect(describeMatch(card(liveDispute, 'M2'), 1_345_000)).toBe('M2, paused, judge needed: dispute, 22:25 left, Cy Park vs Dee Ross');
    expect(describeMatch(card(liveInterrupted, 'M1'), 840_000)).toBe('M1, running, clock interrupted, 14:00 left, Ava Chen vs Ben Ortiz');
    const live = card(liveDispute, 'M1');
    // A running countdown is spoken in whole minutes so the accessible name is not rewritten every second.
    expect(describeMatch(live, 840_000)).toBe('M1, running, about 14 minutes left, Ava Chen vs Ben Ortiz');
    expect(describeMatch(live, 839_000)).toBe(describeMatch(live, 811_000));
    expect(describeMatch(live, 61_000)).toContain('about 1 minute left');
    expect(describeMatch(live, 59_000)).toContain('under a minute left');
    expect(describeMatch(live, 0)).toContain('time up');
    expect(describeMatch(card(final, 'M2'), 0)).toBe('M2, final, Dee Ross won, Cy Park vs Dee Ross');
    expect(describeMatch(card(checkin, 'M1'), 3_000_000)).toBe('M1, not started, 50:00 left, Ava Chen vs Ben Ortiz');
  });
});

describe('top cut', () => {
  const seedsOf = (snapshot: EventSnapshotDto) => buildTopCut(snapshot)!.slots.map(slot => 'player' in slot ? slot.player.seat : `tie ${slot.tie.seeds.join('-')}`);

  it('seeds players on unique points and leaves a tie at the line open, without choosing between them', () => {
    const cut = buildTopCut({ ...round([9, 6, 6, 3, 3, 3, 0, 0, 0, 0]), topCut: 4 })!;
    expect(cut.size).toBe(4);
    expect(seedsOf({ ...round([9, 6, 6, 3, 3, 3, 0, 0, 0, 0]), topCut: 4 })).toEqual(['P1', 'tie 2-3', 'tie 2-3', 'tie 4-4']);
    expect(cut.ties.map(tie => [tie.points, tie.seeds, tie.allIn, tie.players.map(player => player.seat)]))
      .toEqual([[6, [2, 3], true, ['P2', 'P3']], [3, [4, 4], false, ['P4', 'P5', 'P6']]]);
    expect(cut.line).toBe(3);
    expect(cut.chasing.map(player => [player.seat, player.behind])).toEqual([['P7', 3], ['P8', 3], ['P9', 3], ['P10', 3]]);
  });

  it('round 1: one player on a bye is seeded 1 and everyone else ties for the rest', () => {
    const cut = buildTopCut(round([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3]))!;
    expect(cut.size).toBe(8);
    expect(cut.slots[0]).toMatchObject({ seed: 1, player: { seat: 'P11', bye: true, card: null } });
    expect(cut.ties).toHaveLength(1);
    expect(cut.ties[0]).toMatchObject({ points: 0, seeds: [2, 8], allIn: false });
    expect(cut.ties[0]!.players).toHaveLength(10);
    expect(cut.chasing).toEqual([]);
  });

  it('uses the event setting, shrinks to fit fewer players, and defaults to 8', () => {
    expect(buildTopCut({ ...round(Array.from({ length: 20 }, (_, i) => i)), topCut: 16 })!.size).toBe(16);
    expect(buildTopCut({ ...round([3, 0, 0, 3, 3, 0]), topCut: 8 })!).toMatchObject({ size: 4, requested: 8 });
    expect(buildTopCut(round(Array.from({ length: 12 }, (_, i) => i)))!.size).toBe(8);
  });

  it('gives each player their match card, and nothing while signup is open', () => {
    const cut = buildTopCut(round([6, 3, 0, 0]))!;
    expect(cut.slots[0]).toMatchObject({ seed: 1, player: { seat: 'P1', card: { matchId: 'M1' } } });
    expect(buildTopCut(signupOpen)).toBeNull();
  });
});
