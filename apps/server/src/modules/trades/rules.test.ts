import { describe, expect, it } from 'vitest';
import { MAX_PLAYERS_PER_CLUB, STARTING_BUDGET, type Position } from '@ffp/shared';
import { pairByPosition, swapKeepsSquadValid, type Owned } from './rules';

/** Each player gets his own club and a cheap price unless a test says otherwise. */
const p = (id: number, position: Position, club = `Club ${id}`, price = 10): Owned => ({ id, position, club, price });

/** A full 15-man squad: ids 1-2 GK, 3-7 DEF, 8-12 MID, 13-15 FWD. */
const fullSquad: Owned[] = [
  p(1, 'GK'), p(2, 'GK'),
  p(3, 'DEF'), p(4, 'DEF'), p(5, 'DEF'), p(6, 'DEF'), p(7, 'DEF'),
  p(8, 'MID'), p(9, 'MID'), p(10, 'MID'), p(11, 'MID'), p(12, 'MID'),
  p(13, 'FWD'), p(14, 'FWD'), p(15, 'FWD'),
];

describe('swapKeepsSquadValid', () => {
  it('accepts a like-for-like swap on a full squad', () => {
    expect(swapKeepsSquadValid(fullSquad, [p(3, 'DEF')], [p(40, 'DEF')])).toBe(true);
  });

  it('rejects swapping a defender for a midfielder on a full squad (6 MID)', () => {
    expect(swapKeepsSquadValid(fullSquad, [p(3, 'DEF')], [p(40, 'MID')])).toBe(false);
  });

  it('accepts a multi-player swap whose position counts match', () => {
    expect(swapKeepsSquadValid(fullSquad, [p(3, 'DEF'), p(8, 'MID')], [p(40, 'MID'), p(41, 'DEF')])).toBe(true);
  });

  it('rejects getting more players than given when that overflows the squad', () => {
    expect(swapKeepsSquadValid(fullSquad, [p(3, 'DEF')], [p(40, 'DEF'), p(41, 'DEF')])).toBe(false);
  });

  it('allows an incomplete squad to take a position it still has room for', () => {
    const partial = fullSquad.filter((x) => x.id !== 8); // 4 MID
    expect(swapKeepsSquadValid(partial, [p(3, 'DEF')], [p(40, 'MID')])).toBe(true);
  });

  it('still refuses to exceed a position quota on an incomplete squad', () => {
    const partial = fullSquad.filter((x) => x.id !== 3); // 4 DEF, 5 MID
    expect(swapKeepsSquadValid(partial, [p(8, 'MID')], [p(40, 'MID'), p(41, 'MID')])).toBe(false);
  });
});

describe('swapKeepsSquadValid club and budget limits', () => {
  it('rejects a swap that brings a fifth player from one club', () => {
    const squad = [...fullSquad.slice(0, 11).filter((x) => x.id > 4), ...[1, 2, 3, 4].map((id) => p(id, id < 3 ? 'GK' : 'DEF', 'Arsenal'))];
    const arriving = p(40, 'DEF', 'Arsenal');
    expect(swapKeepsSquadValid(squad, [p(5, 'DEF')], [arriving])).toBe(false);
  });

  it('allows the swap when the departing player is from the same club', () => {
    const squad = fullSquad.map((x) => (x.id <= MAX_PLAYERS_PER_CLUB ? { ...x, club: 'Arsenal' } : x));
    const leaving = squad.find((x) => x.id === 3) as Owned;
    expect(swapKeepsSquadValid(squad, [leaving], [p(40, 'DEF', 'Arsenal')])).toBe(true);
  });

  it('rejects a swap that pushes the squad over budget', () => {
    const squad = fullSquad.map((x) => ({ ...x, price: Math.floor(STARTING_BUDGET / 15) }));
    expect(swapKeepsSquadValid(squad, [p(3, 'DEF', 'X', 10)], [p(40, 'DEF', 'Y', 400)])).toBe(false);
  });

  it('allows a swap that lowers the cost of an over-budget squad', () => {
    const squad = fullSquad.map((x) => ({ ...x, price: 100 })); // 1500 > budget, e.g. after an admin price change
    expect(swapKeepsSquadValid(squad, [{ ...p(3, 'DEF'), price: 100 }], [p(40, 'DEF', 'Y', 10)])).toBe(true);
  });
});

describe('pairByPosition', () => {
  it('pairs departing and incoming players of the same position in order', () => {
    const result = pairByPosition([p(3, 'DEF'), p(8, 'MID')], [p(41, 'MID'), p(40, 'DEF')]);
    expect(result.replacements).toEqual(
      new Map([
        [3, 40],
        [8, 41],
      ]),
    );
    expect(result.unmatched).toEqual([]);
  });

  it('pairs several players of one position first-to-first', () => {
    const result = pairByPosition([p(3, 'DEF'), p(4, 'DEF')], [p(40, 'DEF'), p(41, 'DEF')]);
    expect(result.replacements).toEqual(
      new Map([
        [3, 40],
        [4, 41],
      ]),
    );
  });

  it('reports departing players with no incoming player of their position', () => {
    const result = pairByPosition([p(3, 'DEF'), p(8, 'MID')], [p(40, 'DEF')]);
    expect(result.replacements).toEqual(new Map([[3, 40]]));
    expect(result.unmatched).toEqual([8]);
  });

  it('returns nothing to replace when nobody departs', () => {
    expect(pairByPosition([], [p(40, 'DEF')])).toEqual({ replacements: new Map(), unmatched: [] });
  });
});
