# DataSync — Bolt.new Clone Readiness Phases

**Goal**: Make DataSync (Supabase + Neon managed DB platform) + the mini-blitz runtime fully ready so a Bolt.new-style clone site can 100% integrate and function end-to-end.

This builds directly on the completed foundation (crypto, Neon provider Real+Mock with full parity, migration engine with danger detection + checksum + guarded apply, schema inspector, provisioning state machine, audit, ownership, basic dashboard + Tables/Migrations/Logs/Overview, verify:foundation).

**Core Principles (from original spec)**:
- Every change to a user's DB goes through the migration engine (no raw SQL bypass).
- Secrets (connection strings) are envelope-encrypted at rest; plaintext only in memory on server inside provider calls.
- AI (or user) can inspect/propose; applies are always guarded/reviewed.
- Strong isolation: one Neon project (or mock schema) per AppProject.
- Supabase for platform auth + optional generated-app auth/storage/templates.
- UX: one-click "Create Database", "Add Login", "Ask AI to update database" that hides complexity.
- The clone site (the "bolt.new clone") will own the AI chat + project model + preview pane. DataSync provides the DB backend. mini-blitz (advanced) provides the embeddable WebContainer runtime (MiniBlitzEmbed + imperative handle for loadProject/getFiles/applyPatch/runCommand + write capabilities).

**Current State (Phase 6 complete)**:
- All Phase 6 todos completed (see below).
- Extended embed handle with `writeFile` + postMessage support.
- Comprehensive reference host example + guide in `examples/bolt-clone-host/README.md` (covers full wiring, injection, events, production notes, and final 19-requirements audit).
- Added `scripts/verify-clone-integration.ts` + npm script.
- Events documented via Supabase Realtime + webhook stub ideas.
- Production notes, security model, and deployment guidance added.
- Final audit against original 19 requirements completed (all core items satisfied; polish items documented).
- Phases 1-5: Complete (see previous sections)
- **Phase 6 started**:
  - Extended `MiniBlitzEmbed` handle (`mini-blitz/advanced/src/embed/MiniBlitzEmbed.tsx`) and `postMessageBridge` to expose `writeFile(path, content)` — critical for direct, precise injection of server-only DB clients, env files, etc. from the parent clone.
  - Created comprehensive reference implementation + guide: `datasync/examples/bolt-clone-host/README.md`
    - Full architecture overview
    - Minimal host example code (React + embed) showing:
      - Shared Supabase auth + token passing
      - Calling DataSync `/create` + `/connection-for-app`
      - Using `handle.writeFile` (new) to inject `app/lib/db.server.ts` + safe connection
      - "Manage Database" deep link
      - Stubs for auth templates, AI propose, etc.
    - Injection best practices and security notes
    - Testing the full loop (provision → inject → query in preview → manage in DataSync)
  - Updated main README and integrations README with pointers.
  - Cross-cutting: writeFile now available for all previous phases' use cases.
- Phase 1–4: Complete (see previous updates)
- **Phase 5 started**: Auth templates, Storage, RLS generator.
  - Extended `lib/migration-engine.ts` with `generateAuthProfilesSQL`, `generateStorageMetadataTableSQL`, `generateRLSPolicySQL`.
  - New actions in `app/actions/database.ts`: `enableAuthTemplate`, `createStorageBucket` (creates real Supabase bucket via service role + metadata table + RLS migration in user's Neon DB), `generateRLSPolicy`.
  - All three tabs fully implemented:
    - **Auth**: One-click templates for email/password, magic-link, basic-rls that create profiles + RLS policies in the *user's* isolated Neon DB (via pending + auto-applied migration for UX).
    - **Storage**: Create bucket form (public/private), lists buckets, generates storage_files metadata table with RLS in Neon.
    - **Security/RLS**: Form to generate and apply custom RLS policies as migrations.
  - All changes audited and go through the guarded migration system.
  - Uses existing Supabase service client and user's DB executor.
- Phase 1: Complete (external APIs + safe connection injection for clone + mini-blitz patterns)
- Phase 2: Substantial (Supabase primary, dev gated, login page, middleware enforcement, shared identity support)
- Phase 3: Complete (full Rows browser with safe DML+audit, guarded SQL editor, Settings with delete/usage, enhanced Overview)
- **Phase 4 started**: AI Database Agent implemented.
  - `lib/ai-db-agent.ts`: generateDatabaseProposal using xAI with strict safety prompt + JSON output.
  - `app/actions/ai.ts`: proposeDatabaseChange that inspects schema, calls agent, creates **pending** migration, audits `ai.proposal.created`.
  - New "AI Assistant" tab in the database dashboard with prompt form and recent proposals list.
  - API surface at `POST /api/databases/[id]/propose` for the clone's AI to call (auth via Supabase token).
  - All proposals go through the existing guarded migration system (review in Migrations tab using ApplyMigrationButton + danger confirm). Audits `ai.proposal.applied` on apply.
- Phase 1 fully complete (APIs, connection injection, mini-blitz patterns).
- Phase 2 started: Dev auth is now gated behind `DEV_AUTH_ENABLED` (default true for backward compatibility). Supabase is primary path in `getCurrentUser` / `getCurrentUserFromRequest`.
- Middleware now redirects unauthenticated users on protected routes to `/login`.
- New `/login` page with real Supabase email/password sign-in + dev login button (when enabled).
- Browser Supabase client added.
- Dashboard + New Project pages no longer unconditionally auto-dev-login (protected by middleware).
- .env.example updated with guidance for shared Supabase identity with your clone.
- Hard-coded dev assumptions reduced; verify script annotated.
- Phase 1 core deliverables implemented: Supabase server + service clients, auth layer that accepts Supabase access tokens (for clone calls) + dev fallback, two new Route Handlers (`/api/databases/create` and `/api/databases/[id]/connection-for-app`), rich safe connection + example code generator, ownership/project mapping for external callers, detailed injection patterns for MiniBlitzEmbed.
- Type check clean.
- All foundation safety (encryption on create, migration engine, audit, ownership) is reused unchanged.
- See `integrations/README.md` and the new API routes for exact usage from a clone.
- Git: https://github.com/jerekel87/DataSync.git (clean on main, foundation commit).
- Strong: provisioning, migrations (generate/review/apply/rollback statuses), encryption, provider abstraction, inspector, audit, core UI tabs that work, dashboard, buttons with live states.
- Placeholders / missing for full clone: external APIs, connection injection helpers, real Supabase auth, rows/SQL editors, AI agent, auth/storage/RLS templates, delete, usage, admin, example app code, and the glue to mini-blitz embed.
- Runtime (WebContainer power like Bolt): Lives in sibling `mini-blitz/advanced/` (MiniBlitzEmbed forwardRef with `MiniBlitzHandle`, postMessageBridge, writeFile via hook, EnvPanel, etc.). Previously extracted/pushed to its own repo (mini-blitz-pro). The clone will embed this.
- No current cross-repo glue or public surface for a host clone to call.

Phases are designed to be incremental. Early phases deliver **usable integration** (a clone can provision a DB for a project and safely use it in a live preview). Later phases deliver the full "Bolt Database" dashboard power + AI + templates.

---

## Phase 1: External Integration Surface + Safe Connection Exposure (Minimum Viable "Connect")

**Goal**: A separate Bolt clone app can provision an isolated DB for one of its projects (via API call authenticated with Supabase) and receive everything needed to make a generated app talk to that DB — without leaking secrets to the browser or client bundle. Basic injection into a mini-blitz preview must be possible.

**Success Criteria**:
- Clone calls an endpoint with (supabaseUserId, appProjectId or equivalent) → DB is provisioned (or returned if exists) in DataSync.
- Clone receives safe config: guidance for server-only `DATABASE_URL`, limited public info, and copy-paste example code for server components, Route Handlers, Drizzle, @neondatabase/serverless, and (optionally) Supabase client with RLS.
- Using `MiniBlitzHandle` (or postMessage), the clone can write server-only files (e.g. `lib/db.ts`, `.env` for server, or a `app/db.server.ts`) into the live WebContainer project so `npm run dev` in the preview can actually query the DB.
- All existing foundation safety (encryption, migration-only changes, audit) remains.
- Works end-to-end with `NEON_MOCK=true` (and ready for real).

**Key Work**:
1. **Add public/consumable API surface** (new or under `app/api/datasync/...` or `app/api/projects/...`):
   - `POST /api/databases/create` (or `createDatabaseForProject` exposed safely): body includes `appProjectId`, optional name, and validated Supabase user context. Returns `{ success, instance, databaseId }`.
   - `GET /api/databases/[databaseId]` or by project: status, neonProjectId (masked), host, etc. (no secrets).
   - `POST /api/databases/[id]/pause|resume`.
   - Dedicated connection helper: `GET /api/databases/[id]/connection-for-app` (server-to-server only, or returns opaque token + instructions; never the raw URL in a browser-callable way). Or a server action that trusted clone backends can call.
   - Consider a small "DataSync client" helper lib (or just documented fetch patterns + service role key for trusted callers).

2. **Supabase auth for external calls (first step toward full swap)**:
   - Add `lib/supabase.ts` server client (using `@supabase/ssr` + service role where needed).
   - New helper: `getCurrentUserFromSupabase(requestOrCookies)` that validates Supabase JWT (access token) and falls back to current dev JWT for local dev.
   - Update `getCurrentUserOrThrow`, `requireProjectOwnership` etc. to accept either.
   - Middleware: begin accepting Supabase session cookies or Authorization: Bearer.
   - Update `app/api/dev-login` to remain for pure foundation testing but document it as dev-only.

3. **Safe connection + example code generator** (new file `lib/connection-for-app.ts` or in actions):
   - `getSafeConnectionInfo(databaseInstanceId)`:
     - Decrypts internally (server only).
     - Returns:
       - `serverOnly: { databaseUrl: string, instructions: "Use only in server components / Route Handlers / server actions. Never import in 'use client'." }`
       - `publicInfo: { host, databaseName, roleName, region, status }`
       - `recommendedClients: { neonHttpExample, drizzleExample, prismaExample?, supabaseAlternative? }`
       - `envExample: "DATABASE_URL=..."` (with warning).
       - For RLS-ready: notes on using Supabase anon key + user JWT if they later enable auth templates.
   - Expose via the API above + a nice UI section (even if minimal) under Overview or a new "Connect" sub-tab: "Copy integration code for your generated app".
   - Document patterns for server-only (e.g. `app/lib/neon.server.ts` that does `import 'server-only'`).

4. **Glue examples for mini-blitz / WebContainer injection** (in DataSync README + perhaps a new `examples/` or `integrations/` folder):
   - Code snippets showing a parent clone:
     ```ts
     const dbInfo = await fetchDataSyncConnection(...);
     const handle = embedRef.current;
     await handle.writeFile?.('app/lib/db.server.ts', generateServerClient(dbInfo.serverOnly.databaseUrl));
     // or append to .env, or use applyPatch with a prompt like "add neon connection using this url but keep it server only"
     await handle.runCommand('npm run dev'); // if needed
     ```
   - Note: `MiniBlitzHandle` currently exposes `loadProject`, `getFiles`, `applyPatch`, `runCommand`, `focusFile`, `exportProject`. Internal hook has `writeFile`. May need a small extension (add `writeFile` to the public handle + postMessage support) — coordinate with mini-blitz side.
   - Example of safe server file that works in a Vite/Next preview inside WC.

5. **Ownership & project mapping**:
   - Decide on the ID contract between clone and DataSync: clone's "project id" becomes DataSync `appProjectId` (or a mapping table). Enforce via Supabase user id.
   - Update dashboard/create flows to support externally created projects (the existing auto-seed is fine for dev).

6. **Verification**:
   - New script or test: `npm run verify:integration` that simulates a clone caller (using dev auth first, then Supabase JWT).
   - Manual: Spin up DataSync + a tiny test host (or use curl with dev token) → provision → inspect in DataSync UI → manually simulate writing a file into a mini-blitz project that then successfully connects (against mock).
   - `verify:foundation` still passes.

**Dependencies / Risks**: None on the runtime side yet (we can use mocks or direct file writes). Real Supabase JWT validation can be added incrementally.

**Estimated "clone can do basic thing"**: After this phase, yes — a Bolt clone's AI can say "I'll add a database for you", call the endpoint, inject a working server DB client into the preview project, and the user sees queries succeed in the live preview while the full DataSync dashboard is available for schema work.

---

## Phase 2: Real Supabase Auth Swap + Shared Identity

**Goal**: DataSync is a first-class citizen in a Supabase-powered clone. Users log in once (via the clone or Supabase), and ownership/isolation works end-to-end with real JWTs. Service-to-service calls from the clone backend are supported safely.

**Success Criteria**:
- Dev JWT path is optional/dev-only; primary path uses Supabase sessions.
- `getCurrentUser`, middleware, actions, and new API routes all validate Supabase access tokens (and map to the `users` table).
- Projects created from the clone appear correctly in DataSync (and vice versa if needed).
- Ownership checks pass for real users.
- Admin role still works for future admin surfaces.

**Key Work**:
- Fully implement Supabase server client helpers (build on the partial work started in Phase 1).
- Replace or augment jose session creation with Supabase `createServerClient` + `getUser()`.
- On first login (or via webhook/edge function), upsert into the local `users` table.
- Update `devLogin` to be gated behind `NODE_ENV !== 'production'` or a flag.
- Document environment setup for real Supabase project (anon + service role).
- For clone backend calls: support `Authorization: Bearer <service-role>` or a restricted key with additional project ownership checks.
- Test with real Supabase local (`supabase start`) or hosted.
- Update all places that currently hardcode 'dev-user-1'.

**Dependencies**: Phase 1 auth helpers.

---

## Phase 3: Complete the Core Database Dashboard (Rows, SQL, Delete, Basic Usage/Settings)

**Goal**: All 10 tabs in the Database layout are functional (not just scaffolding). Users (and the clone's "Manage DB" link) get a full-featured, safe Bolt Database-style experience for schema + data.

**Success Criteria**:
- Rows tab: Browse any table, filter/paginate, insert row form, update, delete (with WHERE safety + full audit `row.inserted/updated/deleted`).
- SQL Editor: Execute arbitrary reads safely; writes require explicit confirm + go through danger detection + audit (`sql.executed`).
- Settings: Wire pause/resume/delete (call provider.deleteProject, set status `deleting`, audit). Basic usage numbers (even if from mock or stubbed `getUsage`).
- Overview and other tabs enhanced with live row counts, last migration, usage summary.
- All actions still create proper migrations or audit entries; no bypass of the engine where schema changes are involved.
- Error states, loading, empty states polished.

**Key Work** (map to existing placeholder pages):
- `app/projects/[id]/database/rows/page.tsx` + server actions for safe DML (use a small DML helper that adds audit and basic guards, e.g. no mass delete without limit/confirm).
- `app/projects/[id]/database/sql/page.tsx` + execute action (read path free, write path guarded like ApplyMigrationButton).
- Enhance `settings/page.tsx` + add `deleteDatabase` action in `actions/database.ts` (use provider + careful cleanup of secrets, mark instance).
- Wire `usageMetrics` on provisioning, migration apply, row ops (increment counters).
- Call provider `getUsage` periodically or on status checks (Real provider can later hit Neon consumption API; mock can simulate).
- Update inspector or add light data sampling for rows preview.
- Add "Refresh schema" / polling improvements.

**Dependencies**: Phase 1 (so external clone users see the full power when they click "Manage database").

---

## Phase 4: AI Database Agent (Guarded Inspect → Propose → Review → Apply)

**Goal**: The "Ask AI to update database" experience from the original spec. The clone's AI (or a dedicated DB AI pane) can drive schema evolution safely through DataSync.

**Success Criteria**:
- New "AI" surface (tab, or callable from clone via API + embed): user or clone AI gives natural language ("add a comments table with relations to posts", "add RLS so users see only their own todos").
- System inspects current schema (via `inspectSchema`), builds context, calls xAI/Grok (or configured LLM; env has `XAI_API_KEY` placeholder) with a strict "surgical patch" or "generate exact CREATE/ALTER SQL + description" prompt.
- Returns a proposal: structured (tables/columns to add/change) or raw SQL.
- Engine turns proposal into a `pending` migration record (or multiple).
- UI shows diff / generated `sqlUp`, danger warnings, "Apply" (re-uses the existing guarded `ApplyMigrationButton` + `applyMigration`).
- Full audit: `ai.proposal.created`, `ai.proposal.applied`.
- Never executes directly; always human (or explicit clone "approve") review step.
- Rollback path supported via existing migration status.

**Key Work**:
- `lib/ai-db-agent.ts` (or `lib/ai/database-agent.ts`): `generateDatabaseProposal(prompt, schemaSnapshot, existingMigrations?)`.
- Server action or Route Handler that the clone can also call: `proposeDatabaseChange(appProjectId, prompt)`.
- UI component (reusable): `DatabaseAiPanel` or integrate into existing Tables/Migrations (similar to how mini-blitz has AiPatchPanel).
- Use the existing `createPendingMigration` + `generateCreateTableSQL` (extend for ALTER, ADD COLUMN, CREATE POLICY, etc.).
- Prompt engineering for safety (system prompt: "You may only output valid PostgreSQL DDL that will be reviewed. Prefer additive changes. Include comments. Output JSON with sql and description.").
- Store proposal metadata in the migration row or a new `ai_proposals` table (or reuse audit + migration description).
- Wire `XAI_API_KEY` (or make provider-agnostic).

**Dependencies**: Phase 3 (good schema snapshot + rows context helps proposals). The mini-blitz side already has `useAiPatch` / `generateAiPatch` pattern — reuse similar discipline.

---

## Phase 5: Auth Templates, Storage, RLS Generator + Advanced Features

**Goal**: Deliver the "one-click simplicity" UX from the spec ("Add Login", storage, RLS) so generated apps from the clone get production-ready auth + file storage wired to their isolated Neon DB + Supabase where appropriate.

**Success Criteria**:
- Auth tab: Real templates ("Add Email + Password + Profiles", "Add Magic Links", "Enable OAuth-ready", "Add Roles + RLS"). Each:
  - Generates + creates pending migration(s) that create `profiles` (or users) table in the *user's* Neon DB, RLS policies (`USING (auth.uid() = user_id)` style or equivalent with JWT), maybe helper functions.
  - Optionally updates the DataSync `appProject` metadata.
  - Provides updated "example connection + auth code" for the clone to inject into the generated app.
  - Audit `auth.enabled`, `rls.policy.created`.
- Storage tab: Create Supabase Storage bucket (via service role), generate a `storage_objects` or files metadata table + RLS in the user's Neon DB, UI to list buckets, upload test file (or just metadata), signed URL helper. Usage tracking.
- Security / RLS tab: Policy generator (form or AI-assisted) that produces `CREATE POLICY` migrations. Simple simulator/preview of who can see what.
- Full delete + transfer in Settings.
- Usage / billing cards populated (DBs created, migrations, AI ops, rows written, storage bytes, compute — even if some are estimated).
- Admin view (behind role or separate route): list all projects/DBs across users, force pause/suspend, view logs, set plan limits.
- Example generated app code expanded and prominent.

**Key Work**:
- Extend migration engine with more generators (`generateAuthTemplateSQL`, `generateRLSPolicySQL`, `generateStorageMetadataTableSQL`).
- Supabase Storage client usage (service role for bucket creation; user-level for files if desired).
- New server actions: `enableAuthTemplate(appProjectId, template: 'email-password' | ... )`.
- UI in the placeholder tabs + reusable components.
- Update `storageBuckets` table usage + link to user's DB.
- Quota enforcement hooks (using `MAX_DATABASES_PER_USER_FREE` etc. + usageMetrics).
- Real `getUsage` in RealNeonProvider (Neon consumption endpoints).

**Dependencies**: Phases 1–4 (so the clone can auto-apply "Add Login" as part of app generation, and AI agent can propose RLS).

---

## Phase 6: Full End-to-End Clone Host Integration, Polish & Production

**Goal**: A complete, reference "bolt.new clone" experience exists (either as documented patterns + example host code, or an actual small host app in the workspace). Everything works with real providers. The clone feels as powerful as Bolt for DB-backed apps.

**Success Criteria**:
- Reference integration app (or clear `examples/bolt-clone-host` + docs) that:
  - Has AI chat (can be stub or use xAI).
  - Uses `<MiniBlitzEmbed ref={...} ... />` for the preview/IDE pane.
  - On project create or AI "I need a database", calls DataSync Phase 1+ APIs.
  - After provisioning, uses the handle (`loadProject` delta, `writeFile` if exposed, or `applyPatch("wire up the database using the following server-only connection...")`) to inject working code + env into the live preview.
  - "Manage Database" button opens (or embeds) the full DataSync database dashboard for that project (iframe, or extracted components, or deep link with shared auth).
  - Generated apps using the DB run successfully in the WebContainer preview (queries, auth if template applied, file uploads).
  - Timeline / snapshots / parallel universes from mini-blitz still work with DB changes.
- Production config: `NEON_MOCK=false` + real `NEON_API_KEY`, real hosted Supabase, proper secrets, rate limiting, usage enforcement by plan.
- Polish: realtime DB status (Supabase Realtime on control plane or polling + optimistic), branch preview notes for risky migrations (using Neon branching if available), better error messages, mobile embed tweaks (if relevant), export of DB schema + migrations.
- Comprehensive tests + `verify:clone-integration` that spins the full loop (provision → inject → run query in preview → AI propose a change → review/apply → data visible).
- Billing readiness surfaces (even if the actual charging is "TODO — track only").
- Docs: architecture diagram, "How the clone wires DataSync + mini-blitz", security model (secrets, RLS, audit), deployment guide.
- Any missing original 19 requirements closed (full 12-section dashboard, etc.).

**Key Work**:
- Small host example (can live outside DataSync git or as a subdir with its own history; coordinate with the mini-blitz-pro git).
- Extend MiniBlitzHandle / postMessageBridge if `writeFile(path, content)` or `writeFiles` is not fully public for parents (it is accessible via the hook today; make it part of the ref interface + bridge).
- Cross-cutting events: DataSync can emit (webhook or Supabase realtime) "database.provisioned", "migration.applied" so the clone UI can react (e.g. "DB ready, refreshing preview...").
- Security hardening: SQL validation beyond current regex (perhaps a parser or allow-list for foundation changes), rate limits on AI proposals and applies, encrypted storage of any Supabase service keys per project if needed.
- Performance: connection pooling notes for control plane, caching of inspected schemas.
- Final audit against the original 19 numbered requirements.

**Dependencies**: All prior phases complete. mini-blitz embed must be stable and have strong parent-control APIs (it already has excellent forwardRef + postMessage design).

---

## Cross-Cutting / Ongoing

- **Repo & Packaging**:
  - Keep DataSync as a standalone, deployable Next.js app/service (easy for a clone to call its APIs or eventually import as a private package).
  - mini-blitz/advanced as a reusable embed (already designed for this with `embedded` prop, events, imperative handle).
  - The actual "bolt clone" host is a third consumer app (can be in its own repo or a new workspace dir). It orchestrates auth (shared Supabase), AI, file/project model, `<MiniBlitzEmbed>`, and DataSync calls.
- **Testing & Verification**: Extend `verify:foundation` into per-phase scripts. Add Vitest unit tests for new generators and AI prompt builders.
- **Docs**: Keep README.md focused on "run this locally + foundation". Point to `BOLT_CLONE_READINESS_PHASES.md` and add architecture diagrams.
- **Secrets & Security**: Never relax the "encrypt immediately" or "migration engine only" rules. Add secret rotation helpers later.
- **Limits & Billing**: The schema already has the tables (`usageMetrics`, plan on `appProjects`). Fill in the enforcement and display progressively.
- **Coordination with mini-blitz**: When extending the embed handle or postMessage for DB-specific writes (e.g. special "injectDatabaseConnection" message), keep the two codebases in sync. The postMessageBridge already has a clean protocol.

---

## Recommended Order & Parallelism

1. **Phase 1 first** (unblocks any real clone work).
2. Phase 2 can start in parallel with late Phase 1 (auth is foundational for the APIs).
3. Phase 3 after 1 (so the full UI is there when the clone links users to "manage DB").
4. Phase 4 (AI) benefits from good schema/rows data (Phase 3) but the propose path can be built earlier against the inspector.
5. Phase 5 is the "delight" layer — do after core is solid.
6. Phase 6 is the integration capstone. You can run a thin vertical slice of 1+2+mini-blitz glue earlier to prove the concept to yourself.

You can mark phases complete when the verification criteria are met and `verify:*` scripts (or manual + automated checks) pass.

---

## Next Steps After Reading This

- Run the current foundation: `docker compose up -d`, create simulator DB, `npm run db:push`, `npm run verify:foundation`, `npm run dev`.
- Decide on the ID mapping between your bolt clone's projects and DataSync `appProjectId`s.
- Pick Phase 1 tasks and start (or ask me to implement a specific phase or sub-task).
- If you want, I can also generate a matching plan file for the mini-blitz side (what extensions the embed needs for perfect DB injection) or a skeleton host clone app.

This phased approach respects the original "start by building the complete database management foundation first" constraint while giving a clear path to a clone that feels as powerful as (or stronger than) bolt.new for database-backed apps.

**Current foundation status**: Already excellent for the hard parts (safety, isolation, encryption, migrations, provider). The phases above are mostly additive integration + completion work.
