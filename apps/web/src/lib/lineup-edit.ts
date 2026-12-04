import {
  BENCH_SIZE,
  DEFAULT_FORMATION_ID,
  SQUAD_SIZE,
  STARTERS_COUNT,
  getFormation,
  slotPositions,
  type Formation,
  type Position,
  type SaveLineupInput,
} from '@ffp/shared';

/** Everything the editor needs to know about a player. */
export interface EditPlayer {
  id: number;
  position: Position;
}

/** A lineup being edited. `starters` are in pitch-slot order (GK first, then rows back to front). */
export interface LineupDraft {
  formation: string;
  starters: number[];
  /** Auto-substitution priority order. */
  bench: number[];
  captainId: number;
  viceId: number;
}

export interface Slot {
  zone: 'pitch' | 'bench';
  index: number;
}

const positionMap = (squad: readonly EditPlayer[]): Map<number, Position> => new Map(squad.map((p) => [p.id, p.position]));

const idAt = (draft: LineupDraft, slot: Slot): number | undefined =>
  (slot.zone === 'pitch' ? draft.starters : draft.bench)[slot.index];

function groupByPosition(ids: readonly number[], positions: ReadonlyMap<number, Position>): Record<Position, number[]> {
  const groups: Record<Position, number[]> = { GK: [], DEF: [], MID: [], FWD: [] };
  for (const id of ids) {
    const position = positions.get(id);
    if (position) groups[position].push(id);
  }
  return groups;
}

/** Fill each pitch slot with the next unused player of its position, in the order given. */
function fillSlots(formation: Formation, ordered: readonly number[], positions: ReadonlyMap<number, Position>): number[] {
  const groups = groupByPosition(ordered, positions);
  const used: Record<Position, number> = { GK: 0, DEF: 0, MID: 0, FWD: 0 };
  return slotPositions(formation).flatMap((position) => {
    const id = groups[position][used[position]];
    used[position] += 1;
    return id === undefined ? [] : [id];
  });
}

/** Captain and vice must be two different starters. Replace whichever is not. */
function repairLeaders(draft: LineupDraft): LineupDraft {
  const { starters } = draft;
  const lastStarterExcept = (excluded: number): number =>
    [...starters].reverse().find((id) => id !== excluded) ?? (starters[0] as number);

  const captainId = starters.includes(draft.captainId)
    ? draft.captainId
    : lastStarterExcept(starters.includes(draft.viceId) ? draft.viceId : -1);
  const viceId = starters.includes(draft.viceId) && draft.viceId !== captainId ? draft.viceId : lastStarterExcept(captainId);
  return captainId === draft.captainId && viceId === draft.viceId ? draft : { ...draft, captainId, viceId };
}

/** A sensible starting lineup for a complete squad: the first players of each position, captain up front. */
export function autoLineup(squad: readonly EditPlayer[], formationId: string = DEFAULT_FORMATION_ID): LineupDraft {
  const formation = getFormation(formationId) ?? (getFormation(DEFAULT_FORMATION_ID) as Formation);
  const positions = positionMap(squad);
  const starters = fillSlots(formation, squad.map((p) => p.id), positions);
  const bench = squad.map((p) => p.id).filter((id) => !starters.includes(id)).slice(0, BENCH_SIZE);
  const last = starters.length - 1;
  return {
    formation: formation.id,
    starters,
    bench,
    captainId: starters[last] as number,
    viceId: starters[last - 1] as number,
  };
}

/**
 * Move to another formation. Players who still fit keep their place; the rest of the eleven goes to the
 * end of the bench. Unknown formations leave the draft as it is.
 */
export function changeFormation(draft: LineupDraft, squad: readonly EditPlayer[], formationId: string): LineupDraft {
  const formation = getFormation(formationId);
  if (!formation) return draft;
  if (formation.id === draft.formation) return draft;

  const positions = positionMap(squad);
  const starters = fillSlots(formation, [...draft.starters, ...draft.bench], positions);
  const bench = [...draft.bench, ...draft.starters].filter((id) => !starters.includes(id));
  return repairLeaders({ ...draft, formation: formation.id, starters, bench });
}

/** Two slots can trade players when the pitch keeps its shape: same position unless both are on the bench. */
export function canSwap(draft: LineupDraft, squad: readonly EditPlayer[], a: Slot, b: Slot): boolean {
  if (a.zone === b.zone && a.index === b.index) return false;
  const first = idAt(draft, a);
  const second = idAt(draft, b);
  if (first === undefined || second === undefined) return false;
  if (a.zone === 'bench' && b.zone === 'bench') return true;
  const positions = positionMap(squad);
  const position = positions.get(first);
  return position !== undefined && position === positions.get(second);
}

/**
 * Trade the players in two slots. A starter who goes to the bench passes the captain or vice-captain role
 * to the player who replaces him. Returns the same draft when the swap is not allowed.
 */
export function swapSlots(draft: LineupDraft, squad: readonly EditPlayer[], a: Slot, b: Slot): LineupDraft {
  if (!canSwap(draft, squad, a, b)) return draft;
  const first = idAt(draft, a) as number;
  const second = idAt(draft, b) as number;
  const starters = [...draft.starters];
  const bench = [...draft.bench];
  const write = (slot: Slot, id: number): void => {
    (slot.zone === 'pitch' ? starters : bench)[slot.index] = id;
  };
  write(a, second);
  write(b, first);

  let { captainId, viceId } = draft;
  if (a.zone !== b.zone) {
    const leaving = a.zone === 'pitch' ? first : second;
    const arriving = a.zone === 'pitch' ? second : first;
    if (captainId === leaving) captainId = arriving;
    if (viceId === leaving) viceId = arriving;
  }
  return { ...draft, starters, bench, captainId, viceId };
}

export function setCaptain(draft: LineupDraft, playerId: number): LineupDraft {
  if (!draft.starters.includes(playerId) || playerId === draft.captainId) return draft;
  return playerId === draft.viceId
    ? { ...draft, captainId: playerId, viceId: draft.captainId }
    : { ...draft, captainId: playerId };
}

export function setVice(draft: LineupDraft, playerId: number): LineupDraft {
  if (!draft.starters.includes(playerId) || playerId === draft.viceId) return draft;
  return playerId === draft.captainId
    ? { ...draft, viceId: playerId, captainId: draft.viceId }
    : { ...draft, viceId: playerId };
}

/** Why this lineup cannot be saved yet, in words for the manager; null when it is fine. */
export function lineupIssue(draft: LineupDraft, squad: readonly EditPlayer[]): string | null {
  if (squad.length !== SQUAD_SIZE) return `Build your squad to ${SQUAD_SIZE} players first.`;
  const formation = getFormation(draft.formation);
  if (!formation) return 'Pick a formation.';
  if (draft.starters.length !== STARTERS_COUNT || draft.bench.length !== BENCH_SIZE) {
    return `Pick ${STARTERS_COUNT} starters and ${BENCH_SIZE} substitutes.`;
  }

  const positions = positionMap(squad);
  const everyone = [...draft.starters, ...draft.bench];
  if (new Set(everyone).size !== everyone.length || everyone.some((id) => !positions.has(id))) {
    return 'Each player of your squad can appear only once.';
  }
  const shape = slotPositions(formation);
  if (draft.starters.some((id, slot) => positions.get(id) !== shape[slot])) {
    return `The starters do not fit the ${formation.id} formation.`;
  }
  if (!draft.starters.includes(draft.captainId)) return 'The captain must be a starter.';
  if (draft.viceId === draft.captainId) return 'Captain and vice-captain must be different players.';
  if (!draft.starters.includes(draft.viceId)) return 'The vice-captain must be a starter.';
  return null;
}

export function toPayload(draft: LineupDraft, confirm: boolean): SaveLineupInput {
  return {
    formation: draft.formation,
    starters: [...draft.starters],
    bench: [...draft.bench],
    captainId: draft.captainId,
    viceId: draft.viceId,
    confirm,
  };
}

/** Turn what the API returned into an editable draft. */
export function fromView(view: {
  formation: string;
  starters: ReadonlyArray<{ id: number }>;
  bench: ReadonlyArray<{ id: number }>;
  captainId: number;
  viceId: number;
}): LineupDraft {
  return {
    formation: view.formation,
    starters: view.starters.map((p) => p.id),
    bench: view.bench.map((p) => p.id),
    captainId: view.captainId,
    viceId: view.viceId,
  };
}
