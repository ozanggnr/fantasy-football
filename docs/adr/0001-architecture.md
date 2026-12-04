# ADR 0001: Architecture

- Status: accepted
- Date: 2026-12-03

## Context
A private fantasy league for 4–5 friends. Traffic is tiny: a few users, bursts around lineup deadlines and match nights. The app must feel fast on phones and be cheap and simple to run. The user asked for SQLite, Node.js or faster, and a modern UI.

## Decision
- **One Node 22+ process** serves the JSON API, Server-Sent Events and the built SPA. There are no microservices, no Redis and no queue.
- **SQLite in WAL mode** through `better-sqlite3`, which is synchronous and very fast for this size. Drizzle ORM provides typed queries and drizzle-kit migrations.
- **Write transactions use `BEGIN IMMEDIATE`** (better-sqlite3 `db.transaction(fn).immediate()`). SQLite then serializes writers, so the "check, then write" rules (quotas, lock, trade re-validation) are race-free without extra locking.
- **Fastify 5** for HTTP. Zod validates every boundary, and the schemas are shared with the web app through `@ffp/shared`.
- **Server-Sent Events** carry trade offers, lock countdown and live points. The traffic is one-way, so WebSockets aren't needed.
- **In-process scheduler (`croner`)** syncs API-Football within a daily request budget (free tier: 100 requests per day).
- **Frontend**: React 19 + Vite + TanStack Router/Query + Tailwind v4 + Motion + dnd-kit. It is an installable PWA.
- **Monorepo**: pnpm workspaces with `packages/shared`, `apps/server` and `apps/web`.

## Consequences
- Scaling is vertical only. That is fine for one league and easily fine for dozens.
- Deployment needs persistent disk for the `.db` file (a Fly.io volume or a VPS). Back the file up with `sqlite3 .backup` nightly.
- If writers ever contend, `BEGIN IMMEDIATE` plus `busy_timeout = 5000` is enough at this scale.
