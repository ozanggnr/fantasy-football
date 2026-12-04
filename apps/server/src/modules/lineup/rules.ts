import { BENCH_SIZE, SQUAD_SIZE, STARTERS_COUNT, getFormation, slotPositions, type Position } from '@ffp/shared';

export interface LineupCandidate {
  formation: string;
  /** Pitch-slot order: GK first, then each formation row back to front. */
  starters: readonly number[];
  /** Auto-sub priority order. */
  bench: readonly number[];
  captainId: number;
  viceId: number;
}

export type LineupIssueCode =
  | 'squad_incomplete'
  | 'duplicate_player'
  | 'player_not_in_squad'
  | 'formation_mismatch'
  | 'captain_invalid'
  | 'vice_invalid';

export interface LineupIssue {
  code: LineupIssueCode;
  message: string;
}

const issue = (code: LineupIssueCode, message: string): LineupIssue => ({ code, message });

/**
 * First rule a proposed lineup breaks, or null when it is valid.
 * `squad` maps each owned player id to their position. Pure: no I/O, no clock.
 */
export function validateLineup(candidate: LineupCandidate, squad: ReadonlyMap<number, Position>): LineupIssue | null {
  if (squad.size !== SQUAD_SIZE) {
    return issue('squad_incomplete', `Pick all ${SQUAD_SIZE} players before setting a lineup`);
  }

  const everyone = [...candidate.starters, ...candidate.bench];
  if (candidate.starters.length !== STARTERS_COUNT || candidate.bench.length !== BENCH_SIZE) {
    return issue('formation_mismatch', `A lineup is ${STARTERS_COUNT} starters and ${BENCH_SIZE} on the bench`);
  }
  if (new Set(everyone).size !== everyone.length) {
    return issue('duplicate_player', 'A player can only appear once in the lineup');
  }
  if (everyone.some((id) => !squad.has(id))) {
    return issue('player_not_in_squad', 'Every lineup player must be in your squad');
  }

  return validateShape(candidate, squad);
}

function validateShape(candidate: LineupCandidate, squad: ReadonlyMap<number, Position>): LineupIssue | null {
  const formation = getFormation(candidate.formation);
  if (!formation) return issue('formation_mismatch', `Unknown formation ${candidate.formation}`);

  const expected = slotPositions(formation);
  for (const [index, playerId] of candidate.starters.entries()) {
    if (squad.get(playerId) !== expected[index]) {
      return issue('formation_mismatch', `Slot ${index + 1} in ${formation.id} must be a ${expected[index]}`);
    }
  }

  if (!candidate.starters.includes(candidate.captainId)) {
    return issue('captain_invalid', 'The captain must be one of the starting 11');
  }
  if (!candidate.starters.includes(candidate.viceId) || candidate.viceId === candidate.captainId) {
    return issue('vice_invalid', 'The vice-captain must be a different starter than the captain');
  }
  return null;
}
