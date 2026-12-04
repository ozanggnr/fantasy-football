import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestContext, type TestContext } from '../../test/helpers';
import { inHours, seedMatchday } from '../../test/seed';
import { currentMatchday, isLocked, lockedMatchdays } from './current';

let ctx: TestContext;

beforeEach(async () => {
  ctx = await createTestContext();
});

afterEach(async () => {
  await ctx.close();
});

const NOW = new Date();

describe('currentMatchday', () => {
  it('returns null when no matchdays are synced', () => {
    expect(currentMatchday(ctx.database.db, '2026-27')).toBeNull();
  });

  it('returns the earliest matchday that is not finished', () => {
    seedMatchday(ctx, { sortOrder: 1, lockAt: inHours(-48), status: 'finished' });
    const second = seedMatchday(ctx, { sortOrder: 2, lockAt: inHours(24) });
    seedMatchday(ctx, { sortOrder: 3, lockAt: inHours(200) });
    expect(currentMatchday(ctx.database.db, '2026-27')?.id).toBe(second);
  });

  it('keeps a live matchday as current until it finishes', () => {
    const live = seedMatchday(ctx, { sortOrder: 1, lockAt: inHours(-2), status: 'live' });
    seedMatchday(ctx, { sortOrder: 2, lockAt: inHours(100) });
    expect(currentMatchday(ctx.database.db, '2026-27')?.id).toBe(live);
  });

  it('returns null when every matchday is finished', () => {
    seedMatchday(ctx, { sortOrder: 1, lockAt: inHours(-48), status: 'finished' });
    expect(currentMatchday(ctx.database.db, '2026-27')).toBeNull();
  });

  it('ignores matchdays of another season', () => {
    seedMatchday(ctx, { sortOrder: 1, lockAt: inHours(24), season: '2025-26' });
    expect(currentMatchday(ctx.database.db, '2026-27')).toBeNull();
  });
});

describe('isLocked', () => {
  it('is false before lockAt, true at and after it', () => {
    const lockAt = new Date('2026-09-15T19:00:00Z');
    expect(isLocked({ lockAt }, new Date('2026-09-15T18:59:59Z'))).toBe(false);
    expect(isLocked({ lockAt }, lockAt)).toBe(true);
    expect(isLocked({ lockAt }, new Date('2026-09-15T21:00:00Z'))).toBe(true);
  });

  it('treats having no current matchday as unlocked', () => {
    expect(isLocked(null, NOW)).toBe(false);
  });
});

describe('lockedMatchdays', () => {
  it('returns matchdays whose lock time has passed and that are not finished, oldest first', () => {
    seedMatchday(ctx, { sortOrder: 1, lockAt: inHours(-48), status: 'finished' });
    const live = seedMatchday(ctx, { sortOrder: 2, lockAt: inHours(-2), status: 'live' });
    seedMatchday(ctx, { sortOrder: 3, lockAt: inHours(100) });
    expect(lockedMatchdays(ctx.database.db, NOW).map((m) => m.id)).toEqual([live]);
  });

  it('uses the clock rather than the stored status', () => {
    const stale = seedMatchday(ctx, { sortOrder: 1, lockAt: inHours(-1), status: 'upcoming' });
    expect(lockedMatchdays(ctx.database.db, NOW).map((m) => m.id)).toEqual([stale]);
  });

  it('is empty when nothing is locked', () => {
    seedMatchday(ctx, { sortOrder: 1, lockAt: inHours(5) });
    expect(lockedMatchdays(ctx.database.db, NOW)).toEqual([]);
  });
});
