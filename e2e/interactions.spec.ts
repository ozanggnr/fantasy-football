import { expect, test, type Locator, type Page } from '@playwright/test';
import { createLeague, fillSquad, joinLeague, register, uniqueName } from './helpers';

/** Press on `from`, move in steps so the drag sensor wakes up, release over `to`. */
async function drag(page: Page, from: Locator, to: Locator): Promise<void> {
  const a = await from.boundingBox();
  const b = await to.boundingBox();
  if (!a || !b) throw new Error('drag target is not on screen');
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 12, a.y + a.height / 2 + 12, { steps: 4 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 16 });
  await page.mouse.up();
}

test('dragging a substitute onto a starter swaps them and marks the lineup as changed', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, viewport: { width: 1000, height: 1400 } });
  try {
    await register(context.request, uniqueName('gina'));
    const league = await createLeague(context.request, 'Gina FC');
    await fillSquad(context.request, league.id);

    const page = await context.newPage();
    await page.goto(`/leagues/${league.id}/club`);
    await page.getByRole('button', { name: 'Confirm lineup' }).click();
    await expect(page.getByRole('button', { name: 'Lineup confirmed' })).toBeVisible();

    const benchDefender = page.getByRole('region', { name: 'Substitutes' }).getByRole('button', { name: /defender/ }).first();
    // The pitch is drawn before the bench, so the first defender button on the page is a starter.
    const pitchDefender = page.getByRole('button', { name: /defender/ }).first();
    await drag(page, benchDefender, pitchDefender);

    await expect(page.getByRole('button', { name: 'Confirm changes' })).toBeVisible();
  } finally {
    await context.close();
  }
});

test('a new trade offer shows up as a toast without reloading the page', async ({ browser, baseURL }) => {
  const senderContext = await browser.newContext({ baseURL });
  const receiverContext = await browser.newContext({ baseURL });
  try {
    await register(senderContext.request, uniqueName('hana'));
    const league = await createLeague(senderContext.request, 'Hana FC');
    await register(receiverContext.request, uniqueName('ivo'));
    await joinLeague(receiverContext.request, league.inviteCode ?? '', 'Ivo Town');
    await fillSquad(senderContext.request, league.id);
    await fillSquad(receiverContext.request, league.id);

    const squads = (await (await senderContext.request.get(`/api/leagues/${league.id}/squads`)).json()) as {
      squads: { userId: number; teamName: string; players: { id: number; position: string }[] }[];
    };
    const mine = squads.squads.find((s) => s.teamName === 'Hana FC');
    const theirs = squads.squads.find((s) => s.teamName === 'Ivo Town');
    const give = mine?.players.find((p) => p.position === 'MID');
    const receive = theirs?.players.find((p) => p.position === 'MID');

    const page = await receiverContext.newPage();
    const streamOpened = page.waitForResponse((response) => response.url().endsWith('/api/events'));
    await page.goto(`/leagues/${league.id}/table`);
    await streamOpened;

    const offer = await senderContext.request.post(`/api/leagues/${league.id}/trades`, {
      data: { toUserId: theirs?.userId, give: [give?.id], receive: [receive?.id] },
    });
    expect(offer.status()).toBe(201);

    await expect(page.getByRole('status').filter({ hasText: 'New trade offer for you' })).toBeVisible();
  } finally {
    await senderContext.close();
    await receiverContext.close();
  }
});

test.describe('installable app', () => {
  test('serves a manifest with what an install prompt needs', async ({ page, request }) => {
    await page.goto('/');
    const href = await page.locator('link[rel="manifest"]').getAttribute('href');
    expect(href).toBeTruthy();

    const manifest = (await (await request.get(href ?? '')).json()) as {
      name?: string;
      start_url?: string;
      display?: string;
      icons?: { src: string }[];
    };
    expect(manifest.name).toBeTruthy();
    expect(manifest.start_url).toBeTruthy();
    expect(['standalone', 'fullscreen', 'minimal-ui']).toContain(manifest.display);
    expect(manifest.icons?.length).toBeGreaterThan(0);
  });

  test('registers a service worker that takes over', async ({ page }) => {
    await page.goto('/');
    await expect
      .poll(() => page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state), { timeout: 10_000 })
      .toBe('activated');
  });
});
