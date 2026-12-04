import { describe, expect, it } from 'vitest';
import { FORMATIONS, getFormation, slotPositions, type Position } from '@ffp/shared';
import {
  autoLineup,
  canSwap,
  changeFormation,
  lineupIssue,
  setCaptain,
  setVice,
  swapSlots,
  toPayload,
  type EditPlayer,
  type LineupDraft,
} from './lineup-edit';

/** GK 1-2, DEF 3-7, MID 8-12, FWD 13-15. */
const SQUAD: EditPlayer[] = [
  ...[1, 2].map((id) => ({ id, position: 'GK' as const })),
  ...[3, 4, 5, 6, 7].map((id) => ({ id, position: 'DEF' as const })),
  ...[8, 9, 10, 11, 12].map((id) => ({ id, position: 'MID' as const })),
  ...[13, 14, 15].map((id) => ({ id, position: 'FWD' as const })),
];

const positionOf = (id: number): Position => SQUAD.find((p) => p.id === id)?.position as Position;

const pitch = (index: number) => ({ zone: 'pitch' as const, index });
const bench = (index: number) => ({ zone: 'bench' as const, index });

describe('autoLineup', () => {
  it('fills every slot of the formation with players of the right position', () => {
    const draft = autoLineup(SQUAD, '4-3-3');
    const expected = slotPositions(getFormation('4-3-3')!);
    expect(draft.starters.map(positionOf)).toEqual(expected);
    expect(draft.bench).toHaveLength(4);
    expect(new Set([...draft.starters, ...draft.bench]).size).toBe(15);
  });

  it('produces a valid lineup for every formation in the catalog', () => {
    for (const formation of FORMATIONS) {
      expect(lineupIssue(autoLineup(SQUAD, formation.id), SQUAD)).toBeNull();
    }
  });

  it('names a starter captain and a different starter vice-captain', () => {
    const draft = autoLineup(SQUAD, '4-4-2');
    expect(draft.starters).toContain(draft.captainId);
    expect(draft.starters).toContain(draft.viceId);
    expect(draft.captainId).not.toBe(draft.viceId);
  });
});

describe('changeFormation', () => {
  it('re-slots the same players into the new shape and sends the extras to the bench', () => {
    const from = autoLineup(SQUAD, '4-4-2');
    const to = changeFormation(from, SQUAD, '3-5-2');
    expect(to.formation).toBe('3-5-2');
    expect(to.starters.map(positionOf)).toEqual(slotPositions(getFormation('3-5-2')!));
    expect(lineupIssue(to, SQUAD)).toBeNull();
  });

  it('keeps all fifteen players and keeps the goalkeeper in goal', () => {
    const from = autoLineup(SQUAD, '4-4-2');
    const to = changeFormation(from, SQUAD, '4-3-3');
    expect(to.starters[0]).toBe(from.starters[0]);
    expect(new Set([...to.starters, ...to.bench]).size).toBe(15);
  });

  it('repairs captain and vice when they are moved to the bench', () => {
    const from = setCaptain(autoLineup(SQUAD, '4-4-2'), 14); // a forward
    const to = changeFormation(from, SQUAD, '5-4-1'); // one forward only
    expect(to.starters).toContain(to.captainId);
    expect(to.starters).toContain(to.viceId);
    expect(to.captainId).not.toBe(to.viceId);
  });

  it('ignores an unknown formation', () => {
    const from = autoLineup(SQUAD, '4-4-2');
    expect(changeFormation(from, SQUAD, 'nonsense')).toBe(from);
  });
});

describe('canSwap', () => {
  const draft = autoLineup(SQUAD, '4-4-2');

  it('allows a starter and a bench player of the same position', () => {
    const benchDef = draft.bench.findIndex((id) => positionOf(id) === 'DEF');
    const pitchDef = draft.starters.findIndex((id) => positionOf(id) === 'DEF');
    expect(canSwap(draft, SQUAD, pitch(pitchDef), bench(benchDef))).toBe(true);
  });

  it('refuses a starter and a bench player of different positions', () => {
    const benchDef = draft.bench.findIndex((id) => positionOf(id) === 'DEF');
    const pitchMid = draft.starters.findIndex((id) => positionOf(id) === 'MID');
    expect(canSwap(draft, SQUAD, pitch(pitchMid), bench(benchDef))).toBe(false);
  });

  it('always allows reordering the bench', () => {
    expect(canSwap(draft, SQUAD, bench(0), bench(3))).toBe(true);
  });

  it('allows two starters of the same position and refuses different ones', () => {
    const [first, second] = draft.starters.flatMap((id, index) => (positionOf(id) === 'MID' ? [index] : []));
    expect(canSwap(draft, SQUAD, pitch(first as number), pitch(second as number))).toBe(true);
    expect(canSwap(draft, SQUAD, pitch(0), pitch(first as number))).toBe(false);
  });

  it('refuses a slot with itself and slots that do not exist', () => {
    expect(canSwap(draft, SQUAD, pitch(1), pitch(1))).toBe(false);
    expect(canSwap(draft, SQUAD, pitch(11), bench(0))).toBe(false);
    expect(canSwap(draft, SQUAD, bench(4), bench(0))).toBe(false);
  });
});

describe('swapSlots', () => {
  it('exchanges a starter with a bench player of his position', () => {
    const draft = autoLineup(SQUAD, '4-4-2');
    const benchIndex = draft.bench.findIndex((id) => positionOf(id) === 'MID');
    const pitchIndex = draft.starters.findIndex((id) => positionOf(id) === 'MID');
    const outId = draft.starters[pitchIndex] as number;
    const inId = draft.bench[benchIndex] as number;

    const next = swapSlots(draft, SQUAD, pitch(pitchIndex), bench(benchIndex));

    expect(next.starters[pitchIndex]).toBe(inId);
    expect(next.bench[benchIndex]).toBe(outId);
    expect(lineupIssue(next, SQUAD)).toBeNull();
  });

  it('hands the captain armband to the player who takes the captain place', () => {
    const draft = setCaptain(autoLineup(SQUAD, '4-4-2'), 13);
    const pitchIndex = draft.starters.indexOf(13);
    const benchIndex = draft.bench.findIndex((id) => positionOf(id) === 'FWD');
    const incoming = draft.bench[benchIndex] as number;

    const next = swapSlots(draft, SQUAD, pitch(pitchIndex), bench(benchIndex));

    expect(next.captainId).toBe(incoming);
    expect(lineupIssue(next, SQUAD)).toBeNull();
  });

  it('keeps the captain when two starters trade places', () => {
    const draft = autoLineup(SQUAD, '4-4-2');
    const mids = draft.starters.flatMap((id, index) => (positionOf(id) === 'MID' ? [index] : []));
    const captain = draft.captainId;
    const next = swapSlots(draft, SQUAD, pitch(mids[0] as number), pitch(mids[1] as number));
    expect(next.captainId).toBe(captain);
  });

  it('reorders the bench', () => {
    const draft = autoLineup(SQUAD, '4-4-2');
    const next = swapSlots(draft, SQUAD, bench(0), bench(2));
    expect(next.bench[0]).toBe(draft.bench[2]);
    expect(next.bench[2]).toBe(draft.bench[0]);
  });

  it('returns the same draft for a swap that is not allowed', () => {
    const draft = autoLineup(SQUAD, '4-4-2');
    expect(swapSlots(draft, SQUAD, pitch(0), pitch(1))).toBe(draft);
  });

  it('does not change its input', () => {
    const draft = autoLineup(SQUAD, '4-4-2');
    const snapshot = JSON.stringify(draft);
    swapSlots(draft, SQUAD, bench(0), bench(1));
    expect(JSON.stringify(draft)).toBe(snapshot);
  });
});

describe('captain and vice-captain', () => {
  it('moves the captaincy to another starter', () => {
    const draft = autoLineup(SQUAD, '4-4-2');
    const other = draft.starters.find((id) => id !== draft.captainId && id !== draft.viceId) as number;
    expect(setCaptain(draft, other).captainId).toBe(other);
  });

  it('swaps the two roles when the vice-captain is made captain', () => {
    const draft = autoLineup(SQUAD, '4-4-2');
    const next = setCaptain(draft, draft.viceId);
    expect(next.captainId).toBe(draft.viceId);
    expect(next.viceId).toBe(draft.captainId);
  });

  it('swaps the two roles when the captain is made vice-captain', () => {
    const draft = autoLineup(SQUAD, '4-4-2');
    const next = setVice(draft, draft.captainId);
    expect(next.viceId).toBe(draft.captainId);
    expect(next.captainId).toBe(draft.viceId);
  });

  it('ignores a player who is not in the starting eleven', () => {
    const draft = autoLineup(SQUAD, '4-4-2');
    const benched = draft.bench[0] as number;
    expect(setCaptain(draft, benched)).toBe(draft);
    expect(setVice(draft, benched)).toBe(draft);
  });
});

describe('lineupIssue', () => {
  const valid = autoLineup(SQUAD, '4-4-2');

  it('accepts a valid lineup', () => {
    expect(lineupIssue(valid, SQUAD)).toBeNull();
  });

  it('flags a captain who is also vice-captain', () => {
    const broken: LineupDraft = { ...valid, viceId: valid.captainId };
    expect(lineupIssue(broken, SQUAD)).toMatch(/captain/i);
  });

  it('flags a shape that does not match the formation', () => {
    const broken: LineupDraft = { ...valid, formation: '4-3-3' };
    expect(lineupIssue(broken, SQUAD)).toMatch(/formation/i);
  });

  it('flags a squad that is not complete', () => {
    expect(lineupIssue(valid, SQUAD.slice(0, 14))).toMatch(/15/);
  });
});

describe('toPayload', () => {
  it('builds the body the lineup endpoint expects', () => {
    const draft = autoLineup(SQUAD, '4-4-2');
    expect(toPayload(draft, true)).toEqual({
      formation: '4-4-2',
      starters: draft.starters,
      bench: draft.bench,
      captainId: draft.captainId,
      viceId: draft.viceId,
      confirm: true,
    });
    expect(toPayload(draft, false).confirm).toBe(false);
  });
});
