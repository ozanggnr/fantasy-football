# Fantasy Football (private league)

A Champions-League-style fantasy football game for a small group of friends. Two to five managers share a private league. Each one builds a squad of real UEFA Champions League players, sets a lineup before every matchday, and earns points from what those players do on the pitch. A weekly winner and a season table decide who wins bragging rights.

It is built for phones first. It installs to the home screen as a PWA, updates live while it is open, and runs as a single small server with one database file. There is no public sign-up funnel, no payments and no ads. It is a game for a group of friends.

## The game

### Leagues

- A manager registers with a username and password and either creates a league or joins one.
- A league has a six-character invite code. The creator shares it once and every friend uses the same code.
- A league holds 2 to 5 managers. Each manager picks a team name and a colour.
- Leagues belong to a season, such as 2026-27, and follow that season's matchdays.

### Squads

Every manager builds a squad of 15 real players:

| Position | Players |
|---|---|
| Goalkeeper | 2 |
| Defender | 5 |
| Midfielder | 5 |
| Forward | 3 |

Three rules decide who can own whom:

- **First come, first served.** A player belongs to at most one manager per league. The first manager to pick a player owns him. The database enforces this with a unique constraint, so two managers picking at the same moment cannot both win.
- **Budget.** Every manager starts with 100.0m. Each player has a fixed price, and a squad may never cost more than the budget.
- **Club limit.** At most 4 players from the same real club.

Prices are whole tenths of a million. They come from the player's position plus a premium for the biggest clubs, and they stay fixed once a player is stored. Photos and shirt numbers come from the data provider.

### Lineups

Before each matchday a manager picks 11 starters and 4 ordered substitutes from the squad:

- Exactly one goalkeeper starts.
- The 11 follow one of 16 formations: 3-4-3, 3-5-2, 3-4-1-2, 3-1-4-2, 4-4-2, 4-3-3, 4-5-1, 4-2-3-1, 4-1-4-1, 4-2-2-2, 4-3-2-1, 4-4-1-1, 4-1-2-1-2, 5-3-2, 5-4-1 and 5-2-3.
- Every lineup keeps at least 3 defenders, 2 midfielders and 1 forward.
- One starter is the **captain** (points count double) and another is the **vice-captain**, who takes the armband if the captain does not play.
- Players can be moved by dragging them on the pitch or by tapping one and then another.
- A lineup is confirmed explicitly. If a manager never confirms, the last confirmed lineup carries over to the next matchday, and the screen warns about it.

### Lock

When the first match of a matchday kicks off, that matchday locks. From then on, lineups, transfers and trades are closed until the next matchday. Pending trade offers are marked expired. Every rule that checks the lock runs inside the same database transaction as the change itself, so nothing slips through at the deadline.

### Changing the squad

There are two ways to change a squad.

**Free-agent transfers.** A manager swaps one of their players for an unowned player of the same position. Each manager gets 2 per matchday. The swap must keep the budget and the club limit.

**Trades.** A manager offers a swap to another manager: up to 3 players each way. The other manager can accept or reject, and the sender can withdraw. When an offer is accepted, the swap happens in one transaction that checks everything again: both sides still own the players, both squads keep the right position counts, the budget and the club limit hold, and the matchday is open. If any of this changed since the offer was made, the offer is marked stale and nothing moves. Trades do not use up free-agent transfers.

Over-limit squads are allowed to shrink: a swap that does not make the budget or club limit worse is always legal.

### Scoring

Points come from real match statistics:

| Event | Points |
|---|---|
| Playing up to 59 minutes | 1 |
| Playing 60 minutes or more | 2 |
| Goal, goalkeeper or defender | 6 |
| Goal, midfielder | 5 |
| Goal, forward | 4 |
| Assist | 3 |
| Clean sheet (60+ minutes), goalkeeper or defender | 4 |
| Clean sheet (60+ minutes), midfielder | 1 |
| Every 3 saves, goalkeeper | 1 |
| Penalty saved | 5 |
| Penalty missed | -2 |
| Yellow card | -1 |
| Red card | -3 |
| Own goal | -2 |
| Every 2 goals conceded, goalkeeper or defender | -1 |

The captain's total is doubled. All of these values live in one file, so changing a rule means changing one line.

**Automatic substitutions.** After a matchday, every starter who did not play is replaced by the first substitute, in the manager's priority order, who did play and who still keeps the lineup legal. A goalkeeper is replaced only by a goalkeeper, and no replacement may take the lineup below 3 defenders, 2 midfielders and 1 forward. If the captain did not play, the vice-captain gets the double points.

**Manual overrides.** If the data provider gets a statistic wrong, an administrator can set a player's points for a fixture by hand. The override replaces the computed points and is recorded on the stat line.

### Tables

- A **matchday table** ranks managers by points in that matchday. Its winner is the weekly winner.
- The **season table** adds up every matchday.
- Every score comes with a breakdown: points per player, substitutions made, and who held the captaincy.

## How it is built

### Overview

```
┌────────────────────────── one Node process ──────────────────────────┐
│  Fastify API  ──  SSE stream  ──  built web app (static files)       │
│       │                                                              │
│  feature modules (auth, leagues, squad, lineup, transfers, trades,   │
│  scoring, leaderboard, admin, events)                                │
│       │                                                              │
│  SQLite (WAL) via Drizzle        scheduler: data sync, nightly backup│
└──────────────────────────────────────────────────────────────────────┘
          ▲                                   │
   browsers (PWA)                    API-Football (several keys)
```

One server process does everything: it answers the JSON API, streams live events, serves the web app, and runs the background jobs. There is no queue, no cache server and no second service. The traffic of a friends league is tiny, so a single SQLite file is fast enough and far simpler to run and back up.

### Repository layout

| Path | What lives there |
|---|---|
| `packages/shared` | Everything both sides must agree on: Zod schemas, formations, squad and lineup limits, scoring constants, price rules. |
| `apps/server` | The API. One folder per feature under `src/modules/<feature>/`, each with thin `routes` and a `service` holding the rules. |
| `apps/web` | The React app: routes, components, and a typed API client. |
| `e2e` | Playwright tests that drive the real app in a mobile and a desktop browser. |
| `docs/adr` | Written records of the main design decisions. |

### Server

- **Fastify 5 on Node 22**, TypeScript in strict mode.
- **Zod at every boundary**: request bodies and parameters, data from the football API, and environment variables. The same schemas are shared with the web app.
- **Routes stay thin**: parse the request, call a service, return the result. All business rules live in the services.
- **Every write is one transaction.** SQLite runs writers one at a time (`BEGIN IMMEDIATE`), so a "check, then write" rule such as the squad quota, the lock or a trade re-check cannot be raced.
- **Scoring is a pure function.** It takes a lineup and the stat lines and returns points and a breakdown. It touches no database, which makes it easy to test exhaustively.
- **Live updates use Server-Sent Events.** The server sends small hints such as "a trade offer arrived in league 3", and the app refreshes that league and shows a toast. The browser reconnects by itself after a drop.

### Data model

SQLite, accessed through Drizzle, with migrations kept in the repository.

| Table | Purpose |
|---|---|
| `users`, `sessions` | Accounts and login sessions. |
| `leagues`, `league_members` | Leagues, their invite codes, and each manager's team name, colour and formation. |
| `players` | Every real player once: club, position, price, shirt number, photo. |
| `squad_players` | Who owns whom. `UNIQUE(league_id, player_id)` guarantees one owner. |
| `matchdays`, `fixtures` | The calendar and the matches in it. |
| `player_stats` | One line per player per fixture, with an optional override. |
| `lineups`, `lineup_players` | A manager's starters, bench order, captain and vice for a matchday. |
| `transfers` | The free-agent swaps used. |
| `trade_offers`, `trade_offer_items` | Offers and the players on each side, with a status: pending, accepted, rejected, cancelled, expired or stale. |
| `matchday_scores` | The computed result of each manager per matchday, with its breakdown. |

Lineups and trade items are normalised into their own tables instead of JSON columns. That gives foreign keys to players, uniqueness inside a lineup, and simple queries such as "which pending offers include this player?", which is how an offer becomes stale when a player changes owner.

### Real data

Two providers feed the game:

- **football-data.org** (free, 10 requests a minute) supplies the calendar, the results and the squads of every club, including the current season. It has no player statistics, so when it is the calendar source, an administrator enters the statistics of each match by hand and the matchday is scored from those.
- **API-Football** supplies player statistics and injury lists. Its free plan only serves older seasons, so for the current season it needs a paid key.

**Switching to a paid API-Football key.** Set `CALENDAR_SOURCE=api-football` and restart. On the next start the server fetches fixtures and squads from API-Football and matches them to what is already stored by club, kickoff time and player name. Matched rows keep their identity, so squads, lineups, prices and trades survive, and only their provider id changes. Players it cannot match are added as new players. From then on, player statistics are fetched after each match and scored automatically, with no administrator entry.

Injuries are checked once per matchday, 24 hours before its first match. Each manager who owns a doubtful player gets a toast if connected, and the player shows a red mark on the pitch and bench until the matchday ends. If the injury source cannot be read, the check is retried every three hours until the matchday locks and nothing else is affected.

The API-Football free plan allows 100 requests a day per key, so the server treats requests as a budget:

- Several keys can be configured and are used as one pool. When a key is spent for the day or hits the per-minute limit, the next key takes over, and the spent key rests until it is allowed again.
- Players and prices are stored once per club and are not fetched again. A later sync only asks for clubs that are still missing, so a stopped sync resumes where it left off.
- Fixtures and match statistics are synced on a schedule, and points are computed once a match is final.
- A background scheduler runs the jobs inside the same process. A nightly job also copies the database to a backup file and keeps the newest copies.

### Web app

- **React 19, Vite, TanStack Router and Query, Tailwind CSS v4.**
- **Mobile first.** Every screen is designed at phone width first. The bottom tab bar holds the main screens: club, market, trades and table.
- **The pitch** shows the lineup with player photos, shirt numbers and captain marks. Players move by drag and drop (dnd-kit) or by tap.
- **The market** lists free players with their price, shows the budget left, and explains why a pick is blocked (budget, club limit, owned, or squad full).
- **Installable.** A web manifest and a service worker let phones add it to the home screen and open it like an app.
- **Accessible.** Controls have real names, state changes are announced through live regions, and every screen is checked automatically against WCAG 2.2 AA.

### Security

- Passwords are hashed with scrypt and are never stored or logged in clear text.
- A login creates a random session token. Only a hash of it is stored in the database, and the browser holds it in an `httpOnly`, `SameSite=Lax` cookie that is `Secure` in production. Sessions last 30 days, so friends do not sign in on every visit.
- Sign-in and registration are rate limited per address.
- Every league route first checks that the caller is a member of that league. Ownership, quotas and locks are checked inside the transaction that writes.
- Responses carry a strict Content Security Policy, `nosniff`, no framing and no referrer, and API responses are never cached.
- Administrator actions (data sync, stat corrections) are available only to usernames on an allow list.
- Secrets live only in environment variables and are never committed.

### Testing

- **Unit and integration tests** use an in-memory SQLite database and cover the rules that matter most: squad quotas, budget and club limits, lineup validity, the lock, transfers, trades, scoring, automatic substitutions and the leaderboard. They include race cases: two managers picking the same player, a trade against a transfer, and actions after the lock. Server coverage is above 90 percent with an 80 percent gate.
- **End-to-end tests** run the real built app in a phone-sized and a desktop browser. They cover picking players, confirming a lineup, drag and drop, a full trade between two managers, live toast notifications, the install manifest and service worker, and an automated accessibility scan of every screen.
