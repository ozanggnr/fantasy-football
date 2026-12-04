# Fantasy Football (private league)

A Champions-League-style fantasy game for a small group of friends: 2 to 5 managers per league, a 100.0m budget each, at most 4 players from one club, first come first served on players, trades between managers, weekly and season tables. Mobile first, installable as a PWA.

Stack: TypeScript, pnpm workspaces, Fastify + SQLite (Drizzle), React + Vite + TanStack Router/Query + Tailwind.
## Run it locally

Needs Node 22+ and pnpm 9.

```sh
pnpm install
pnpm dev                          # API on :3000
pnpm --filter @ffp/web dev        # web on :5173 (proxies /api to :3000)
```

The server does not read `.env` files. Pass settings as real environment variables (see [.env.example](.env.example) for the full list). With Node 22: `node --env-file=.env ...`, or in Docker: `--env-file .env`. Empty values count as unset.

| Variable | Meaning |
|---|---|
| `DATABASE_PATH` | SQLite file. Default `./data/ffp.db`. |
| `ADMIN_USERNAMES` | Comma-separated usernames that may use `/api/admin` (sync, stat and point overrides). |
| `API_FOOTBALL_KEY`, `API_FOOTBALL_KEY1` to `API_FOOTBALL_KEY3` | API-Football keys. Each free key allows 100 requests a day; with several, the server uses the next key when one is spent (300 a day with three). Without any key the sync endpoints answer 503. Players and prices are fetched once per club and then stay in the database; later runs only fetch clubs that are still missing. |
| `API_FOOTBALL_LEAGUE_ID`, `API_FOOTBALL_SEASON` | Default 2 (Champions League) and 2026. The free plan may only serve past seasons. |
| `WEB_DIST_PATH` | Folder with the built web app. Set in production; unset in dev. |
| `TRUST_PROXY` | `true` behind a reverse proxy so rate limits count each user. Never `true` when clients reach the server directly: they could fake their address. |
| `BACKUP_DIR`, `BACKUP_KEEP` | Nightly backup folder (default `./data/backups`) and how many copies to keep (default 14). |

## Check it

```sh
pnpm typecheck
pnpm test                          # unit + integration (in-memory SQLite)
pnpm exec vitest run --coverage    # fails under 80%
pnpm e2e                           # Playwright, mobile + desktop (first time: pnpm exec playwright install chromium)
```

## Deploy

One container serves the API and the built web app on port 3000. The database must be on a persistent volume mounted at `/data`.

```sh
docker build -t ffp .
docker run -d --name ffp -p 3000:3000 -v ffp_data:/data \
  -e ADMIN_USERNAMES=yourname -e API_FOOTBALL_KEY1=... -e API_FOOTBALL_KEY2=... ffp
```

Rules for any host:

- **Exactly one instance.** SQLite is one file on one volume. The scheduler (stats sync, backups) and live SSE connections run inside the process, and two copies would double every job.
- **HTTPS in front.** The session cookie is `Secure` in production, so login only works over HTTPS (or on localhost). Set `TRUST_PROXY=true` when the host puts a proxy in front.
- **Keep the machine on.** Do not use scale-to-zero: it would pause the scheduler and drop live connections.

[fly.toml](fly.toml) is a ready config for Fly.io (one machine, a `/data` volume, health check). Use it or any other host that runs the Dockerfile.

List your own username in `ADMIN_USERNAMES` to manage sync and overrides.

## Backups

At 03:30 server time the server copies the live database to `BACKUP_DIR` as `ffp-YYYYMMDD-HHMMSS.db` (SQLite's online backup, safe while the app runs) and deletes all but the newest `BACKUP_KEEP`. Backups sit on the same volume as the database, so they protect against bad data and mistakes, not against losing the volume. Copy them off the machine now and then:

```sh
fly ssh sftp get /data/backups/ffp-20261204-033000.db      # Fly
docker cp ffp:/data/backups ./ffp-backups                   # Docker
```

Restore: stop the app, replace `ffp.db` with a backup (delete `ffp.db-wal` and `ffp.db-shm` next to it), start the app. Migrations run on every start.

## Updating

Deploy the new image. Database migrations apply automatically at startup. Copy the latest backup off the machine first if you want a restore point.
