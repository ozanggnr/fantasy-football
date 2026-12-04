import { LINEUP_MINIMUMS, SCORING_RULES, type Position, type ScoringRules } from '@ffp/shared';

/** One player's stats for one fixture, as stored in `player_stats`. */
export interface StatLine {
  minutes: number;
  goals: number;
  assists: number;
  cleanSheet: boolean;
  saves: number;
  penaltiesSaved: number;
  penaltiesMissed: number;
  yellowCards: number;
  redCards: number;
  ownGoals: number;
  goalsConceded: number;
  /** Admin override: replaces the computed points for this fixture. */
  overridePoints: number | null;
}

export interface ScoringPlayer {
  id: number;
  name: string;
  position: Position;
  /** One line per fixture the player has in the matchday. Empty = no stats at all. */
  stats: readonly StatLine[];
}

export interface LineupInput {
  /** The eleven, in any order. */
  starters: readonly ScoringPlayer[];
  /** Four players in auto-substitution priority order. */
  bench: readonly ScoringPlayer[];
  captainId: number;
  viceId: number;
}

export interface ScoreItem {
  label: string;
  points: number;
}

export interface PlayerPoints {
  points: number;
  items: ScoreItem[];
  overridden: boolean;
}

export type PlayerRole = 'starter' | 'sub_in' | 'sub_out' | 'bench';

export interface PlayerScore {
  playerId: number;
  name: string;
  position: Position;
  role: PlayerRole;
  played: boolean;
  /** What the player earned. */
  basePoints: number;
  multiplier: number;
  /** What counts towards the manager total: zero for the bench and for substituted-out players. */
  points: number;
  items: ScoreItem[];
  overridden: boolean;
}

export interface LineupScore {
  total: number;
  players: PlayerScore[];
  substitutions: Array<{ outId: number; inId: number }>;
  /** Who got the captain multiplier: the captain, the vice-captain, or nobody. */
  captainId: number | null;
}

type Outfield = keyof typeof LINEUP_MINIMUMS;

const OUTFIELD: readonly Outfield[] = ['DEF', 'MID', 'FWD'];

/** A player counts as having played with any minutes, or when an admin set his points by hand. */
export function hasPlayed(stats: readonly StatLine[]): boolean {
  return stats.some((line) => line.minutes > 0 || line.overridePoints !== null);
}

function lineItems(position: Position, line: StatLine, rules: ScoringRules): Array<[string, number]> {
  if (line.minutes <= 0) return [];
  const appearance = line.minutes >= rules.appearance.fullMinutes ? rules.appearance.full : rules.appearance.short;
  const cleanSheet = line.cleanSheet && line.minutes >= rules.cleanSheetMinMinutes ? rules.cleanSheet[position] : 0;
  return [
    ['Minutes played', appearance],
    ['Goals', line.goals * rules.goal[position]],
    ['Assists', line.assists * rules.assist],
    ['Clean sheet', cleanSheet],
    ['Saves', Math.floor(line.saves / rules.savesPerPoint)],
    ['Penalties saved', line.penaltiesSaved * rules.penaltySaved],
    ['Penalties missed', line.penaltiesMissed * rules.penaltyMissed],
    ['Yellow cards', line.yellowCards * rules.yellowCard],
    ['Red cards', line.redCards * rules.redCard],
    ['Own goals', line.ownGoals * rules.ownGoal],
    ['Goals conceded', Math.floor(line.goalsConceded / rules.goalsConcededPerStep) * rules.goalsConcededPenalty[position]],
  ];
}

/** Points for one player across all his fixtures in a matchday, itemised. */
export function playerPoints(
  position: Position,
  stats: readonly StatLine[],
  rules: ScoringRules = SCORING_RULES,
): PlayerPoints {
  const totals = new Map<string, number>();
  let overridden = false;
  for (const line of stats) {
    const entries: Array<[string, number]> =
      line.overridePoints === null ? lineItems(position, line, rules) : [['Admin override', line.overridePoints]];
    if (line.overridePoints !== null) overridden = true;
    for (const [label, points] of entries) totals.set(label, (totals.get(label) ?? 0) + points);
  }
  const items = [...totals].filter(([, points]) => points !== 0).map(([label, points]) => ({ label, points }));
  return { points: items.reduce((sum, item) => sum + item.points, 0), items, overridden };
}

function countOutfield(players: readonly ScoringPlayer[]): Record<Outfield, number> {
  const counts: Record<Outfield, number> = { DEF: 0, MID: 0, FWD: 0 };
  for (const { position } of players) if (position !== 'GK') counts[position] += 1;
  return counts;
}

/** A goalkeeper is replaced by a goalkeeper only, and an outfield player never leaves the shape below the minimums. */
function canReplace(out: ScoringPlayer, incoming: ScoringPlayer, counts: Readonly<Record<Outfield, number>>): boolean {
  if ((out.position === 'GK') !== (incoming.position === 'GK')) return false;
  if (out.position === 'GK') return true;
  const after = { ...counts, [out.position]: counts[out.position as Outfield] - 1 };
  after[incoming.position as Outfield] += 1;
  return OUTFIELD.every((position) => after[position] >= LINEUP_MINIMUMS[position]);
}

interface Substitution {
  outId: number;
  inId: number;
}

/** Starters who did not play take the first bench player (in priority order) who played and fits. */
function autoSubstitute(input: LineupInput): Substitution[] {
  const counts = countOutfield(input.starters);
  const used = new Set<number>();
  const made: Substitution[] = [];
  for (const starter of input.starters) {
    if (hasPlayed(starter.stats)) continue;
    const incoming = input.bench.find(
      (candidate) => !used.has(candidate.id) && hasPlayed(candidate.stats) && canReplace(starter, candidate, counts),
    );
    if (!incoming) continue;
    used.add(incoming.id);
    made.push({ outId: starter.id, inId: incoming.id });
    if (starter.position !== 'GK') {
      counts[starter.position] -= 1;
      counts[incoming.position as Outfield] += 1;
    }
  }
  return made;
}

/** Captain if he played, else the vice-captain if he did, else nobody. */
function multiplierHolder(input: LineupInput): number | null {
  const byId = new Map(input.starters.map((p) => [p.id, p]));
  for (const id of [input.captainId, input.viceId]) {
    const candidate = byId.get(id);
    if (candidate && hasPlayed(candidate.stats)) return id;
  }
  return null;
}

/**
 * Score one manager's lineup for a matchday: points per player, automatic substitutions for starters
 * who did not play, and the captain multiplier. Pure: no I/O, inputs are not modified.
 */
export function scoreLineup(input: LineupInput, rules: ScoringRules = SCORING_RULES): LineupScore {
  const substitutions = autoSubstitute(input);
  const subbedOut = new Set(substitutions.map((s) => s.outId));
  const subbedIn = new Set(substitutions.map((s) => s.inId));
  const holder = multiplierHolder(input);

  const score = (player: ScoringPlayer, role: PlayerRole): PlayerScore => {
    const earned = playerPoints(player.position, player.stats, rules);
    const counted = role === 'starter' || role === 'sub_in';
    const multiplier = player.id === holder ? rules.captainMultiplier : 1;
    return {
      playerId: player.id,
      name: player.name,
      position: player.position,
      role,
      played: hasPlayed(player.stats),
      basePoints: earned.points,
      multiplier,
      points: counted ? earned.points * multiplier : 0,
      items: earned.items,
      overridden: earned.overridden,
    };
  };

  const players = [
    ...input.starters.map((p) => score(p, subbedOut.has(p.id) ? 'sub_out' : 'starter')),
    ...input.bench.map((p) => score(p, subbedIn.has(p.id) ? 'sub_in' : 'bench')),
  ];
  return {
    total: players.reduce((sum, p) => sum + p.points, 0),
    players,
    substitutions,
    captainId: holder,
  };
}
