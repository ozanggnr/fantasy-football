import { SQUAD_QUOTA, STARTERS_COUNT } from './league-rules';
import type { OutfieldPosition, Position, PositionCounts } from './positions';

/**
 * A formation is described by its outfield rows, back to front.
 * First row = DEF, last row = FWD, every row in between = MID.
 * So 4-2-3-1 and 4-5-1 need the same players (4/5/1) but render differently on the pitch.
 */
export interface Formation {
  readonly id: string;
  readonly name: string;
  readonly rows: readonly number[];
  readonly counts: PositionCounts;
}

const CATALOG: ReadonlyArray<readonly [id: string, name: string]> = [
  ['4-4-2', 'Classic'],
  ['4-4-1-1', 'Second striker'],
  ['4-1-2-1-2', 'Diamond'],
  ['4-2-2-2', 'Box'],
  ['4-3-3', 'Attack'],
  ['4-2-3-1', 'Modern'],
  ['4-1-4-1', 'Holding'],
  ['4-3-2-1', 'Christmas tree'],
  ['4-5-1', 'Compact'],
  ['3-5-2', 'Wing-backs'],
  ['3-4-1-2', 'Narrow three'],
  ['3-1-4-2', 'Anchor three'],
  ['3-4-3', 'All-out'],
  ['5-3-2', 'Five at the back'],
  ['5-2-3', 'Counter'],
  ['5-4-1', 'Park the bus'],
];

export function parseFormationRows(id: string): number[] {
  return id.split('-').map((part) => Number.parseInt(part, 10));
}

export function rowsToCounts(rows: readonly number[]): PositionCounts {
  const last = rows.length - 1;
  const mid = rows.slice(1, last).reduce((sum, n) => sum + n, 0);
  return Object.freeze({ GK: 1, DEF: rows[0] ?? 0, MID: mid, FWD: rows[last] ?? 0 });
}

/** Position label for each outfield row, back to front. */
export function rowPositions(rows: readonly number[]): OutfieldPosition[] {
  const last = rows.length - 1;
  return rows.map((_, i) => (i === 0 ? 'DEF' : i === last ? 'FWD' : 'MID'));
}

/**
 * Position each of the 11 pitch slots must hold: GK first, then each row back to front.
 * Lineup starters are stored and validated in this order.
 */
export function slotPositions(formation: Formation): Position[] {
  const labels = rowPositions(formation.rows);
  return ['GK', ...formation.rows.flatMap((size, row) => Array<Position>(size).fill(labels[row] as Position))];
}

function buildFormation([id, name]: readonly [string, string]): Formation {
  const rows = Object.freeze(parseFormationRows(id));
  return Object.freeze({ id, name, rows, counts: rowsToCounts(rows) });
}

export const FORMATIONS: readonly Formation[] = Object.freeze(CATALOG.map(buildFormation));

export type FormationId = string;

export const DEFAULT_FORMATION_ID: FormationId = '4-4-2';

const BY_ID: ReadonlyMap<string, Formation> = new Map(FORMATIONS.map((f) => [f.id, f]));

export function getFormation(id: string): Formation | undefined {
  return BY_ID.get(id);
}

export function isFormationId(value: string): boolean {
  return BY_ID.has(value);
}

export function formationFitsSquad(formation: Formation, quota: PositionCounts = SQUAD_QUOTA): boolean {
  const { counts } = formation;
  return counts.GK <= quota.GK && counts.DEF <= quota.DEF && counts.MID <= quota.MID && counts.FWD <= quota.FWD;
}

export function countPositions(positions: readonly Position[]): PositionCounts {
  return positions.reduce<PositionCounts>(
    (acc, p) => ({ ...acc, [p]: acc[p] + 1 }),
    { GK: 0, DEF: 0, MID: 0, FWD: 0 },
  );
}

/** True when the starters' positions exactly match the formation counts. */
export function lineupMatchesFormation(starterPositions: readonly Position[], formation: Formation): boolean {
  if (starterPositions.length !== STARTERS_COUNT) return false;
  const actual = countPositions(starterPositions);
  const expected = formation.counts;
  return (
    actual.GK === expected.GK && actual.DEF === expected.DEF && actual.MID === expected.MID && actual.FWD === expected.FWD
  );
}
