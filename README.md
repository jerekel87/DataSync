# DataSync

DataSync is a production-grade managed database platform designed as the backend for AI-powered app builders and Bolt.new-style development environments.

It delivers isolated PostgreSQL databases per user project, powered by Neon, with comprehensive lifecycle management, a guarded migration system, an AI database agent, and one-click templates for authentication and storage — all tightly integrated with Supabase for platform auth and optional user-facing storage.

## What DataSync Provides

- **Isolated Databases** — Every app project receives its own dedicated Neon Postgres instance (or high-fidelity local mock). No shared tables or data between users.

- **Safe Schema Evolution** — All structural changes are generated as explicit, reviewable SQL migrations with checksum validation, danger detection, and full audit history. Changes can only be applied through the guarded engine.

- **Full Database Dashboard** — A complete management interface including:
  - Schema inspection and table creation
  - Data browser with safe CRUD operations
  - Guarded SQL editor
  - AI-assisted schema proposals
  - Auth templates (profiles + RLS policies applied directly to the user's database)
  - Supabase Storage bucket management with metadata tables and RLS in the user's Neon instance
  - Audit logs and usage tracking

- **AI Database Agent** — Inspects the current schema and generates safe, reviewable migration proposals from natural language requests. Proposals are always turned into pending migrations that require explicit review and application.

- **Secure by Design** — Database credentials are envelope-encrypted (AES-256-GCM) at rest. Plaintext connection strings exist only transiently in server memory during provider operations and are never exposed to the browser or client bundles.

- **Clone Integration Surface** — Well-defined APIs that allow an external host (such as a Bolt.new clone) to provision databases for its projects, retrieve safe server-only connection details, drive AI proposals, and enable auth/storage templates — without leaking secrets or bypassing safety controls.

## Architecture

DataSync consists of:

- A control plane (Drizzle + Postgres) that tracks app projects, database instances, migrations, audit logs, encrypted secrets, and usage metrics.
- A modular provider layer with a real Neon Control Plane implementation and a high-fidelity mock provider that executes against a local simulator with per-project schemas.
- A strict migration engine that generates, validates, and applies all schema changes.
- Supabase integration for platform authentication and Storage.
- A complete web dashboard for direct management.

The system was built to pair with a WebContainer-based runtime (such as the mini-blitz embed) so that AI-generated applications can receive real, isolated databases that work immediately in the live preview while giving users full control through a professional database dashboard.

See `BOLT_CLONE_READINESS_PHASES.md` for the development history across the six implementation phases and `examples/bolt-clone-host/README.md` for integration patterns with an external clone host.
