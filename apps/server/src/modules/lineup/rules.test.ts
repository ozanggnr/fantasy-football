import { describe, expect, it } from 'vitest';
import type { Position } from '@ffp/shared';
import { validateLineup, type LineupCandidate } from './rules';

/** Squad ids: 1-2 GK, 3-7 DEF, 8-12 MID, 13-15 FWD. */
const SQUAD: ReadonlyMap<number, Position> = new Map<number, Position>([
  [1, 'GK'], [2, 'GK'],
  [3, 'DEF'], [4, 'DEF'], [5, 'DEF'], [6, 'DEF'], [7, 'DEF'],
  [8, 'MID'], [9, 'MID'], [10, 'MID'], [11, 'MID'], [12, 'MID'],
  [13, 'FWD'], [14, 'FWD'], [15, 'FWD'],
]);

/** 4-4-2: GK 1, DEF 3-6, MID 8-11, FWD 13-14; bench 2, 7, 12, 15. */
const valid: LineupCandidate = {
  formation: '4-4-2',
  starters: [1, 3, 4, 5, 6, 8, 9, 10, 11, 13, 14],
  bench: [2, 7, 12, 15],
  captainId: 13,
  viceId: 8,
};

const withChanges = (changes: Partial<LineupCandidate>): LineupCandidate => ({ ...valid, ...changes });

describe('validateLineup', () => {
  it('accepts a lineup that fits the formation slot by slot', () => {
    expect(validateLineup(valid, SQUAD)).toBeNull();
  });

  it('accepts 4-2-3-1 (one striker, five midfielders)', () => {
    const lineup = withChanges({
      formation: '4-2-3-1',
      starters: [1, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13],
      bench: [2, 7, 14, 15],
      captainId: 13,
      viceId: 12,
    });
    expect(validateLineup(lineup, SQUAD)).toBeNull();
  });

  it('accepts a three-at-the-back formation', () => {
    const lineup = withChanges({
      formation: '3-4-3',
      starters: [1, 3, 4, 5, 8, 9, 10, 11, 13, 14, 15],
      bench: [2, 6, 7, 12],
      captainId: 14,
      viceId: 13,
    });
    expect(validateLineup(lineup, SQUAD)).toBeNull();
  });

  it('rejects an incomplete squad', () => {
    const short = new Map(SQUAD);
    short.delete(15);
    expect(validateLineup(valid, short)?.code).toBe('squad_incomplete');
  });

  it('rejects a player listed twice', () => {
    expect(validateLineup(withChanges({ bench: [2, 7, 12, 13] }), SQUAD)?.code).toBe('duplicate_player');
  });

  it('rejects a player who is not in the squad', () => {
    expect(validateLineup(withChanges({ bench: [2, 7, 12, 99] }), SQUAD)?.code).toBe('player_not_in_squad');
  });

  it('rejects starters whose positions do not match the formation', () => {
    // 4-3-3 players (4 DEF, 3 MID, 3 FWD) under a 4-4-2 label.
    const lineup = withChanges({ starters: [1, 3, 4, 5, 6, 8, 9, 10, 13, 14, 15], bench: [2, 7, 11, 12] });
    expect(validateLineup(lineup, SQUAD)?.code).toBe('formation_mismatch');
  });

  it('rejects starters in the wrong slot order even when the counts fit', () => {
    // Goalkeeper not first.
    const lineup = withChanges({ starters: [3, 1, 4, 5, 6, 8, 9, 10, 11, 13, 14] });
    expect(validateLineup(lineup, SQUAD)?.code).toBe('formation_mismatch');
  });

  it('names the offending slot in the message', () => {
    const lineup = withChanges({ starters: [3, 1, 4, 5, 6, 8, 9, 10, 11, 13, 14] });
    expect(validateLineup(lineup, SQUAD)?.message).toMatch(/slot 1/i);
  });

  it('rejects an unknown formation', () => {
    expect(validateLineup(withChanges({ formation: '9-9-9' }), SQUAD)?.code).toBe('formation_mismatch');
  });

  it('rejects a captain who is on the bench', () => {
    expect(validateLineup(withChanges({ captainId: 12 }), SQUAD)?.code).toBe('captain_invalid');
  });

  it('rejects a vice-captain who is on the bench', () => {
    expect(validateLineup(withChanges({ viceId: 7 }), SQUAD)?.code).toBe('vice_invalid');
  });

  it('rejects captain and vice being the same player', () => {
    expect(validateLineup(withChanges({ captainId: 13, viceId: 13 }), SQUAD)?.code).toBe('vice_invalid');
  });
});
