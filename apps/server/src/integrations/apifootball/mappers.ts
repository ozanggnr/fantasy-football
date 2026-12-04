import { SCORING_RULES, type Position } from '@ffp/shared';
import type { FixturePlayersItem } from './schemas';

const POSITION_BY_API_NAME: Readonly<Record<string, Position>> = {
  Goalkeeper: 'GK',
  Defender: 'DEF',
  Midfielder: 'MID',
  Attacker: 'FWD',
};

/** API squad positions ("Goalkeeper"...) to ours. Anything else (coaches, unknown) is not a playable position. */
export function mapPosition(apiPosition: string | null | undefined): Position | null {
  return (apiPosition && POSITION_BY_API_NAME[apiPosition]) || null;
}

export interface FixtureContext {
  homeTeamId: number;
  awayTeamId: number;
  homeGoals: number | null;
  awayGoals: number | null;
}

export interface MappedPlayerStat {
  playerApiId: number;
  minutes: number;
  goals: number;
  assists: number;
  cleanSheet: boolean;
  saves: number;
  penaltiesSaved: number;
  penaltiesMissed: number;
  yellowCards: number;
  redCards: number;
  /** API-Football's player endpoint has no own-goal field; admin can enter it by hand. */
  ownGoals: number;
  goalsConceded: number;
}

/** Goals the team conceded, or null while the score is unknown. */
function teamConceded(fixture: FixtureContext, teamId: number): number | null | undefined {
  if (teamId === fixture.homeTeamId) return fixture.awayGoals;
  if (teamId === fixture.awayTeamId) return fixture.homeGoals;
  return undefined;
}

/**
 * Turn the API's per-team player lists into one stat row per player who actually played.
 * Goals conceded is the team's full-match figure (sub timing is not in the API), except for
 * keepers, where the API's own per-keeper figure wins. A clean sheet needs the minimum minutes.
 */
export function mapFixtureStats(fixture: FixtureContext, teams: readonly FixturePlayersItem[]): MappedPlayerStat[] {
  const rows: MappedPlayerStat[] = [];

  for (const team of teams) {
    const conceded = teamConceded(fixture, team.team.id);
    if (conceded === undefined) continue; // team is not in this fixture

    for (const { player, statistics } of team.players) {
      const stat = statistics[0];
      const minutes = stat?.games.minutes ?? 0;
      if (!stat || minutes <= 0) continue;

      const isKeeper = stat.games.position === 'G';
      rows.push({
        playerApiId: player.id,
        minutes,
        goals: stat.goals.total ?? 0,
        assists: stat.goals.assists ?? 0,
        saves: stat.goals.saves ?? 0,
        penaltiesSaved: stat.penalty.saved ?? 0,
        penaltiesMissed: stat.penalty.missed ?? 0,
        yellowCards: stat.cards.yellow ?? 0,
        redCards: stat.cards.red ?? 0,
        ownGoals: 0,
        goalsConceded: isKeeper ? (stat.goals.conceded ?? conceded ?? 0) : (conceded ?? 0),
        cleanSheet: conceded === 0 && minutes >= SCORING_RULES.cleanSheetMinMinutes,
      });
    }
  }
  return rows;
}
