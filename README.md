# DataSync

Production-grade managed database system for app builders.  
**Primary**: Neon Postgres (isolated per project)  
**Auth / Storage**: Supabase (platform + templates for generated apps)  
**ORM / Migrations**: Drizzle (explicit, reviewable SQL)  
**Foundation first** — core provisioning, schema editor, migration engine, inspection, isolation, and encrypted secrets must be 100% solid before richer features.

## Quick Start (Foundation)

1. **Prerequisites**
   - Node 20+
   - Docker (recommended) or any Postgres 16+

2. **Start the local simulator Postgres** (provides both control plane + mock user DBs)
   ```bash
   docker compose up -d
   # Wait a few seconds, then create the simulator database if it doesn't exist:
   docker exec -it datasync-postgres psql -U datasync -c "CREATE DATABASE datasync_simulator;"
   ```

3. **Environment**
   ```bash
   cp .env.example .env.local
   # Edit .env.local
   # - Generate SECRET_MASTER_KEY: node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
   # - Leave NEON_MOCK=true (default) for zero-cost real-parity local dev
   ```

4. **Install + migrate control plane**
   ```bash
   npm install
   npm run db:push          # or npm run db:migrate after generating
   ```

5. **Run**
   ```bash
   npm run dev
   # Open http://localhost:3000/dashboard
   # Click "Create Database" on the demo project
   # Go to Tables → create a table (it generates + applies a migration)
   # Go to Migrations → see the exact SQL + apply history
   # Go to Logs → full audit trail
   ```

6. **Verify foundation gate**
   ```bash
   npm run verify:foundation
   ```

## Architecture Highlights (from the approved plan)

- **Isolation**: Each AppProject gets its own Neon project (or mock schema in local PG). No shared tables between customers.
- **Secrets**: Envelope AES-256-GCM. Plaintext connection strings only exist in memory inside server-side provider calls. Never sent to browser.
- **Migrations**: Every schema change (table create, column, RLS, etc.) produces a stored migration with full SQL, checksum, status, and actor. Apply goes through a guarded engine + provider.
- **Provider abstraction**: `INeonProvider` with first-class `MockNeonProvider` (real execution against local simulator) and `RealNeonProvider` (Neon Control Plane API).
- **AI safety**: (Post-foundation) AI can only *propose* via controlled tools. All applies are human-reviewed or explicitly gated.
- **Audit**: Every meaningful action (create, migration, pause, AI proposal, row DML, etc.) is recorded with project, actor, timestamp, and structured metadata.

## Key Commands

- `npm run dev`
- `npm run db:push` / `db:generate` / `db:studio`
- `npm run verify:foundation`
- `npm test`

## Moving to Real Neon

Set `NEON_MOCK=false` + provide a real `NEON_API_KEY` (with project creation permissions). The exact same code paths are used.

## Next (after foundation gate is verified)

- Full rows browser + safe DML with audit
- Real SQL editor (read + guarded write)
- AI Database Agent (propose only, via guarded tools)
- Supabase Storage buckets + file metadata table generator
- Admin surfaces + usage tracking
- Auth templates ("Add Login") that create profiles + RLS policies in the user's Neon DB
- Example generated app connection code (server-only client + public envs)
- Polish, error states, real-time status polling, branch preview for risky migrations, etc.

This codebase follows the complete architectural plan produced in plan mode. Do not cut corners on the core loop.
