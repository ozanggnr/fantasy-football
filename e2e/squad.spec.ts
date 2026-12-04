import { expect, test } from '@playwright/test';
import { createLeague, fillSquad, joinLeague, openMarket, pickPlayer, register, uniqueName } from './helpers';

interface SquadsResponse {
  squads: { teamName: string; remaining: number; players: { id: number }[] }[];
}

test.describe('two managers in one league', () => {
  test('a pick in the market spends budget, and the same player cannot be picked twice', async ({ browser, baseURL }) => {
    const aliceContext = await browser.newContext({ baseURL });
    const bobContext = await browser.newContext({ baseURL });
    try {
      await register(aliceContext.request, uniqueName('alice'));
      const league = await createLeague(aliceContext.request, 'Alice FC');
      await register(bobContext.request, uniqueName('bob'));
      await joinLeague(bobContext.request, league.inviteCode ?? '', 'Bob United');

      const alice = await aliceContext.newPage();
      await openMarket(alice, league.id);
      await expect(alice.getByText('100.0m').first()).toBeVisible();
      await alice.getByRole('button', { name: 'Pick' }).first().click();
      await expect(alice.getByText('Added to your squad')).toBeVisible();

      const squads = (await (await aliceContext.request.get(`/api/leagues/${league.id}/squads`)).json()) as SquadsResponse;
      const mine = squads.squads.find((squad) => squad.teamName === 'Alice FC');
      expect(mine?.players).toHaveLength(1);
      expect(mine?.remaining).toBeLessThan(1000);

      const stolen = await pickPlayer(bobContext.request, league.id, mine?.players[0]?.id ?? 0);
      expect(stolen.status()).toBe(409);
    } finally {
      await aliceContext.close();
      await bobContext.close();
    }
  });

  test('a full squad is offered swaps instead of picks', async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL });
    try {
      await register(context.request, uniqueName('carol'));
      const league = await createLeague(context.request, 'Carol FC');
      await fillSquad(context.request, league.id);

      const page = await context.newPage();
      await openMarket(page, league.id);
      await expect(page.getByText('15/15')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Swap in' }).first()).toBeVisible();
    } finally {
      await context.close();
    }
  });
});
