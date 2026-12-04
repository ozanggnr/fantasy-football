import { describe, expect, it } from 'vitest';
import {
  MAX_PLAYERS_PER_CLUB,
  STARTING_BUDGET,
  defaultPrice,
  formatPrice,
  playerPhotoUrl,
  squadCost,
  squadLimitIssue,
} from './squad-limits';

const p = (club: string, price: number) => ({ club, price });

describe('squadCost', () => {
  it('adds up prices', () => {
    expect(squadCost([p('A', 55), p('B', 70)])).toBe(125);
  });

  it('is zero for an empty squad', () => {
    expect(squadCost([])).toBe(0);
  });
});

describe('squadLimitIssue', () => {
  it('accepts a squad within budget and club limit', () => {
    expect(squadLimitIssue([p('A', 100), p('A', 100), p('B', 100)])).toBeNull();
  });

  it('allows exactly the budget', () => {
    expect(squadLimitIssue([p('A', STARTING_BUDGET)])).toBeNull();
  });

  it('flags a squad one tenth over budget', () => {
    expect(squadLimitIssue([p('A', STARTING_BUDGET), p('B', 1)])).toBe('budget_exceeded');
  });

  it('allows exactly the per-club maximum', () => {
    const squad = Array.from({ length: MAX_PLAYERS_PER_CLUB }, () => p('Arsenal', 50));
    expect(squadLimitIssue(squad)).toBeNull();
  });

  it('flags one player too many from a club', () => {
    const squad = Array.from({ length: MAX_PLAYERS_PER_CLUB + 1 }, () => p('Arsenal', 10));
    expect(squadLimitIssue(squad)).toBe('club_limit');
  });

  it('reports the club limit before the budget when both break', () => {
    const squad = Array.from({ length: MAX_PLAYERS_PER_CLUB + 1 }, () => p('Arsenal', STARTING_BUDGET));
    expect(squadLimitIssue(squad)).toBe('club_limit');
  });
});

describe('squadLimitIssue against the squad before the change', () => {
  const overBudget = [p('A', 600), p('B', 600)];

  it('tolerates an over-budget squad when the change does not cost more', () => {
    expect(squadLimitIssue([p('A', 600), p('B', 500)], overBudget)).toBeNull();
    expect(squadLimitIssue(overBudget, overBudget)).toBeNull();
  });

  it('flags a change that makes an over-budget squad cost more', () => {
    expect(squadLimitIssue([p('A', 600), p('B', 700)], overBudget)).toBe('budget_exceeded');
  });

  it('tolerates a club already over the limit when the change adds nobody to it', () => {
    const crowded = Array.from({ length: MAX_PLAYERS_PER_CLUB + 1 }, () => p('Arsenal', 10));
    expect(squadLimitIssue(crowded, crowded)).toBeNull();
  });

  it('flags a change that adds to a club already over the limit', () => {
    const crowded = Array.from({ length: MAX_PLAYERS_PER_CLUB + 1 }, () => p('Arsenal', 10));
    expect(squadLimitIssue([...crowded, p('Arsenal', 10)], crowded)).toBe('club_limit');
  });
});

describe('defaultPrice', () => {
  it('prices attackers above goalkeepers at an ordinary club', () => {
    expect(defaultPrice('FWD', 'Some Club')).toBeGreaterThan(defaultPrice('GK', 'Some Club'));
  });

  it('adds a premium for elite clubs', () => {
    expect(defaultPrice('MID', 'Real Madrid')).toBeGreaterThan(defaultPrice('MID', 'Some Club'));
  });

  it('ignores case and accents in club names', () => {
    expect(defaultPrice('MID', 'real madrid')).toBe(defaultPrice('MID', 'Real Madrid'));
    expect(defaultPrice('MID', 'Bayern München')).toBe(defaultPrice('MID', 'Bayern Munchen'));
  });

  it.each([
    ['Paris Saint-Germain FC', 'MID'],
    ['Club Atlético de Madrid', 'MID'],
    ['FC Internazionale Milano', 'MID'],
    ['FC Bayern München', 'MID'],
  ] as const)('prices %s like its short name, as football-data.org spells it', (club, position) => {
    const short: Record<string, string> = {
      'Paris Saint-Germain FC': 'Paris Saint Germain',
      'Club Atlético de Madrid': 'Atletico Madrid',
      'FC Internazionale Milano': 'Inter',
      'FC Bayern München': 'Bayern Munich',
    };
    expect(defaultPrice(position, club)).toBe(defaultPrice(position, short[club] as string));
  });

  it('makes a squad of all elite players unaffordable', () => {
    const elite = [
      ...Array(2).fill('GK'),
      ...Array(5).fill('DEF'),
      ...Array(5).fill('MID'),
      ...Array(3).fill('FWD'),
    ].map((position) => defaultPrice(position, 'Manchester City'));
    expect(elite.reduce((a, b) => a + b, 0)).toBeGreaterThan(STARTING_BUDGET);
  });

  it('keeps a squad of ordinary players well inside the budget', () => {
    const plain = [
      ...Array(2).fill('GK'),
      ...Array(5).fill('DEF'),
      ...Array(5).fill('MID'),
      ...Array(3).fill('FWD'),
    ].map((position) => defaultPrice(position, 'Some Club'));
    expect(plain.reduce((a, b) => a + b, 0)).toBeLessThan(STARTING_BUDGET);
  });
});

describe('formatPrice', () => {
  it('shows tenths as millions with one decimal', () => {
    expect(formatPrice(75)).toBe('7.5m');
    expect(formatPrice(1000)).toBe('100.0m');
    expect(formatPrice(0)).toBe('0.0m');
  });
});

describe('playerPhotoUrl', () => {
  it('keeps a stored photo', () => {
    expect(playerPhotoUrl('https://x/y.png', 7)).toBe('https://x/y.png');
  });

  it('falls back to the API-Football image for the player id', () => {
    expect(playerPhotoUrl(null, 276)).toBe('https://media.api-sports.io/football/players/276.png');
  });
});
