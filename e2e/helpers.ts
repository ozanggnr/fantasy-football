import { expect, type APIRequestContext, type Page } from '@playwright/test';

const PASSWORD = 'e2e-password-123';

let counter = 0;

/** A username that no earlier test run or project has used (3 to 20 letters, digits or underscores). */
export const uniqueName = (prefix: string): string => {
  counter += 1;
  return `${prefix}${Date.now().toString(36).slice(-6)}${counter}`.slice(0, 20);
};

/** Registers through the API. The cookie lands in the request context's jar, shared with the page's context. */
export async function register(request: APIRequestContext, username: string): Promise<void> {
  const response = await request.post('/api/auth/register', { data: { username, password: PASSWORD } });
  expect(response.status(), `register ${username}`).toBe(201);
}

interface LeagueView {
  id: number;
  inviteCode?: string;
}

export async function createLeague(request: APIRequestContext, teamName: string): Promise<LeagueView> {
  const response = await request.post('/api/leagues', { data: { name: 'E2E League', teamName, color: '#35d49a' } });
  expect(response.status()).toBe(201);
  return ((await response.json()) as { league: LeagueView }).league;
}

export async function joinLeague(request: APIRequestContext, inviteCode: string, teamName: string): Promise<LeagueView> {
  const response = await request.post('/api/leagues/join', { data: { inviteCode, teamName, color: '#ff3b6b' } });
  expect(response.status()).toBe(200);
  return ((await response.json()) as { league: LeagueView }).league;
}

/** Ids of free players in a league, filtered by position. */
export async function freePlayerIds(request: APIRequestContext, leagueId: number, position: string): Promise<number[]> {
  const response = await request.get(`/api/leagues/${leagueId}/players?position=${position}&availability=free&limit=50`);
  expect(response.status()).toBe(200);
  const body = (await response.json()) as { players: { id: number }[] };
  return body.players.map((p) => p.id);
}

export const pickPlayer = (request: APIRequestContext, leagueId: number, playerId: number) =>
  request.post(`/api/leagues/${leagueId}/squad`, { data: { playerId } });

/** Fills a squad with a legal 2 GK, 5 DEF, 5 MID, 3 FWD through the API. */
export async function fillSquad(request: APIRequestContext, leagueId: number): Promise<void> {
  const quota = { GK: 2, DEF: 5, MID: 5, FWD: 3 } as const;
  for (const [position, count] of Object.entries(quota)) {
    const ids = await freePlayerIds(request, leagueId, position);
    for (const id of ids.slice(0, count)) {
      const response = await pickPlayer(request, leagueId, id);
      expect(response.status(), `pick ${position} ${id}`).toBe(201);
    }
  }
}

/** The page is on the league's market with the budget header visible. */
export async function openMarket(page: Page, leagueId: number): Promise<void> {
  await page.goto(`/leagues/${leagueId}/market`);
  await expect(page.getByText('Budget left')).toBeVisible();
}
