import { describe, it, expect, beforeEach } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { generateSQLiteDrizzleJson, generateSQLiteMigration } from 'drizzle-kit/api';
import * as schema from './schema';

const { TRIGGERS_SQL, ...tables } = schema;
let ddl: string[] = [];
let db: DatabaseSync;

beforeEach(async () => {
  if (ddl.length === 0) {
    const prev = await generateSQLiteDrizzleJson({});
    const cur = await generateSQLiteDrizzleJson(tables);
    ddl = await generateSQLiteMigration(prev, cur);
  }
  db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  for (const s of ddl) db.exec(s);
  for (const t of TRIGGERS_SQL) db.exec(t);
  db.exec("INSERT INTO users (id, username, password_hash, created_at) VALUES (1,'a','x',0),(2,'b','x',0),(3,'c','x',0)");
  db.exec("INSERT INTO leagues (id, name, invite_code, admin_user_id, season, max_managers, created_at) VALUES (1,'L','INV',1,'2026',2,0)");
  db.exec("INSERT INTO league_members (league_id, user_id, team_name, color, joined_at) VALUES (1,1,'A','#f00',0),(1,2,'B','#0f0',0)");
  db.exec("INSERT INTO players (id, api_id, name, club, position, updated_at) VALUES (1,101,'P1','X','FWD',0),(2,102,'P2','Y','MID',0)");
});

describe('schema DDL', () => {
  it('creates all tables', () => {
    const names = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map((r) => (r as { name: string }).name);
    expect(names).toEqual(expect.arrayContaining(['users','sessions','leagues','league_members','players','matchdays','fixtures','player_stats','squad_players','lineups','lineup_players','transfers','trade_offers','trade_offer_items','matchday_scores']));
  });
  it('blocks second owner of same player in a league', () => {
    db.exec("INSERT INTO squad_players (league_id, player_id, user_id, acquired_via, acquired_at) VALUES (1,1,1,'pick',0)");
    expect(() => db.exec("INSERT INTO squad_players (league_id, player_id, user_id, acquired_via, acquired_at) VALUES (1,1,2,'pick',0)")).toThrow(/UNIQUE|PRIMARY/);
  });
  it('blocks joining a full league', () => {
    expect(() => db.exec("INSERT INTO league_members (league_id, user_id, team_name, color, joined_at) VALUES (1,3,'C','#00f',0)")).toThrow(/league_full/);
  });
  it('rejects max_managers above 5', () => {
    expect(() => db.exec("INSERT INTO leagues (name, invite_code, admin_user_id, season, max_managers, created_at) VALUES ('M','I2',1,'2026',6,0)")).toThrow(/CHECK/);
  });
  it('rejects squad rows for non-members', () => {
    expect(() => db.exec("INSERT INTO squad_players (league_id, player_id, user_id, acquired_via, acquired_at) VALUES (1,2,3,'pick',0)")).toThrow(/FOREIGN KEY/);
  });
  it('caps squad at 15', () => {
    const ins = db.prepare("INSERT INTO players (id, api_id, name, club, position, updated_at) VALUES (?,?,?,?,?,0)");
    const own = db.prepare("INSERT INTO squad_players (league_id, player_id, user_id, acquired_via, acquired_at) VALUES (1,?,1,'pick',0)");
    for (let i = 10; i < 25; i++) { ins.run(i, 1000 + i, 'p' + i, 'Z', 'MID'); own.run(i); }
    ins.run(99, 1999, 'extra', 'Z', 'MID');
    expect(() => own.run(99)).toThrow(/squad_full/);
  });
  it('rejects self trade and bad position', () => {
    db.exec("INSERT INTO matchdays (id, season, round, sort_order, first_kickoff, lock_at) VALUES (1,'2026','R1',1,0,0)");
    expect(() => db.exec("INSERT INTO trade_offers (league_id, matchday_id, from_user_id, to_user_id, created_at) VALUES (1,1,1,1,0)")).toThrow(/CHECK/);
    expect(() => db.exec("INSERT INTO players (api_id, name, club, position, updated_at) VALUES (5,'x','y','WB',0)")).toThrow(/CHECK/);
  });
});
