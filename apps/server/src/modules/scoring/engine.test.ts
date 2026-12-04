import { describe, expect, it } from 'vitest';
import type { Position } from '@ffp/shared';
import { playerPoints, scoreLineup, type ScoringPlayer, type StatLine } from './engine';

const stat = (over: Partial<StatLine> = {}): StatLine => ({
  minutes: 90,
  goals: 0,
  assists: 0,
  cleanSheet: false,
  saves: 0,
  penaltiesSaved: 0,
  penaltiesMissed: 0,
  yellowCards: 0,
  redCards: 0,
  ownGoals: 0,
  goalsConceded: 0,
  overridePoints: null,
  ...over,
});

const DID_NOT_PLAY = stat({ minutes: 0 });

describe('playerPoints', () => {
  it('gives nothing for a player who did not play', () => {
    expect(playerPoints('FWD', [DID_NOT_PLAY]).points).toBe(0);
    expect(playerPoints('FWD', []).points).toBe(0);
  });

  it('gives 1 point for under 60 minutes and 2 for 60 or more', () => {
    expect(playerPoints('MID', [stat({ minutes: 1 })]).points).toBe(1);
    expect(playerPoints('MID', [stat({ minutes: 59 })]).points).toBe(1);
    expect(playerPoints('MID', [stat({ minutes: 60 })]).points).toBe(2);
    expect(playerPoints('MID', [stat({ minutes: 90 })]).points).toBe(2);
  });

  it('pays goals by position and 3 per assist', () => {
    expect(playerPoints('GK', [stat({ goals: 1 })]).points).toBe(2 + 6);
    expect(playerPoints('DEF', [stat({ goals: 1 })]).points).toBe(2 + 6);
    expect(playerPoints('MID', [stat({ goals: 1 })]).points).toBe(2 + 5);
    expect(playerPoints('FWD', [stat({ goals: 2, assists: 1 })]).points).toBe(2 + 8 + 3);
  });

  it('pays clean sheets by position, and only from 60 minutes', () => {
    expect(playerPoints('GK', [stat({ cleanSheet: true })]).points).toBe(2 + 4);
    expect(playerPoints('DEF', [stat({ cleanSheet: true })]).points).toBe(2 + 4);
    expect(playerPoints('MID', [stat({ cleanSheet: true })]).points).toBe(2 + 1);
    expect(playerPoints('FWD', [stat({ cleanSheet: true })]).points).toBe(2);
    expect(playerPoints('DEF', [stat({ cleanSheet: true, minutes: 59 })]).points).toBe(1);
  });

  it('gives 1 point for every 3 saves', () => {
    expect(playerPoints('GK', [stat({ saves: 2 })]).points).toBe(2);
    expect(playerPoints('GK', [stat({ saves: 3 })]).points).toBe(3);
    expect(playerPoints('GK', [stat({ saves: 7 })]).points).toBe(4);
  });

  it('applies penalties and cards', () => {
    expect(playerPoints('GK', [stat({ penaltiesSaved: 1 })]).points).toBe(2 + 5);
    expect(playerPoints('FWD', [stat({ penaltiesMissed: 1 })]).points).toBe(2 - 2);
    expect(playerPoints('MID', [stat({ yellowCards: 1 })]).points).toBe(2 - 1);
    expect(playerPoints('MID', [stat({ redCards: 1, minutes: 30 })]).points).toBe(1 - 3);
    expect(playerPoints('DEF', [stat({ ownGoals: 1 })]).points).toBe(2 - 2);
  });

  it('takes 1 point per 2 goals conceded from goalkeepers and defenders only', () => {
    expect(playerPoints('GK', [stat({ goalsConceded: 1 })]).points).toBe(2);
    expect(playerPoints('GK', [stat({ goalsConceded: 3 })]).points).toBe(2 - 1);
    expect(playerPoints('DEF', [stat({ goalsConceded: 5 })]).points).toBe(2 - 2);
    expect(playerPoints('MID', [stat({ goalsConceded: 5 })]).points).toBe(2);
    expect(playerPoints('FWD', [stat({ goalsConceded: 5 })]).points).toBe(2);
  });

  it('lets an admin override replace the computed points, even with no minutes', () => {
    const played = playerPoints('FWD', [stat({ goals: 3, overridePoints: 4 })]);
    expect(played).toMatchObject({ points: 4, overridden: true });
    expect(playerPoints('FWD', [stat({ minutes: 0, overridePoints: 7 })]).points).toBe(7);
  });

  it('sums every fixture a player had in the matchday', () => {
    const points = playerPoints('MID', [stat({ goals: 1 }), stat({ assists: 1 })]).points;
    expect(points).toBe(2 + 5 + 2 + 3);
  });

  it('itemises points so the parts add up to the total', () => {
    const result = playerPoints('DEF', [stat({ goals: 1, yellowCards: 1, cleanSheet: true })]);
    expect(result.items.reduce((sum, item) => sum + item.points, 0)).toBe(result.points);
    expect(result.items.every((item) => item.points !== 0)).toBe(true);
  });

  it('never returns negative zero', () => {
    expect(Object.is(playerPoints('DEF', [stat({ goalsConceded: 1, penaltiesMissed: 1 })]).points, 0)).toBe(true);
    expect(Object.is(playerPoints('DEF', [stat({ minutes: 0 })]).points, 0)).toBe(true);
  });
});

interface Team {
  starters: ScoringPlayer[];
  bench: ScoringPlayer[];
}

const player = (id: number, position: Position, stats: StatLine[] = [stat()]): ScoringPlayer => ({
  id,
  name: `P${id}`,
  position,
  stats,
});

/**
 * 4-4-2: GK 1, DEF 2-5, MID 6-9, FWD 10-11. Bench priority: GK 12, DEF 13, MID 14, FWD 15.
 * Everybody plays 90 minutes with no events (2 points) unless replaced through `over`.
 */
function team(over: Record<number, StatLine[]> = {}): Team {
  const make = (id: number, position: Position): ScoringPlayer => player(id, position, over[id] ?? [stat()]);
  return {
    starters: [
      make(1, 'GK'),
      ...[2, 3, 4, 5].map((id) => make(id, 'DEF')),
      ...[6, 7, 8, 9].map((id) => make(id, 'MID')),
      ...[10, 11].map((id) => make(id, 'FWD')),
    ],
    bench: [make(12, 'GK'), make(13, 'DEF'), make(14, 'MID'), make(15, 'FWD')],
  };
}

const score = (t: Team, captainId = 10, viceId = 6) => scoreLineup({ ...t, captainId, viceId });
const roleOf = (result: ReturnType<typeof score>, id: number) => result.players.find((p) => p.playerId === id)?.role;

describe('scoreLineup', () => {
  it('adds up the starting eleven and ignores the bench', () => {
    const result = score(team());
    expect(result.total).toBe(11 * 2 + 2); // plus the captain's extra 2
    expect(result.substitutions).toEqual([]);
    expect(roleOf(result, 12)).toBe('bench');
  });

  it('doubles the captain', () => {
    const result = score(team({ 10: [stat({ goals: 1 })] }));
    const captain = result.players.find((p) => p.playerId === 10);
    expect(captain).toMatchObject({ basePoints: 6, multiplier: 2, points: 12 });
    expect(result.captainId).toBe(10);
  });

  it('gives the multiplier to the vice-captain when the captain did not play', () => {
    const result = score(team({ 10: [DID_NOT_PLAY], 6: [stat({ goals: 1 })] }));
    expect(result.players.find((p) => p.playerId === 6)).toMatchObject({ basePoints: 7, multiplier: 2, points: 14 });
    expect(result.captainId).toBe(6);
  });

  it('gives no multiplier when neither captain nor vice played', () => {
    const result = score(team({ 10: [DID_NOT_PLAY], 6: [DID_NOT_PLAY] }));
    expect(result.captainId).toBeNull();
    expect(result.players.every((p) => p.multiplier === 1)).toBe(true);
  });

  it('does not let a substitute inherit the captaincy', () => {
    const result = score(team({ 10: [DID_NOT_PLAY], 6: [DID_NOT_PLAY] }));
    expect(result.players.find((p) => p.playerId === 15)?.multiplier).toBe(1);
  });

  it('replaces a starter who did not play with the first fitting bench player who did', () => {
    const result = score(team({ 3: [DID_NOT_PLAY] }));
    expect(result.substitutions).toEqual([{ outId: 3, inId: 13 }]);
    expect(roleOf(result, 3)).toBe('sub_out');
    expect(roleOf(result, 13)).toBe('sub_in');
    expect(result.total).toBe(11 * 2 + 2);
  });

  it('follows bench priority order', () => {
    const result = score(team({ 6: [DID_NOT_PLAY], 10: [DID_NOT_PLAY] }), 11, 7);
    // starter 6 (MID) goes first and takes the first fitting bench player: the DEF at 13 would make 5-3-2, valid.
    expect(result.substitutions[0]).toEqual({ outId: 6, inId: 13 });
    // starter 10 (FWD) then takes the next fitting one: the MID at 14 makes 5-4-1, valid.
    expect(result.substitutions[1]).toEqual({ outId: 10, inId: 14 });
  });

  it('skips a bench player who did not play', () => {
    const result = score(team({ 3: [DID_NOT_PLAY], 13: [DID_NOT_PLAY] }));
    expect(result.substitutions).toEqual([{ outId: 3, inId: 14 }]);
    expect(roleOf(result, 13)).toBe('bench');
  });

  it('replaces a goalkeeper only with the bench goalkeeper', () => {
    const result = score(team({ 1: [DID_NOT_PLAY] }));
    expect(result.substitutions).toEqual([{ outId: 1, inId: 12 }]);
  });

  it('keeps a goalkeeper out of an outfield slot', () => {
    const result = score(team({ 3: [DID_NOT_PLAY], 13: [DID_NOT_PLAY], 14: [DID_NOT_PLAY], 15: [DID_NOT_PLAY] }));
    expect(result.substitutions).toEqual([]);
    expect(roleOf(result, 12)).toBe('bench');
  });

  it('leaves a goalkeeper slot empty when the bench goalkeeper did not play either', () => {
    const result = score(team({ 1: [DID_NOT_PLAY], 12: [DID_NOT_PLAY] }));
    expect(result.substitutions).toEqual([]);
    expect(result.players.find((p) => p.playerId === 1)?.points).toBe(0);
  });

  it('never drops below 3 defenders, 2 midfielders and 1 forward', () => {
    // 3-4-3: starters GK 1, DEF 2-4, MID 5-8, FWD 9-11. Bench FWD 15 first, then DEF 13.
    const threeFourThree: Team = {
      starters: [
        player(1, 'GK'),
        ...[2, 3, 4].map((id) => player(id, 'DEF')),
        ...[5, 6, 7, 8].map((id) => player(id, 'MID')),
        ...[9, 10, 11].map((id) => player(id, 'FWD')),
      ],
      bench: [player(12, 'GK'), player(15, 'FWD'), player(13, 'DEF'), player(14, 'MID')],
    };
    const withDefenderMissing: Team = {
      ...threeFourThree,
      starters: threeFourThree.starters.map((p) => (p.id === 3 ? { ...p, stats: [DID_NOT_PLAY] } : p)),
    };
    const result = score(withDefenderMissing, 9, 5);
    expect(result.substitutions).toEqual([{ outId: 3, inId: 13 }]);
  });

  it('stops substituting once a position would fall below its minimum', () => {
    // 4-4-2 with both forwards out: the first can be replaced by a midfielder (4-5-1), the second cannot (no forward left).
    const result = score(team({ 10: [DID_NOT_PLAY], 11: [DID_NOT_PLAY], 15: [DID_NOT_PLAY] }), 6, 7);
    expect(result.substitutions).toEqual([{ outId: 10, inId: 13 }]);
    expect(roleOf(result, 11)).toBe('starter');
  });

  it('counts a player with an admin override as having played', () => {
    const result = score(team({ 3: [stat({ minutes: 0, overridePoints: 5 })] }));
    expect(result.substitutions).toEqual([]);
    expect(result.players.find((p) => p.playerId === 3)?.points).toBe(5);
  });

  it('scores the substitute with his own points', () => {
    const result = score(team({ 3: [DID_NOT_PLAY], 13: [stat({ goals: 1, cleanSheet: true })] }));
    expect(result.players.find((p) => p.playerId === 13)?.points).toBe(2 + 6 + 4);
  });

  it('lists every one of the fifteen players exactly once', () => {
    const result = score(team({ 3: [DID_NOT_PLAY] }));
    expect(new Set(result.players.map((p) => p.playerId)).size).toBe(15);
  });

  it('does not mutate its input', () => {
    const t = team({ 3: [DID_NOT_PLAY] });
    const snapshot = JSON.stringify(t);
    score(t);
    expect(JSON.stringify(t)).toBe(snapshot);
  });
});
