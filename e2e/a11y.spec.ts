import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { createLeague, fillSquad, register, uniqueName } from './helpers';

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** Violations as short readable lines, so a failure says what to fix. */
async function violations(page: Page): Promise<string[]> {
  const result = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  return result.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.length}x, e.g. ${v.nodes[0]?.target.join(' ')}`);
}

test('the sign-in screen has no accessibility violations', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  expect(await violations(page)).toEqual([]);
});

test.describe('signed-in screens', () => {
  test('have no accessibility violations', async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL });
    try {
      await register(context.request, uniqueName('axel'));
      const league = await createLeague(context.request, 'Axel FC');
      await fillSquad(context.request, league.id);
      const page = await context.newPage();

      const screens = [
        { path: '/', ready: /Axel FC/ },
        { path: `/leagues/${league.id}/club`, ready: /Confirm lineup/ },
        { path: `/leagues/${league.id}/market`, ready: /Budget left/ },
        { path: `/leagues/${league.id}/trades`, ready: /./ },
        { path: `/leagues/${league.id}/table`, ready: /./ },
      ];
      for (const screen of screens) {
        await page.goto(screen.path);
        await expect(page.getByText(screen.ready).first()).toBeVisible();
        expect(await violations(page), screen.path).toEqual([]);
      }
    } finally {
      await context.close();
    }
  });
});
