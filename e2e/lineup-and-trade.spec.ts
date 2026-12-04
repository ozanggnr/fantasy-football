import { expect, test } from '@playwright/test';
import { createLeague, fillSquad, joinLeague, register, uniqueName } from './helpers';

interface Squads {
  squads: { userId: number; teamName: string; players: { id: number; position: string }[] }[];
}

test('a manager confirms a lineup from the club screen', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL });
  try {
    await register(context.request, uniqueName('dave'));
    const league = await createLeague(context.request, 'Dave FC');
    await fillSquad(context.request, league.id);

    const page = await context.newPage();
    await page.goto(`/leagues/${league.id}/club`);
    await page.getByRole('button', { name: 'Confirm lineup' }).click();
    await expect(page.getByRole('button', { name: 'Lineup confirmed' })).toBeVisible();
  } finally {
    await context.close();
  }
});

test('a trade offer is accepted by the other manager and the players change squads', async ({ browser, baseURL }) => {
  const senderContext = await browser.newContext({ baseURL });
  const receiverContext = await browser.newContext({ baseURL });
  try {
    await register(senderContext.request, uniqueName('erin'));
    const league = await createLeague(senderContext.request, 'Erin FC');
    await register(receiverContext.request, uniqueName('finn'));
    await joinLeague(receiverContext.request, league.inviteCode ?? '', 'Finn City');
    await fillSquad(senderContext.request, league.id);
    await fillSquad(receiverContext.request, league.id);

    const before = (await (await senderContext.request.get(`/api/leagues/${league.id}/squads`)).json()) as Squads;
    const erin = before.squads.find((s) => s.teamName === 'Erin FC');
    const finn = before.squads.find((s) => s.teamName === 'Finn City');
    const give = erin?.players.find((p) => p.position === 'FWD');
    const receive = finn?.players.find((p) => p.position === 'FWD');
    expect(give && receive && finn).toBeTruthy();

    const offer = await senderContext.request.post(`/api/leagues/${league.id}/trades`, {
      data: { toUserId: finn?.userId, give: [give?.id], receive: [receive?.id] },
    });
    expect(offer.status()).toBe(201);

    const page = await receiverContext.newPage();
    await page.goto(`/leagues/${league.id}/trades`);
    await page.getByRole('button', { name: 'Accept' }).click();
    await expect(page.getByText('Accepted').first()).toBeVisible();

    const after = (await (await senderContext.request.get(`/api/leagues/${league.id}/squads`)).json()) as Squads;
    const erinAfter = after.squads.find((s) => s.teamName === 'Erin FC');
    expect(erinAfter?.players.some((p) => p.id === receive?.id)).toBe(true);
    expect(erinAfter?.players.some((p) => p.id === give?.id)).toBe(false);
  } finally {
    await senderContext.close();
    await receiverContext.close();
  }
});
