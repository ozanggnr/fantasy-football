export const POSITIONS = ['GK', 'DEF', 'MID', 'FWD'] as const;

export type Position = (typeof POSITIONS)[number];

export type OutfieldPosition = Exclude<Position, 'GK'>;

export type PositionCounts = Readonly<Record<Position, number>>;
