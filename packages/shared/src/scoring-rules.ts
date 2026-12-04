import type { Position } from './positions';

type PerPosition = Readonly<Record<Position, number>>;

export interface ScoringRules {
  readonly appearance: Readonly<{ short: number; full: number; fullMinutes: number }>;
  readonly goal: PerPosition;
  readonly assist: number;
  readonly cleanSheet: PerPosition;
  readonly cleanSheetMinMinutes: number;
  readonly savesPerPoint: number;
  readonly penaltySaved: number;
  readonly penaltyMissed: number;
  readonly yellowCard: number;
  readonly redCard: number;
  readonly ownGoal: number;
  readonly goalsConcededPerStep: number;
  readonly goalsConcededPenalty: PerPosition;
  readonly captainMultiplier: number;
}

const freezePer = (values: Record<Position, number>): PerPosition => Object.freeze({ ...values });

/**
 * Single source of every scoring value. Engine (apps/server/src/modules/scoring/engine.ts) reads only from here.
 * Change a number here, re-run scoring for open matchdays, done.
 */
export const SCORING_RULES: ScoringRules = Object.freeze({
  /** 1–59 minutes = short, 60+ = full. 0 minutes = no points. */
  appearance: Object.freeze({ short: 1, full: 2, fullMinutes: 60 }),
  goal: freezePer({ GK: 6, DEF: 6, MID: 5, FWD: 4 }),
  assist: 3,
  cleanSheet: freezePer({ GK: 4, DEF: 4, MID: 1, FWD: 0 }),
  cleanSheetMinMinutes: 60,
  /** +1 for every 3 saves. */
  savesPerPoint: 3,
  penaltySaved: 5,
  penaltyMissed: -2,
  yellowCard: -1,
  redCard: -3,
  ownGoal: -2,
  /** -1 for every 2 goals conceded while on the pitch (GK/DEF only). */
  goalsConcededPerStep: 2,
  goalsConcededPenalty: freezePer({ GK: -1, DEF: -1, MID: 0, FWD: 0 }),
  captainMultiplier: 2,
});
