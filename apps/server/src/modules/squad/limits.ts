import { MAX_PLAYERS_PER_CLUB, STARTING_BUDGET, formatPrice, squadCost, squadLimitIssue, type LimitedPlayer } from '@ffp/shared';
import { conflict } from '../../lib/errors';

/** Money a squad has left, in tenths of a million. Negative when an admin price change put it over. */
export const budgetLeft = (squad: readonly LimitedPlayer[]): number => STARTING_BUDGET - squadCost(squad);

/**
 * Refuse a squad that breaks the budget or the per-club limit.
 * `before` is the squad as it was: one already over a limit may still make changes that do not worsen it.
 */
export function assertWithinLimits(after: readonly LimitedPlayer[], before: readonly LimitedPlayer[] = []): void {
  const issue = squadLimitIssue(after, before);
  if (issue === 'club_limit') {
    throw conflict('club_limit', `You can have at most ${MAX_PLAYERS_PER_CLUB} players from one club`);
  }
  if (issue === 'budget_exceeded') {
    throw conflict('budget_exceeded', `Not enough budget. You have ${formatPrice(Math.max(0, budgetLeft(before)))} left`);
  }
}
