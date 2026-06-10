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
- `npm run verify:clone-integration` (Phase 6 smoke check for integration surface)
- `npm test`

## Moving to Real Neon

Set `NEON_MOCK=false` + provide a real `NEON_API_KEY` (with project creation permissions). The exact same code paths are used.

## Next (after foundation gate is verified)

See the full phased plan for making DataSync ready for a bolt.new clone app (including external integration surface, mini-blitz/WebContainer glue for live previews, real Supabase auth, AI agent, auth+storage templates, rows/SQL, usage, admin, production, and end-to-end clone host patterns):

**→ [BOLT_CLONE_READINESS_PHASES.md](./BOLT_CLONE_READINESS_PHASES.md)**

High-level remaining items (now organized into 6 phases + cross-cutting):
- External APIs + safe connection exposure + injection examples for a parent clone
- Real Supabase auth swap (dev JWT is foundation-only)
- Full rows browser + safe DML, guarded SQL editor
- AI Database Agent (propose only, via guarded tools/migrations)
- Supabase Storage + file metadata generator, auth templates ("Add Login" that create profiles + RLS in the user's Neon DB)
- Admin surfaces + real usage tracking + delete lifecycle
- Example generated app connection code (server-only client + public envs)
- Phase 5: Auth templates ("Add Login"), Supabase Storage + metadata/RLS in user DB, RLS policy generator (implemented and working)
- Polish, realtime, production (real Neon), full clone integration with the mini-blitz embed runtime

The foundation (provisioning, encrypted secrets, migration engine with danger guards, schema inspector, audit, provider abstraction) is complete and verified.

This codebase follows the complete architectural plan. Do not cut corners on the core loop: all user DB changes go through the migration engine; secrets are envelope-encrypted; applies are guarded.

## Quick Links for Clone Integration Work
- Phases & verification criteria: `BOLT_CLONE_READINESS_PHASES.md` (Phase 1 complete, Phase 2 started)
- Core engine: `lib/migration-engine.ts`, `lib/providers/neon.ts`, `lib/schema-inspector.ts`, `lib/crypto.ts`
- Public surface (Phase 1): `app/api/databases/create` + `.../[id]/connection-for-app`, `lib/connection-for-app.ts`
- Auth (Phase 2): Supabase primary via `lib/supabase.ts` + `lib/auth.ts`. Login page at `/login`. `DEV_AUTH_ENABLED` gate.
- Dashboard tabs (many are ready; some placeholders): `app/projects/[id]/database/*`
- mini-blitz embed (runtime for previews): sibling `mini-blitz/advanced/src/embed/` (MiniBlitzHandle now exposes `writeFile` for Phase 6 DB injection; postMessageBridge) — see `examples/bolt-clone-host/README.md` for full wiring.
- Full end-to-end clone host example: `examples/bolt-clone-host/README.md` (Phase 6) — demonstrates API calls, MiniBlitzEmbed + writeFile injection of server-only DB clients, shared Supabase auth, "Manage DB" deep links, auth/storage templates, etc.
