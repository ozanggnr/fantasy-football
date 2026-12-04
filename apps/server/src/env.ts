import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().default('0.0.0.0'),
  DATABASE_PATH: z.string().min(1).default('./data/ffp.db'),
  /** Set to true behind a reverse proxy so client addresses (and rate limits) are per user. */
  TRUST_PROXY: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  /** Folder holding the built web app (index.html, assets/). Unset in dev, where Vite serves it. */
  WEB_DIST_PATH: z.string().min(1).optional(),
  /** Nightly database copies go here; the newest BACKUP_KEEP are kept. */
  BACKUP_DIR: z.string().min(1).default('./data/backups'),
  BACKUP_KEEP: z.coerce.number().int().min(1).default(14),
  SESSION_SECRET: z.string().min(32, 'SESSION_SECRET must be at least 32 characters').optional(),
  /** One key, or several (KEY1 to KEY3): each free key allows 100 requests a day. */
  API_FOOTBALL_KEY: z.string().min(1).optional(),
  API_FOOTBALL_KEY1: z.string().min(1).optional(),
  API_FOOTBALL_KEY2: z.string().min(1).optional(),
  API_FOOTBALL_KEY3: z.string().min(1).optional(),
  /** football-data.org token. When set, the calendar, results and squads come from there (free for 2026). */
  FOOTBALL_DATA_TOKEN: z.string().min(1).optional(),
  /** football-data.org competition code. CL = UEFA Champions League. */
  FOOTBALL_DATA_COMPETITION: z.string().min(1).default('CL'),
  /**
   * Where the calendar, results and squads come from. `auto` uses football-data.org when its token is set, else
   * API-Football. Set `api-football` once you have a paid API-Football key: it also gives player statistics.
   */
  CALENDAR_SOURCE: z.enum(['auto', 'football-data', 'api-football']).default('auto'),
  /** API-Football league id. 2 = UEFA Champions League. */
  API_FOOTBALL_LEAGUE_ID: z.coerce.number().int().positive().default(2),
  /** Season start year, e.g. 2026 for 2026-27. */
  API_FOOTBALL_SEASON: z.coerce.number().int().min(2000).default(2026),
  /** Comma-separated usernames allowed to use /api/admin. */
  ADMIN_USERNAMES: z
    .string()
    .default('')
    .transform((raw) =>
      raw
        .split(',')
        .map((name) => name.trim())
        .filter((name) => name.length > 0),
    ),
}).transform((env, ctx) => {
  const calendar = env.CALENDAR_SOURCE === 'auto' ? (env.FOOTBALL_DATA_TOKEN ? 'football-data' : 'api-football') : env.CALENDAR_SOURCE;
  if (calendar === 'football-data' && !env.FOOTBALL_DATA_TOKEN) {
    ctx.addIssue({ code: 'custom', path: ['FOOTBALL_DATA_TOKEN'], message: 'is required when CALENDAR_SOURCE=football-data' });
    return z.NEVER;
  }
  return {
    ...env,
    /** The source actually used for calendar, results and squads, after resolving `auto`. */
    CALENDAR: calendar,
    API_FOOTBALL_KEYS: [...new Set([env.API_FOOTBALL_KEY, env.API_FOOTBALL_KEY1, env.API_FOOTBALL_KEY2, env.API_FOOTBALL_KEY3])].filter(
      (key): key is string => key !== undefined,
    ),
  };
});

export type Env = z.infer<typeof envSchema>;

/** Parse and validate process env. Throws with a readable message on bad config. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const filled = Object.fromEntries(Object.entries(source).filter(([, value]) => value !== ''));
  const result = envSchema.safeParse(filled);
  if (!result.success) {
    const details = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment: ${details}`);
  }
  return result.data;
}
