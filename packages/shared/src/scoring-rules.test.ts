import { describe, expect, it } from 'vitest';
import { SCORING_RULES } from './scoring-rules';
import { POSITIONS } from './positions';

describe('SCORING_RULES', () => {
  it('rewards goals more for defensive positions', () => {
    const { goal } = SCORING_RULES;
    expect(goal.GK).toBeGreaterThanOrEqual(goal.DEF);
    expect(goal.DEF).toBeGreaterThan(goal.MID);
    expect(goal.MID).toBeGreaterThan(goal.FWD);
  });

  it('defines a value for every position in per-position tables', () => {
    for (const position of POSITIONS) {
      expect(SCORING_RULES.goal[position]).toBeTypeOf('number');
      expect(SCORING_RULES.cleanSheet[position]).toBeTypeOf('number');
      expect(SCORING_RULES.goalsConcededPenalty[position]).toBeTypeOf('number');
    }
  });

  it('keeps penalties negative', () => {
    const r = SCORING_RULES;
    for (const value of [r.penaltyMissed, r.yellowCard, r.redCard, r.ownGoal, r.goalsConcededPenalty.GK]) {
      expect(value).toBeLessThan(0);
    }
  });

  it('doubles captain points', () => {
    expect(SCORING_RULES.captainMultiplier).toBe(2);
  });

  it('is frozen at runtime', () => {
    expect(Object.isFrozen(SCORING_RULES)).toBe(true);
    expect(Object.isFrozen(SCORING_RULES.goal)).toBe(true);
  });
});
