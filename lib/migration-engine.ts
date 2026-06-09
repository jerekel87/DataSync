/**
 * Migration Engine — the heart of safe schema changes.
 *
 * Responsibilities (per the plan, no corners cut):
 * - Generate reviewable SQL from high-level operations (create table, add column, etc.)
 * - Create pending migration records
 * - Detect dangerous statements (DROP, TRUNCATE, DELETE without WHERE, etc.)
 * - Apply via the provider (with status, timing, error capture, audit)
 * - Support future branch-preview for risky migrations
 *
 * All user-facing schema edits MUST go through here.
 */
// server-only is enforced transitively via lib/db.ts when DB functions are used.
// We do not import db at top level here so that pure functions
// (generateCreateTableSQL, isDangerousSQL, computeChecksum) can be tested in scripts.

let dbPromise: any = null;
async function getDb() {
  if (!dbPromise) {
    const { db } = await import('./db');
    dbPromise = db;
  }
  return dbPromise;
}
import { migrations, NewMigration, databaseInstances } from '../db/schema';
import { getNeonProvider } from './providers/neon';
import { logAction } from './audit';
import { eq } from 'drizzle-orm';
import { createHash } from 'crypto';
import { nanoid } from 'nanoid';

export type ColumnDef = {
  name: string;
  type: string; // 'text' | 'integer' | 'uuid' | 'timestamptz' | 'boolean' | 'jsonb' etc.
  nullable?: boolean;
  default?: string | null;
  primaryKey?: boolean;
};

export type CreateTableInput = {
  tableName: string;
  columns: ColumnDef[];
  // Future: indexes, fks as separate steps for clean migrations
};

export function generateCreateTableSQL(input: CreateTableInput): string {
  const lines: string[] = [];

  const colDefs = input.columns.map((col) => {
    let def = `${col.name} ${col.type.toUpperCase()}`;
    if (col.primaryKey) def += ' PRIMARY KEY';
    if (col.nullable === false && !col.primaryKey) def += ' NOT NULL';
    if (col.default != null && col.default !== '') {
      // Allow raw expressions or quoted strings
      const d = col.default;
      if (/^[\w_]+\(.*\)$/.test(d) || d === 'now()' || d === 'gen_random_uuid()' || /^\d+$/.test(d)) {
        def += ` DEFAULT ${d}`;
      } else if (d.toLowerCase() === 'true' || d.toLowerCase() === 'false') {
        def += ` DEFAULT ${d}`;
      } else {
        def += ` DEFAULT '${d.replace(/'/g, "''")}'`;
      }
    }
    return def;
  });

  lines.push(`CREATE TABLE IF NOT EXISTS ${input.tableName} (`);
  lines.push('  ' + colDefs.join(',\n  '));
  lines.push(');');

  // Add a comment for traceability
  lines.push(`COMMENT ON TABLE ${input.tableName} IS 'Created via DataSync — ${new Date().toISOString()}';`);

  return lines.join('\n');
}

export function isDangerousSQL(sql: string): { dangerous: boolean; reasons: string[] } {
  const upper = sql.toUpperCase().replace(/\s+/g, ' ');
  const reasons: string[] = [];

  const patterns = [
    { re: /\bDROP\s+(TABLE|SCHEMA|DATABASE|COLUMN)\b/, msg: 'DROP statement' },
    { re: /\bTRUNCATE\b/, msg: 'TRUNCATE' },
    { re: /\bDELETE\s+FROM\b(?!.*WHERE)/, msg: 'DELETE without WHERE' },
    { re: /\bALTER\s+.*\bDROP\b/, msg: 'ALTER ... DROP' },
  ];

  for (const p of patterns) {
    if (p.re.test(upper)) reasons.push(p.msg);
  }

  return { dangerous: reasons.length > 0, reasons };
}

export function computeChecksum(sql: string): string {
  return createHash('sha256').update(sql).digest('hex');
}

export async function createPendingMigration(
  databaseInstanceId: string,
  input: { name?: string; description?: string; sqlUp: string; sqlDown?: string; actorType?: 'user' | 'ai' },
  actorId?: string
) {
  const checksum = computeChecksum(input.sqlUp);

  const db = await getDb();
  // Idempotency: if an identical migration (by checksum) is already pending/applied for this DB, reuse
  const [existing] = await db
    .select()
    .from(migrations)
    .where(
      (m: any, { and, eq: eq2 }: any) => and(eq2(m.databaseInstanceId, databaseInstanceId), eq2(m.checksum, checksum))
    )
    .limit(1);

  if (existing) {
    return existing;
  }

  const name = input.name || `${new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14)}_${(input.description || 'change').toLowerCase().replace(/\s+/g, '_').slice(0, 40)}`;

  const db2 = await getDb();
  const [created] = await db2
    .insert(migrations)
    .values({
      id: nanoid(),
      databaseInstanceId,
      name,
      description: input.description,
      sqlUp: input.sqlUp,
      sqlDown: input.sqlDown,
      checksum,
      status: 'pending',
      actorType: (input.actorType || 'user') as any,
      actorId,
      createdAt: new Date(),
    })
    .returning();

  await logAction('migration.created', {
    databaseInstanceId,
    actorType: (input.actorType || 'user') as any,
    actorId,
    metadata: { migrationId: created.id, name: created.name },
  });

  return created;
}

export async function applyMigration(migrationId: string, opts?: { forceDangerous?: boolean }) {
  const db = await getDb();
  const [migration] = await db.select().from(migrations).where(eq(migrations.id, migrationId)).limit(1);
  if (!migration) throw new Error('Migration not found');

  if (migration.status === 'applied') {
    return { success: true, alreadyApplied: true };
  }

  const danger = isDangerousSQL(migration.sqlUp);
  if (danger.dangerous && !opts?.forceDangerous) {
    throw new Error(`Refusing to apply dangerous SQL without confirmation: ${danger.reasons.join(', ')}`);
  }

  const [inst] = await db
    .select()
    .from(databaseInstances)
    .where(eq(databaseInstances.id, migration.databaseInstanceId))
    .limit(1);

  if (!inst) throw new Error('Database instance not found');

  await db
    .update(migrations)
    .set({ status: 'applying' })
    .where(eq(migrations.id, migrationId));

  const provider = getNeonProvider();
  const start = Date.now();

  const result = await provider.applyMigration(
    { id: inst.id, neonProjectId: inst.neonProjectId },
    migration.sqlUp
  );

  const duration = Date.now() - start;

  if (result.success) {
    await db
      .update(migrations)
      .set({
        status: 'applied',
        appliedAt: new Date(),
        durationMs: duration,
        errorMessage: null,
      })
      .where(eq(migrations.id, migrationId));

    await logAction('migration.applied', {
      databaseInstanceId: inst.id,
      actorType: migration.actorType,
      actorId: migration.actorId || undefined,
      metadata: { migrationId, name: migration.name, durationMs: duration },
    });

    return { success: true, durationMs: duration };
  } else {
    await db
      .update(migrations)
      .set({
        status: 'failed',
        errorMessage: result.error || 'Unknown error during apply',
      })
      .where(eq(migrations.id, migrationId));

    await logAction('migration.failed', {
      databaseInstanceId: inst.id,
      actorType: 'system',
      metadata: { migrationId, error: result.error },
    });

    throw new Error(result.error || 'Migration apply failed');
  }
}

/**
 * Convenience: create a table via generated SQL + pending migration.
 * The UI should still show the SQL and let the user confirm before calling apply.
 */
export async function createTableAndPendingMigration(
  databaseInstanceId: string,
  input: CreateTableInput,
  actorId?: string
) {
  const sqlUp = generateCreateTableSQL(input);
  const migration = await createPendingMigration(
    databaseInstanceId,
    {
      description: `Create table ${input.tableName}`,
      sqlUp,
    },
    actorId
  );
  return { migration, sqlUp };
}
