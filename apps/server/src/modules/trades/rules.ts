import { SQUAD_QUOTA, SQUAD_SIZE, countPositions, squadLimitIssue, type LimitedPlayer, type Position } from '@ffp/shared';

export interface Owned extends LimitedPlayer {
  id: number;
  position: Position;
}

const POSITION_KEYS: readonly Position[] = ['GK', 'DEF', 'MID', 'FWD'];

/**
 * Would this squad still be legal after giving `leaving` away and taking `arriving`?
 * Legal = at most the quota per position, at most 15 players, at most 4 from one club, and within budget.
 * An incomplete squad may therefore take a position it has room for, but never overflow one.
 */
export function swapKeepsSquadValid(squad: readonly Owned[], leaving: readonly Owned[], arriving: readonly Owned[]): boolean {
  const leavingIds = new Set(leaving.map((x) => x.id));
  const after = [...squad.filter((x) => !leavingIds.has(x.id)), ...arriving];
  if (after.length > SQUAD_SIZE) return false;
  const counts = countPositions(after.map((x) => x.position));
  if (!POSITION_KEYS.every((position) => counts[position] <= SQUAD_QUOTA[position])) return false;
  return squadLimitIssue(after, squad) === null;
}

/**
 * Match each departing player to an incoming player of the same position, in order.
 * The result says who takes whose lineup slot; `unmatched` are departing players nobody replaces.
 */
export function pairByPosition(
  departing: readonly Pick<Owned, 'id' | 'position'>[],
  incoming: readonly Pick<Owned, 'id' | 'position'>[],
): { replacements: Map<number, number>; unmatched: number[] } {
  const queues = new Map<Position, number[]>();
  for (const player of incoming) {
    queues.set(player.position, [...(queues.get(player.position) ?? []), player.id]);
  }

  const replacements = new Map<number, number>();
  const unmatched: number[] = [];
  for (const player of departing) {
    const next = queues.get(player.position)?.shift();
    if (next === undefined) unmatched.push(player.id);
    else replacements.set(player.id, next);
  }
  return { replacements, unmatched };
}
