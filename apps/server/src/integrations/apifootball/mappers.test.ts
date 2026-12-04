import { describe, expect, it } from 'vitest';
import { apiFixturePlayers, ARSENAL, PSG } from '../../test/apifootball-data';
import { mapFixtureStats, mapPosition } from './mappers';

describe('mapPosition', () => {
  it.each([
    ['Goalkeeper', 'GK'],
    ['Defender', 'DEF'],
    ['Midfielder', 'MID'],
    ['Attacker', 'FWD'],
  ] as const)('%s -> %s', (api, ours) => {
    expect(mapPosition(api)).toBe(ours);
  });

  it.each([null, '', 'Coach', 'G'])('returns null for %j', (api) => {
    expect(mapPosition(api)).toBeNull();
  });
});

const fixture = (homeGoals: number | null, awayGoals: number | null) => ({
  homeTeamId: ARSENAL.id,
  awayTeamId: PSG.id,
  homeGoals,
  awayGoals,
});

function statFor(playerApiId: number, rows: ReturnType<typeof mapFixtureStats>) {
  const row = rows.find((r) => r.playerApiId === playerApiId);
  if (!row) throw new Error(`no row for player ${playerApiId}`);
  return row;
}

describe('mapFixtureStats', () => {
  it('maps goals, assists, saves, cards and penalties, turning nulls into zero', () => {
    const rows = mapFixtureStats(fixture(2, 1), [
      apiFixturePlayers(ARSENAL, [
        { id: 10, name: 'Striker', position: 'F', minutes: 90, goals: 2, assists: 1, yellow: 1, penMissed: 1 },
        { id: 11, name: 'Keeper', position: 'G', minutes: 90, saves: 4, penSaved: 1, conceded: 1 },
      ]),
    ]);
    expect(statFor(10, rows)).toMatchObject({
      minutes: 90,
      goals: 2,
      assists: 1,
      yellowCards: 1,
      redCards: 0,
      penaltiesMissed: 1,
      penaltiesSaved: 0,
      saves: 0,
      ownGoals: 0,
    });
    expect(statFor(11, rows)).toMatchObject({ saves: 4, penaltiesSaved: 1 });
  });

  it('skips players who did not play (null or 0 minutes)', () => {
    const rows = mapFixtureStats(fixture(1, 0), [
      apiFixturePlayers(ARSENAL, [
        { id: 20, name: 'Unused sub', position: 'M', minutes: null },
        { id: 21, name: 'Zero', position: 'M', minutes: 0 },
        { id: 22, name: 'Played', position: 'M', minutes: 30 },
      ]),
    ]);
    expect(rows.map((r) => r.playerApiId)).toEqual([22]);
  });

  it('uses the opponent score as goals conceded for outfield players', () => {
    const rows = mapFixtureStats(fixture(3, 2), [
      apiFixturePlayers(ARSENAL, [{ id: 30, name: 'Home def', position: 'D', minutes: 90 }]),
      apiFixturePlayers(PSG, [{ id: 31, name: 'Away def', position: 'D', minutes: 90 }]),
    ]);
    expect(statFor(30, rows).goalsConceded).toBe(2);
    expect(statFor(31, rows).goalsConceded).toBe(3);
  });

  it('prefers the keeper-specific conceded value from the API when present', () => {
    const rows = mapFixtureStats(fixture(3, 2), [
      apiFixturePlayers(ARSENAL, [{ id: 40, name: 'Sub keeper', position: 'G', minutes: 45, conceded: 0 }]),
    ]);
    expect(statFor(40, rows).goalsConceded).toBe(0);
  });

  it('awards a clean sheet for 60+ minutes when the team conceded nothing', () => {
    const rows = mapFixtureStats(fixture(1, 0), [
      apiFixturePlayers(ARSENAL, [
        { id: 50, name: 'Full match', position: 'D', minutes: 90 },
        { id: 51, name: 'Exactly 60', position: 'D', minutes: 60 },
        { id: 52, name: 'Late sub', position: 'D', minutes: 59 },
      ]),
      apiFixturePlayers(PSG, [{ id: 53, name: 'Conceded one', position: 'D', minutes: 90 }]),
    ]);
    expect(statFor(50, rows).cleanSheet).toBe(true);
    expect(statFor(51, rows).cleanSheet).toBe(true);
    expect(statFor(52, rows).cleanSheet).toBe(false);
    expect(statFor(53, rows).cleanSheet).toBe(false);
  });

  it('leaves conceded at 0 and no clean sheet while the score is unknown', () => {
    const rows = mapFixtureStats(fixture(null, null), [
      apiFixturePlayers(ARSENAL, [{ id: 60, name: 'Live', position: 'D', minutes: 70 }]),
    ]);
    expect(statFor(60, rows)).toMatchObject({ goalsConceded: 0, cleanSheet: false });
  });

  it('ignores players the API reports under a team that is not in the fixture', () => {
    const rows = mapFixtureStats(fixture(1, 0), [
      apiFixturePlayers({ id: 999, name: 'Other FC' }, [{ id: 70, name: 'Ghost', position: 'D', minutes: 90 }]),
    ]);
    expect(rows).toEqual([]);
  });
});
