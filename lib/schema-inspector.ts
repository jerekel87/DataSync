/**
 * Schema Inspector — inspects a user project's database (real Neon or mock simulator).
 *
 * Returns a structured snapshot used by the Tables view, AI agent, and migration diffing.
 * Works identically whether the underlying DB is a real Neon project or a local mock schema.
 */

import { neon } from '@neondatabase/serverless';
import { getNeonProvider } from './providers/neon';
import { db } from './db';
import { databaseInstances, secrets } from '../db/schema';
import { eq, and } from 'drizzle-orm';

export interface ColumnInfo {
  name: string;
  type: string;
  isNullable: boolean;
  defaultValue: string | null;
  isPrimaryKey: boolean;
}

export interface ForeignKeyInfo {
  column: string;
  referencesTable: string;
  referencesColumn: string;
}

export interface TableInfo {
  name: string;
  schema: string;
  columns: ColumnInfo[];
  primaryKeys: string[];
  foreignKeys: ForeignKeyInfo[];
  rowCount: number;
  rlsEnabled?: boolean;
}

export interface SchemaSnapshot {
  tables: TableInfo[];
  generatedAt: Date;
  databaseInstanceId: string;
}

export async function inspectSchema(databaseInstanceId: string): Promise<SchemaSnapshot> {
  const [inst] = await db
    .select()
    .from(databaseInstances)
    .where(eq(databaseInstances.id, databaseInstanceId))
    .limit(1);

  if (!inst) throw new Error('Database instance not found');

  const provider = getNeonProvider();

  // Get a plaintext connection string (decrypted inside provider for real; mock returns simulator uri)
  let connStr: string;
  try {
    connStr = await (provider as any).getConnectionString?.(inst) || '';
  } catch {
    // Fallback: for mock we can reconstruct from what we know
    connStr = '';
  }

  // If we have no connStr (edge case), fall back to trying to read from secrets
  if (!connStr) {
    const { secrets } = await import('../db/schema');
    const [secret] = await db
      .select()
      .from(secrets)
      .where(
        and(eq(secrets.databaseInstanceId, databaseInstanceId), eq(secrets.key, 'DATABASE_URL'))
      )
      .limit(1);

    if (secret) {
      const { decryptSecret } = await import('./crypto');
      connStr = await decryptSecret(secret.valueEncrypted);
    }
  }

  if (!connStr) {
    // Last resort: use the provider's executor if available (mock)
    const exec = await (provider as any).getExecutor?.(databaseInstanceId);
    if (exec) {
      // Very limited path — we can still query information_schema if the executor supports it
      const tablesRes = await exec.execute(`
        SELECT table_name, table_schema
        FROM information_schema.tables
        WHERE table_schema NOT IN ('information_schema', 'pg_catalog', 'pg_toast')
        ORDER BY table_name
      `);

      const tables: TableInfo[] = [];
      for (const t of tablesRes as any[]) {
        const cols = await exec.execute(`
          SELECT column_name, data_type, is_nullable, column_default
          FROM information_schema.columns
          WHERE table_schema = '${t.table_schema}' AND table_name = '${t.table_name}'
          ORDER BY ordinal_position
        `);

        tables.push({
          name: t.table_name,
          schema: t.table_schema,
          columns: (cols as any[]).map((c) => ({
            name: c.column_name,
            type: c.data_type,
            isNullable: c.is_nullable === 'YES',
            defaultValue: c.column_default,
            isPrimaryKey: false,
          })),
          primaryKeys: [],
          foreignKeys: [],
          rowCount: 0,
        });
      }
      return { tables, generatedAt: new Date(), databaseInstanceId };
    }
    throw new Error('Could not obtain connection to inspect schema');
  }

  // Normal path: use direct @neondatabase/serverless query against the (decrypted) URI
  const sql = neon(connStr);

  // Get tables in the project's effective schema (for mock this is set via search_path in uri)
  const tablesRaw = await sql`
    SELECT table_name, table_schema
    FROM information_schema.tables
    WHERE table_schema NOT IN ('information_schema', 'pg_catalog', 'pg_toast')
    ORDER BY table_name
  `;

  const tables: TableInfo[] = [];

  for (const t of tablesRaw as any[]) {
    const colsRaw = await sql`
      SELECT 
        c.column_name,
        c.data_type,
        c.is_nullable,
        c.column_default,
        CASE WHEN pk.column_name IS NOT NULL THEN true ELSE false END as is_pk
      FROM information_schema.columns c
      LEFT JOIN (
        SELECT ku.column_name
        FROM information_schema.table_constraints tc
        JOIN information_schema.key_column_usage ku
          ON tc.constraint_name = ku.constraint_name
         AND tc.table_schema = ku.table_schema
        WHERE tc.constraint_type = 'PRIMARY KEY'
          AND tc.table_name = ${t.table_name}
          AND tc.table_schema = ${t.table_schema}
      ) pk ON pk.column_name = c.column_name
      WHERE c.table_name = ${t.table_name}
        AND c.table_schema = ${t.table_schema}
      ORDER BY c.ordinal_position
    `;

    const fksRaw = await sql`
      SELECT
        kcu.column_name,
        ccu.table_name AS foreign_table_name,
        ccu.column_name AS foreign_column_name
      FROM information_schema.table_constraints AS tc
      JOIN information_schema.key_column_usage AS kcu
        ON tc.constraint_name = kcu.constraint_name
        AND tc.table_schema = kcu.table_schema
      JOIN information_schema.constraint_column_usage AS ccu
        ON ccu.constraint_name = tc.constraint_name
        AND ccu.table_schema = tc.table_schema
      WHERE tc.constraint_type = 'FOREIGN KEY'
        AND tc.table_name = ${t.table_name}
        AND tc.table_schema = ${t.table_schema}
    `;

    const countRes = await sql.query(
      `SELECT COUNT(*)::int as count FROM ${t.table_schema}.${t.table_name}`
    ).catch(() => [{ count: 0 }]);

    tables.push({
      name: t.table_name,
      schema: t.table_schema,
      columns: (colsRaw as any[]).map((c: any) => ({
        name: c.column_name,
        type: c.data_type,
        isNullable: c.is_nullable === 'YES',
        defaultValue: c.column_default,
        isPrimaryKey: !!c.is_pk,
      })),
      primaryKeys: (colsRaw as any[]).filter((c: any) => c.is_pk).map((c) => c.column_name),
      foreignKeys: (fksRaw as any[]).map((fk) => ({
        column: fk.column_name,
        referencesTable: fk.foreign_table_name,
        referencesColumn: fk.foreign_column_name,
      })),
      rowCount: (countRes as any)[0]?.count || 0,
    });
  }

  return {
    tables,
    generatedAt: new Date(),
    databaseInstanceId,
  };
}
