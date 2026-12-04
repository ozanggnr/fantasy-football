import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FORMATION_ID,
  FORMATIONS,
  formationFitsSquad,
  getFormation,
  isFormationId,
  lineupMatchesFormation,
  rowPositions,
  rowsToCounts,
  slotPositions,
  type Formation,
} from './formations';
import { LINEUP_MINIMUMS, SQUAD_QUOTA, STARTERS_COUNT } from './league-rules';
import type { Position } from './positions';

describe('formation catalog', () => {
  it('has unique ids', () => {
    const ids = FORMATIONS.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it.each(FORMATIONS.map((f) => [f.id, f] as const))(
    '%s has 10 outfield players plus 1 GK',
    (_id, formation) => {
      const outfield = formation.rows.reduce((sum, n) => sum + n, 0);
      expect(outfield).toBe(STARTERS_COUNT - 1);
      expect(formation.counts.GK).toBe(1);
    },
  );

  it.each(FORMATIONS.map((f) => [f.id, f] as const))(
    '%s can be fielded from a 2/5/5/3 squad',
    (_id, formation) => {
      expect(formationFitsSquad(formation, SQUAD_QUOTA)).toBe(true);
    },
  );

  it('includes 4-2-3-1 and its variations', () => {
    for (const id of ['4-2-3-1', '4-4-1-1', '4-1-4-1', '4-3-2-1', '4-1-2-1-2']) {
      expect(isFormationId(id)).toBe(true);
    }
  });

  it('includes the classic shapes', () => {
    for (const id of ['4-4-2', '4-3-3', '3-5-2', '3-4-3', '5-3-2', '5-4-1', '4-5-1']) {
      expect(isFormationId(id)).toBe(true);
    }
  });

  it('default formation exists', () => {
    expect(getFormation(DEFAULT_FORMATION_ID)).toBeDefined();
  });

  it('rejects unknown ids', () => {
    expect(isFormationId('4-3-2')).toBe(false);
    expect(getFormation('9-9-9')).toBeUndefined();
  });
});

describe('rowsToCounts', () => {
  it('maps first row to DEF, last row to FWD, middle rows to MID', () => {
    expect(rowsToCounts([4, 2, 3, 1])).toEqual({ GK: 1, DEF: 4, MID: 5, FWD: 1 });
    expect(rowsToCounts([4, 4, 2])).toEqual({ GK: 1, DEF: 4, MID: 4, FWD: 2 });
  });

  it('4-2-3-1 and 4-5-1 need the same players but differ in layout', () => {
    expect(getFormation('4-2-3-1')?.counts).toEqual(getFormation('4-5-1')?.counts);
    expect(getFormation('4-2-3-1')?.rows).not.toEqual(getFormation('4-5-1')?.rows);
  });
});

describe('rowPositions', () => {
  it('labels each pitch row with its position', () => {
    expect(rowPositions([4, 2, 3, 1])).toEqual(['DEF', 'MID', 'MID', 'FWD']);
  });
});

describe('formationFitsSquad', () => {
  it('rejects a shape needing more midfielders than the squad holds', () => {
    const sixMid = { id: '3-4-2-1', name: 'x', rows: [3, 4, 2, 1], counts: rowsToCounts([3, 4, 2, 1]) };
    expect(formationFitsSquad(sixMid, SQUAD_QUOTA)).toBe(false);
  });
});

describe('lineupMatchesFormation', () => {
  const formation = getFormation('4-2-3-1')!;
  const valid: Position[] = ['GK', 'DEF', 'DEF', 'DEF', 'DEF', 'MID', 'MID', 'MID', 'MID', 'MID', 'FWD'];

  it('accepts starters matching the counts in any order', () => {
    expect(lineupMatchesFormation([...valid].reverse(), formation)).toBe(true);
  });

  it('rejects wrong counts', () => {
    const twoGk: Position[] = ['GK', 'GK', 'DEF', 'DEF', 'DEF', 'MID', 'MID', 'MID', 'MID', 'MID', 'FWD'];
    expect(lineupMatchesFormation(twoGk, formation)).toBe(false);
  });

  it('rejects fewer than 11 starters', () => {
    expect(lineupMatchesFormation(valid.slice(0, 10), formation)).toBe(false);
  });
});

describe('slotPositions', () => {
  it('lists GK first, then each row back to front, for 4-4-2', () => {
    const formation = getFormation('4-4-2') as Formation;
    expect(slotPositions(formation)).toEqual([
      'GK',
      'DEF', 'DEF', 'DEF', 'DEF',
      'MID', 'MID', 'MID', 'MID',
      'FWD', 'FWD',
    ]);
  });

  it('treats every middle row as MID in 4-2-3-1', () => {
    const formation = getFormation('4-2-3-1') as Formation;
    expect(slotPositions(formation)).toEqual([
      'GK',
      'DEF', 'DEF', 'DEF', 'DEF',
      'MID', 'MID', 'MID', 'MID', 'MID',
      'FWD',
    ]);
  });

  it.each(FORMATIONS.map((f) => f.id))('%s has 11 slots matching its position counts', (id) => {
    const formation = getFormation(id) as Formation;
    const slots = slotPositions(formation);
    expect(slots).toHaveLength(11);
    expect(lineupMatchesFormation(slots, formation)).toBe(true);
  });
});

describe('LINEUP_MINIMUMS', () => {
  it('is met by every formation in the catalog', () => {
    for (const formation of FORMATIONS) {
      expect(formation.counts.DEF).toBeGreaterThanOrEqual(LINEUP_MINIMUMS.DEF);
      expect(formation.counts.MID).toBeGreaterThanOrEqual(LINEUP_MINIMUMS.MID);
      expect(formation.counts.FWD).toBeGreaterThanOrEqual(LINEUP_MINIMUMS.FWD);
    }
  });

  it('is frozen', () => {
    expect(Object.isFrozen(LINEUP_MINIMUMS)).toBe(true);
  });
});
