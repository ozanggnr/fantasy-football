import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestContext, type TestContext } from '../../test/helpers';
import {
  createLeagueAs,
  giveSquad,
  inHours,
  joinLeagueAs,
  registerUser,
  seedMatchday,
  seedPlayers,
  squadFromPool,
  type PlayerIds,
  type TestUser,
} from '../../test/seed';

let ctx: TestContext;
let port: number;
const openStreams: Array<() => void> = [];

beforeEach(async () => {
  ctx = await createTestContext();
  await ctx.app.listen({ port: 0, host: '127.0.0.1' });
  const address = ctx.app.server.address();
  if (!address || typeof address === 'string') throw new Error('server is not listening on a port');
  port = address.port;
});

afterEach(async () => {
  for (const close of openStreams.splice(0)) close();
  await ctx.close();
});

const READ_TIMEOUT_MS = 2_000;

interface Stream {
  status: number;
  /** Next complete SSE block (events and comments), or throws after a timeout. */
  next(): Promise<string>;
}

async function openStream(user: TestUser): Promise<Stream> {
  const controller = new AbortController();
  openStreams.push(() => controller.abort());
  const res = await fetch(`http://127.0.0.1:${port}/api/events`, {
    headers: { cookie: user.cookie },
    signal: controller.signal,
  });
  const reader = res.body?.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const next = async (): Promise<string> => {
    if (!reader) throw new Error('no body');
    const deadline = Date.now() + READ_TIMEOUT_MS;
    while (!buffer.includes('\n\n')) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new Error('timed out waiting for an event');
      const chunk = await Promise.race([
        reader.read(),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timed out waiting for an event')), remaining)),
      ]);
      if (chunk.done) throw new Error('stream ended');
      buffer += decoder.decode(chunk.value);
    }
    const end = buffer.indexOf('\n\n');
    const block = buffer.slice(0, end);
    buffer = buffer.slice(end + 2);
    return block;
  };
  return { status: res.status, next };
}

describe('GET /api/events', () => {
  it('rejects requests without a session', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/events`);
    expect(res.status).toBe(401);
  });

  it('opens an event stream and delivers events published to the user', async () => {
    const alice = await registerUser(ctx, 'alice');
    const stream = await openStream(alice);
    expect(stream.status).toBe(200);
    expect(await stream.next()).toBe(': connected');

    await vi.waitFor(() => expect(ctx.app.events.connections(alice.id)).toBe(1));
    ctx.app.events.publish([alice.id], { type: 'ping_test', leagueId: 3, detail: 'x' });
    const block = await stream.next();
    expect(block).toContain('event: ping_test');
    expect(JSON.parse(block.split('data: ')[1] as string)).toEqual({ type: 'ping_test', leagueId: 3, detail: 'x' });
  });

  it('does not deliver another user events', async () => {
    const alice = await registerUser(ctx, 'alice');
    const bob = await registerUser(ctx, 'bob');
    const stream = await openStream(alice);
    await stream.next();
    await vi.waitFor(() => expect(ctx.app.events.connections(alice.id)).toBe(1));
    ctx.app.events.publish([bob.id], { type: 'for_bob', leagueId: 1 });
    await expect(stream.next()).rejects.toThrow(/timed out/);
  });

  it('forgets the connection when the client disconnects', async () => {
    const alice = await registerUser(ctx, 'alice');
    await openStream(alice);
    await vi.waitFor(() => expect(ctx.app.events.connections(alice.id)).toBe(1));
    for (const close of openStreams.splice(0)) close();
    await vi.waitFor(() => expect(ctx.app.events.connections(alice.id)).toBe(0));
  });

  it('refuses a sixth simultaneous stream for one user', async () => {
    const alice = await registerUser(ctx, 'alice');
    for (let i = 0; i < 5; i++) await openStream(alice);
    await vi.waitFor(() => expect(ctx.app.events.connections(alice.id)).toBe(5));
    const sixth = await openStream(alice);
    expect(sixth.status).toBe(429);
  });
});

describe('trade notifications', () => {
  let pool: PlayerIds;
  let alice: TestUser;
  let bob: TestUser;
  let leagueId: number;

  beforeEach(async () => {
    pool = seedPlayers(ctx);
    alice = await registerUser(ctx, 'alice');
    bob = await registerUser(ctx, 'bob');
    const league = await createLeagueAs(ctx, alice, 'Alice FC');
    await joinLeagueAs(ctx, bob, league.inviteCode, 'Bob FC');
    leagueId = league.id;
    giveSquad(ctx, leagueId, alice.id, squadFromPool(pool, 0));
    giveSquad(ctx, leagueId, bob.id, squadFromPool(pool, 1));
    seedMatchday(ctx, { lockAt: inHours(5) });
  });

  const post = (user: TestUser, path: string, payload?: object) =>
    ctx.app.inject({ method: 'POST', url: `/api/leagues/${leagueId}${path}`, headers: { cookie: user.cookie }, ...(payload ? { payload } : {}) });

  async function connected(user: TestUser): Promise<Stream> {
    const stream = await openStream(user);
    await stream.next();
    await vi.waitFor(() => expect(ctx.app.events.connections(user.id)).toBe(1));
    return stream;
  }

  it('tells the recipient about a new offer, and the sender about the answer', async () => {
    const bobStream = await connected(bob);
    const aliceStream = await connected(alice);

    const created = await post(alice, '/trades', {
      toUserId: bob.id,
      give: [pool.DEF[0]],
      receive: [pool.DEF[5]],
    });
    const offerId = created.json().offer.id as number;

    const received = await bobStream.next();
    expect(received).toContain('event: trade_offer_received');
    expect(JSON.parse(received.split('data: ')[1] as string)).toMatchObject({ leagueId, offerId });

    await post(bob, `/trades/${offerId}/accept`);
    expect(await aliceStream.next()).toContain('event: trade_accepted');
    expect(await bobStream.next()).toContain('event: trade_accepted');
  });

  it('tells the sender when the offer is rejected and the recipient when it is cancelled', async () => {
    const aliceStream = await connected(alice);
    const bobStream = await connected(bob);

    const first = (await post(alice, '/trades', { toUserId: bob.id, give: [pool.DEF[0]], receive: [pool.DEF[5]] })).json().offer.id;
    await bobStream.next(); // trade_offer_received
    await post(bob, `/trades/${first}/reject`);
    expect(await aliceStream.next()).toContain('event: trade_rejected');

    const second = (await post(alice, '/trades', { toUserId: bob.id, give: [pool.DEF[1]], receive: [pool.DEF[6]] })).json().offer.id;
    await bobStream.next(); // trade_offer_received
    await post(alice, `/trades/${second}/cancel`);
    expect(await bobStream.next()).toContain('event: trade_cancelled');
  });
});
