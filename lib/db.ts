/**
 * Control plane Drizzle client.
 * Points at CONTROL_PLANE_DATABASE_URL (or falls back to a sane local default for dev).
 *
 * This file MUST only run on the server.
 *
 * We intentionally avoid a top-level `import 'server-only'` so that the verify-foundation
 * script (and other Node scripts) can import the module for diagnostics without crashing.
 * Real app server components/actions that import from here will still be protected by
 * Next.js boundaries + the ensureControlPlaneReady calls.
 */
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from '../db/schema';

const connectionString =
  process.env.CONTROL_PLANE_DATABASE_URL ||
  'postgresql://datasync:datasync@localhost:5433/datasync_control';

if (!process.env.CONTROL_PLANE_DATABASE_URL) {
  console.warn('[datasync] No CONTROL_PLANE_DATABASE_URL — using default. Run: docker compose up -d && npm run db:push');
}

// Use a connection pool sized for serverless / Next.js
const client = postgres(connectionString, {
  max: 10,
  idle_timeout: 20,
  connect_timeout: 10,
  prepare: false,
  onnotice: () => {}, // reduce noise
});

export const db = drizzle(client, { schema, logger: process.env.NODE_ENV === 'development' });

export type DB = typeof db;

/**
 * Lightweight health check. Throws a clear, actionable error if the control plane is unreachable.
 * Use this in server components/actions at the top of database-related pages during foundation.
 */
export async function ensureControlPlaneReady(): Promise<void> {
  try {
    // Simple query that works even before our tables exist (proves connectivity)
    await client`SELECT 1 as ok`;
  } catch (err: any) {
    const hint = `
Control plane database is not reachable.

Run these commands from your DataSync project root:

  docker compose up -d
  docker exec -it datasync-postgres psql -U datasync -c "CREATE DATABASE datasync_simulator;"
  npm run db:push

Then restart the dev server.

Connection tried: ${connectionString.replace(/:[^:@]+@/, ':****@')}
Original error: ${err?.message || err}
`;
    const error = new Error(hint.trim());
    (error as any).code = 'CONTROL_PLANE_UNREACHABLE';
    throw error;
  }
}

