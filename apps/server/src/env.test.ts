import { describe, expect, it } from 'vitest';
import { loadEnv } from './env';

describe('loadEnv', () => {
  it('applies defaults when env is empty', () => {
    const env = loadEnv({});
    expect(env.PORT).toBe(3000);
    expect(env.DATABASE_PATH).toBe('./data/ffp.db');
    expect(env.NODE_ENV).toBe('development');
  });

  it('coerces PORT from string', () => {
    expect(loadEnv({ PORT: '8080' }).PORT).toBe(8080);
  });

  it('rejects a short SESSION_SECRET', () => {
    expect(() => loadEnv({ SESSION_SECRET: 'short' })).toThrow(/SESSION_SECRET/);
  });

  it('rejects an unknown NODE_ENV', () => {
    expect(() => loadEnv({ NODE_ENV: 'staging' })).toThrow(/NODE_ENV/);
  });

  it('treats an empty value like an unset one, as a copied .env.example has', () => {
    const env = loadEnv({ API_FOOTBALL_KEY: '', SESSION_SECRET: '', WEB_DIST_PATH: '', ADMIN_USERNAMES: '', PORT: '' });
    expect(env.API_FOOTBALL_KEY).toBeUndefined();
    expect(env.SESSION_SECRET).toBeUndefined();
    expect(env.WEB_DIST_PATH).toBeUndefined();
    expect(env.ADMIN_USERNAMES).toEqual([]);
    expect(env.PORT).toBe(3000);
  });

  it('collects API-Football keys from API_FOOTBALL_KEY and API_FOOTBALL_KEY1 to 3, in order, without repeats', () => {
    expect(loadEnv({}).API_FOOTBALL_KEYS).toEqual([]);
    expect(loadEnv({ API_FOOTBALL_KEY: 'solo' }).API_FOOTBALL_KEYS).toEqual(['solo']);
    expect(loadEnv({ API_FOOTBALL_KEY1: 'a', API_FOOTBALL_KEY2: '', API_FOOTBALL_KEY3: 'c' }).API_FOOTBALL_KEYS).toEqual(['a', 'c']);
    expect(loadEnv({ API_FOOTBALL_KEY: 'a', API_FOOTBALL_KEY1: 'a', API_FOOTBALL_KEY2: 'b' }).API_FOOTBALL_KEYS).toEqual(['a', 'b']);
  });

  it('trusts no proxy unless TRUST_PROXY is true', () => {
    expect(loadEnv({}).TRUST_PROXY).toBe(false);
    expect(loadEnv({ TRUST_PROXY: 'true' }).TRUST_PROXY).toBe(true);
    expect(() => loadEnv({ TRUST_PROXY: 'yes' })).toThrow(/TRUST_PROXY/);
  });

  it('serves no web app unless WEB_DIST_PATH is set', () => {
    expect(loadEnv({}).WEB_DIST_PATH).toBeUndefined();
    expect(loadEnv({ WEB_DIST_PATH: '/app/web' }).WEB_DIST_PATH).toBe('/app/web');
  });

  it('backs up next to the database and keeps two weeks by default', () => {
    const env = loadEnv({});
    expect(env.BACKUP_DIR).toBe('./data/backups');
    expect(env.BACKUP_KEEP).toBe(14);
  });

  it('coerces BACKUP_KEEP and rejects a negative one', () => {
    expect(loadEnv({ BACKUP_KEEP: '30' }).BACKUP_KEEP).toBe(30);
    expect(() => loadEnv({ BACKUP_KEEP: '-1' })).toThrow(/BACKUP_KEEP/);
  });

  describe('calendar source', () => {
    it('uses API-Football when no football-data.org token is set', () => {
      expect(loadEnv({ API_FOOTBALL_KEY: 'k' }).CALENDAR).toBe('api-football');
    });

    it('uses football-data.org on auto when its token is set', () => {
      expect(loadEnv({ FOOTBALL_DATA_TOKEN: 't', API_FOOTBALL_KEY: 'k' }).CALENDAR).toBe('football-data');
    });

    it('lets a paid API-Football key take over even when the token is still set', () => {
      const env = loadEnv({ CALENDAR_SOURCE: 'api-football', FOOTBALL_DATA_TOKEN: 't', API_FOOTBALL_KEY: 'k' });

      expect(env.CALENDAR).toBe('api-football');
    });

    it('refuses football-data.org without its token and says so', () => {
      expect(() => loadEnv({ CALENDAR_SOURCE: 'football-data' })).toThrow(/FOOTBALL_DATA_TOKEN/);
    });

    it('rejects an unknown source name', () => {
      expect(() => loadEnv({ CALENDAR_SOURCE: 'espn' })).toThrow(/CALENDAR_SOURCE/);
    });
  });
});
