# ADR 0002: Data model, invariants, formations, scoring source

- Status: accepted
- Date: 2026-12-03
- Schema: `apps/server/src/db/schema.ts` · Rules: `packages/shared/src/`

## Invariants and where they are enforced
| Rule | DB | Service |
|---|---|---|
| A player has at most one owner per league | `squad_players` PK(league_id, player_id) | map the constraint error to 409 "already owned" |
| A league has at most `max_managers` managers (2–5) | CHECK + trigger `league_members_max` | friendly error on join |
| Squad holds at most 15 players | trigger `squad_players_max` | per-position quota 2/5/5/3 checked in the transaction |
| Squad rows, lineups, transfers and scores belong to league members | composite FK → `league_members` | none |
| One lineup per manager per matchday | UNIQUE(league_id, user_id, matchday_id) | upsert |
| Captain ≠ vice | CHECK | both must be starters |
| Starter slots 0–10, bench slots 1–4 (auto-sub order) | CHECK + UNIQUE(lineup, role, slot) | formation counts via `lineupMatchesFormation` |
| No self-trade | CHECK | none |
| Nothing changes after the matchday lock | none | `lock_at` checked inside every write transaction |

These were verified by `apps/server/src/db/schema.test.ts`: DDL generated from the schema, applied to in-memory SQLite, and the constraints exercised.

## Normalized lineups and trades
PLAN.md first sketched JSON arrays for lineups and trade offers. They are normalized into `lineup_players` and `trade_offer_items` instead. This gives foreign keys to `players`, uniqueness per lineup, and simple queries such as "which pending offers include player X?". Those queries let an offer be marked `stale` when a player changes owner.

## Formations
- A formation is an id like `4-2-3-1`, read as outfield rows from back to front. The first row is DEF, the last row is FWD, and every row in between is MID.
- Validation uses position counts. The rows only drive the pitch layout, so 4-2-3-1 and 4-5-1 need the same players (4/5/1) but render differently.
- The catalog (`packages/shared/src/formations.ts`) has 16 shapes:
  - **Four at the back:** 4-4-2, 4-4-1-1, 4-1-2-1-2, 4-2-2-2, 4-3-3, 4-2-3-1, 4-1-4-1, 4-3-2-1, 4-5-1
  - **Three at the back:** 3-5-2, 3-4-1-2, 3-1-4-2, 3-4-3
  - **Five at the back:** 5-3-2, 5-2-3, 5-4-1
- Every shape must fit the 2/5/5/3 squad, and a test enforces this. So 3-4-2-1 is excluded: it needs 6 MID under the rule above. "4-3-2" from the original request is not a valid shape (9 outfield players).
- To add a variation, add one line to `CATALOG`. The tests then prove it fits.

## Scoring source
Every point value lives in `packages/shared/src/scoring-rules.ts` (`SCORING_RULES`, which is frozen). The Phase 6 engine is a pure function that reads only from there. An admin override (`player_stats.override_points`) replaces the computed points for that player in that fixture.

## Time
Timestamps are stored as integer milliseconds UTC. `matchdays.lock_at` is precomputed on fixture sync, so lock checks are one comparison.
