import { describe, expect, it } from 'vitest';
import { seasonLabel } from './league-rules';
import {
  createLeagueSchema,
  createTradeSchema,
  joinLeagueSchema,
  loginSchema,
  pickPlayerSchema,
  registerSchema,
  saveLineupSchema,
  transferSchema,
} from './schemas';

describe('registerSchema', () => {
  it('accepts a valid username and password and lowercases the username', () => {
    const parsed = registerSchema.parse({ username: 'Ozan_77', password: 'correct-horse' });
    expect(parsed.username).toBe('ozan_77');
  });

  it.each(['ab', 'has space', 'bad-dash', 'x'.repeat(21)])('rejects username %j', (username) => {
    expect(registerSchema.safeParse({ username, password: 'correct-horse' }).success).toBe(false);
  });

  it('rejects passwords shorter than 8 characters', () => {
    expect(registerSchema.safeParse({ username: 'ozan', password: 'short' }).success).toBe(false);
  });

  it('rejects passwords longer than 128 characters', () => {
    expect(registerSchema.safeParse({ username: 'ozan', password: 'a'.repeat(129) }).success).toBe(false);
  });
});

describe('loginSchema', () => {
  it('requires both fields', () => {
    expect(loginSchema.safeParse({ username: 'ozan' }).success).toBe(false);
  });
});

describe('createLeagueSchema', () => {
  const base = { name: 'Friends UCL', teamName: 'Ozan FC', color: '#ff3b6b', maxManagers: 5 };

  it('accepts a valid league', () => {
    expect(createLeagueSchema.safeParse(base).success).toBe(true);
  });

  it.each([1, 6])('rejects maxManagers %i (allowed 2–5)', (maxManagers) => {
    expect(createLeagueSchema.safeParse({ ...base, maxManagers }).success).toBe(false);
  });

  it('rejects a color that is not a hex code', () => {
    expect(createLeagueSchema.safeParse({ ...base, color: 'red' }).success).toBe(false);
  });

  it('defaults maxManagers to 5', () => {
    const { maxManagers: _omit, ...rest } = base;
    expect(createLeagueSchema.parse(rest).maxManagers).toBe(5);
  });
});

describe('joinLeagueSchema', () => {
  it('uppercases and validates the invite code', () => {
    const parsed = joinLeagueSchema.parse({ inviteCode: 'k7q2m9', teamName: 'Ali FC', color: '#00ff88' });
    expect(parsed.inviteCode).toBe('K7Q2M9');
  });

  it('rejects codes with characters outside the invite alphabet', () => {
    expect(
      joinLeagueSchema.safeParse({ inviteCode: 'AB0OIL', teamName: 'Ali FC', color: '#00ff88' }).success,
    ).toBe(false);
  });

  it('rejects codes of the wrong length', () => {
    for (const inviteCode of ['K7Q2M', 'K7Q2M9A']) {
      expect(joinLeagueSchema.safeParse({ inviteCode, teamName: 'Ali FC', color: '#00ff88' }).success).toBe(false);
    }
  });
});

describe('seasonLabel', () => {
  it.each([
    [2026, '2026-27'],
    [2099, '2099-00'],
    [2008, '2008-09'],
  ])('%i -> %s', (year, label) => {
    expect(seasonLabel(year)).toBe(label);
  });
});

describe('pickPlayerSchema', () => {
  it('accepts a positive integer id', () => {
    expect(pickPlayerSchema.parse({ playerId: 7 })).toEqual({ playerId: 7 });
  });

  it.each([0, -1, 1.5, '7', null])('rejects playerId %j', (playerId) => {
    expect(pickPlayerSchema.safeParse({ playerId }).success).toBe(false);
  });
});

describe('saveLineupSchema', () => {
  const valid = {
    formation: '4-4-2',
    starters: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    bench: [12, 13, 14, 15],
    captainId: 9,
    viceId: 10,
    confirm: true,
  };

  it('accepts a well-formed lineup', () => {
    expect(saveLineupSchema.parse(valid)).toEqual(valid);
  });

  it('defaults confirm to false (draft)', () => {
    const { confirm: _confirm, ...draft } = valid;
    expect(saveLineupSchema.parse(draft).confirm).toBe(false);
  });

  it.each([
    ['unknown formation', { formation: '9-9-9' }],
    ['10 starters', { starters: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] }],
    ['3 bench', { bench: [12, 13, 14] }],
    ['non-integer id', { starters: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 1.5] }],
    ['unknown field', { hacker: true }],
  ])('rejects %s', (_label, patch) => {
    expect(saveLineupSchema.safeParse({ ...valid, ...patch }).success).toBe(false);
  });
});

describe('transferSchema', () => {
  it('accepts two different player ids', () => {
    expect(transferSchema.parse({ outPlayerId: 1, inPlayerId: 2 })).toEqual({ outPlayerId: 1, inPlayerId: 2 });
  });

  it('rejects swapping a player for himself', () => {
    expect(transferSchema.safeParse({ outPlayerId: 1, inPlayerId: 1 }).success).toBe(false);
  });

  it.each([{ outPlayerId: 0, inPlayerId: 2 }, { outPlayerId: 1 }, { outPlayerId: 1, inPlayerId: 2, extra: 1 }])(
    'rejects %j',
    (body) => {
      expect(transferSchema.safeParse(body).success).toBe(false);
    },
  );
});

describe('createTradeSchema', () => {
  const valid = { toUserId: 2, give: [1], receive: [5, 6], message: 'swap?' };

  it('accepts one to three players per side', () => {
    expect(createTradeSchema.parse(valid)).toEqual(valid);
    expect(createTradeSchema.safeParse({ ...valid, give: [1, 2, 3], receive: [4, 5, 6] }).success).toBe(true);
  });

  it('makes the message optional', () => {
    const { message: _message, ...rest } = valid;
    expect(createTradeSchema.parse(rest).message).toBeUndefined();
  });

  it.each([
    ['empty give', { give: [] }],
    ['empty receive', { receive: [] }],
    ['four players on a side', { give: [1, 2, 3, 4] }],
    ['same player listed twice on a side', { give: [1, 1] }],
    ['the same player on both sides', { give: [1], receive: [1] }],
    ['message over 200 chars', { message: 'x'.repeat(201) }],
    ['unknown field', { hacker: true }],
  ])('rejects %s', (_label, patch) => {
    expect(createTradeSchema.safeParse({ ...valid, ...patch }).success).toBe(false);
  });
});
