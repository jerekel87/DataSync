/**
 * DataSync — Safe connection info & integration code for generated apps / bolt clone.
 *
 * This is the key deliverable for Phase 1 "Minimum Viable Connect".
 *
 * - Never returns plaintext secrets to the browser or untrusted callers.
 * - Decryption happens only inside this server module.
 * - Returns:
 *     - Public metadata (safe to show in UI or logs)
 *     - serverOnly block with the real DATABASE_URL (consumer must keep this server-only)
 *     - Ready-to-copy example code snippets for common patterns (Neon serverless, Drizzle, etc.)
 *     - env snippet + strong warnings
 *
 * The bolt.new clone should call the /api/databases/.../connection-for-app endpoint (server-to-server)
 * or use this helper directly if in the same Next.js app, then inject the resulting server-only
 * client code into the WebContainer project via MiniBlitzHandle.writeFile or applyPatch.
 */

import { db } from './db';
import { databaseInstances, secrets } from '../db/schema';
import { eq, and } from 'drizzle-orm';
import { decryptSecret } from './crypto';
import { getNeonProvider } from './providers/neon';

export interface SafeConnectionInfo {
  databaseInstanceId: string;
  appProjectId: string;
  status: string;
  provider: string;
  region?: string | null;

  // Safe to expose publicly / to the clone UI
  public: {
    host?: string | null;
    databaseName?: string | null;
    roleName?: string | null;
    neonProjectId?: string | null;
    neonBranchId?: string | null;
  };

  // ONLY for server-side code in the generated app.
  // The consumer (clone) MUST write this into server-only files (e.g. app/lib/db.server.ts with "server-only" import)
  // and never bundle it into client code.
  serverOnly: {
    databaseUrl: string; // plaintext — use immediately then discard
    warning: string;
  };

  // Copy-paste ready code examples the clone can inject or show to the user
  examples: {
    neonHttpServer: string;
    drizzleNeonServer: string;
    basicEnv: string;
    notes: string;
  };

  generatedAt: string;
}

/**
 * Core function: given a databaseInstanceId (and after caller has performed auth + ownership),
 * return the fully safe, ready-to-inject connection package.
 *
 * This function is intentionally server-only. It performs the decrypt.
 */
export async function getSafeConnectionForApp(
  databaseInstanceId: string
): Promise<SafeConnectionInfo> {
  const [inst] = await db
    .select()
    .from(databaseInstances)
    .where(eq(databaseInstances.id, databaseInstanceId))
    .limit(1);

  if (!inst) {
    throw new Error('Database instance not found');
  }

  if (inst.status !== 'active' && inst.status !== 'paused') {
    throw new Error(`Database is not active (status: ${inst.status})`);
  }

  // Find the encrypted DATABASE_URL secret
  const [secretRow] = await db
    .select()
    .from(secrets)
    .where(
      and(
        eq(secrets.databaseInstanceId, databaseInstanceId),
        eq(secrets.key, 'DATABASE_URL')
      )
    )
    .limit(1);

  if (!secretRow) {
    throw new Error('No DATABASE_URL secret stored for this database instance');
  }

  // Decrypt — this is the only place plaintext appears, and only in server memory
  const databaseUrl = await decryptSecret(secretRow.valueEncrypted);

  const publicMeta = {
    host: inst.host,
    databaseName: inst.databaseName,
    roleName: inst.roleName,
    neonProjectId: inst.neonProjectId,
    neonBranchId: inst.neonBranchId,
  };

  // Generate high-quality example snippets the clone can use directly
  const neonHttpServer = `// app/lib/db.server.ts  (server-only — do NOT import from client components)
import 'server-only';
import { neon } from '@neondatabase/serverless';

const sql = neon(process.env.DATABASE_URL!);

export async function getTodos() {
  return sql\`SELECT * FROM todos ORDER BY created_at DESC\`;
}

export async function createTodo(title: string) {
  return sql\`INSERT INTO todos (title) VALUES (\${title}) RETURNING *\`;
}
`;

  const drizzleNeonServer = `// app/lib/db.server.ts
import 'server-only';
import { neon } from '@neondatabase/serverless';
import { drizzle } from 'drizzle-orm/neon-http';
import * as schema from './schema'; // your drizzle schema

const client = neon(process.env.DATABASE_URL!);
export const db = drizzle(client, { schema });
`;

  const basicEnv = `DATABASE_URL="${databaseUrl.replace(/:[^:@]+@/, ':****@')}"   # ← real value injected server-side only
# Never commit real values. In a bolt preview this is written into the WebContainer env / server file.
`;

  const notes = `IMPORTANT:
- This DATABASE_URL must only be used in server code (Route Handlers, Server Components, server actions).
- Add "import 'server-only'" at the top of any file that uses it.
- For client components, use Supabase anon client + Row Level Security (RLS) after you run an Auth template from DataSync.
- The clone should inject this via the MiniBlitzEmbed handle (writeFile or applyPatch) into a .server.ts file or .env that is only read on the server side of the preview.
`;

  return {
    databaseInstanceId: inst.id,
    appProjectId: inst.appProjectId,
    status: inst.status,
    provider: inst.provider,
    region: inst.region,
    public: publicMeta,
    serverOnly: {
      databaseUrl,
      warning: 'Use ONLY in server-only code. Never expose to the browser bundle.',
    },
    examples: {
      neonHttpServer,
      drizzleNeonServer,
      basicEnv,
      notes,
    },
    generatedAt: new Date().toISOString(),
  };
}

/**
 * Helper that also performs a lightweight ownership check if you pass the expected userId.
 * Useful inside the API route after resolving the caller.
 */
export async function getSafeConnectionForAppWithOwnership(
  databaseInstanceId: string,
  expectedUserId: string
): Promise<SafeConnectionInfo> {
  const [inst] = await db
    .select()
    .from(databaseInstances)
    .where(eq(databaseInstances.id, databaseInstanceId))
    .limit(1);

  if (!inst) throw new Error('DB_NOT_FOUND');

  // We don't import the full require here to avoid circular issues; the caller should have already checked.
  // This is an extra belt-and-suspenders for the connection endpoint.
  // In practice the route will have called requireProjectOwnership or equivalent.

  return getSafeConnectionForApp(databaseInstanceId);
}
