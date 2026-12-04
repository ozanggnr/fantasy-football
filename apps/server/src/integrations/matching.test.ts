import { describe, expect, it } from 'vitest';
import { clubTokens, matchPlayer, sameClub, type LocalPlayer } from './matching';

const local = (id: number, name: string, club: string): LocalPlayer => ({ id, apiId: -id, name, club });

describe('sameClub', () => {
  it.each([
    ['Club Brugge KV', 'Club Brugge'],
    ['FC Bayern München', 'Bayern Munich'],
    ['Club Atlético de Madrid', 'Atletico Madrid'],
    ['Paris Saint-Germain FC', 'Paris Saint Germain'],
    ['Sporting Clube de Portugal', 'Sporting CP'],
    ['FC Internazionale Milano', 'Inter'],
  ])('treats %s and %s as one club', (a, b) => {
    expect(sameClub(a, b)).toBe(true);
  });

  it.each([
    ['Real Madrid CF', 'Atletico Madrid'],
    ['Manchester City FC', 'Manchester United FC'],
    ['', 'Club Brugge'],
  ])('keeps %s and %s apart', (a, b) => {
    expect(sameClub(a, b)).toBe(false);
  });
});

describe('clubTokens', () => {
  it('drops noise words and accents', () => {
    expect(clubTokens('FC Bayern München')).toEqual(['bayern', 'munich']);
  });
});

describe('matchPlayer', () => {
  const squad = [
    local(1, 'Rory Gaffney', 'Shamrock Rovers'),
    local(2, 'Virgil van Dijk', 'Liverpool FC'),
    local(3, 'Mohamed Salah', 'Liverpool FC'),
    local(4, 'Ibrahima Konate', 'Liverpool FC'),
    local(5, 'Ibrahima Konaté', 'Elsewhere United'),
  ];

  it('matches an abbreviated first name inside the same club', () => {
    expect(matchPlayer({ name: 'R. Gaffney', club: 'Shamrock Rovers' }, squad)?.id).toBe(1);
  });

  it('matches compound surnames and accents', () => {
    expect(matchPlayer({ name: 'V. van Dijk', club: 'Liverpool' }, squad)?.id).toBe(2);
    expect(matchPlayer({ name: 'I. Konaté', club: 'Liverpool' }, squad)?.id).toBe(4);
  });

  it('prefers the provider id when it is the same provider', () => {
    expect(matchPlayer({ apiId: -3, name: 'Totally Different', club: 'Nowhere' }, squad)?.id).toBe(3);
  });

  it('does not guess between two players who could both fit', () => {
    const twins = [local(1, 'Ali Kaya', 'Club A'), local(2, 'Ahmet Kaya', 'Club A')];

    expect(matchPlayer({ name: 'A. Kaya', club: 'Club A' }, twins)).toBeNull();
  });

  it('falls back to an unambiguous full-name match when the club spelling is unknown', () => {
    expect(matchPlayer({ name: 'Mohamed Salah', club: 'Liverpool Football Club Ltd Zzz' }, squad)?.id).toBe(3);
  });

  it('does not fall back on an abbreviated name without a club match', () => {
    expect(matchPlayer({ name: 'M. Salah', club: 'Unknown Town' }, squad)).toBeNull();
  });

  it('returns null for a player we do not have', () => {
    expect(matchPlayer({ name: 'Nobody Known', club: 'Liverpool' }, squad)).toBeNull();
  });
});
