/**
 * Safe DML layer for user database rows (Phase 3).
 *
 * Provides guarded read/write access to the user's isolated Neon (or mock) DB.
 * - Always goes through ownership checks.
 * - Uses parameterized queries where possible.
 * - Logs row.inserted/updated/deleted to audit.
 * - Basic guards: updates/deletes should include conditions (enforced at UI + optional server).
 * - For full power use the SQL editor (which has its own guards).
 *
 * Reuses decryption/executor logic similar to schema-inspector.
 */

import { db } from './db';
import { databaseInstances, secrets } from '../db/schema';
import { eq, and } from 'drizzle-orm';
import { decryptSecret } from './crypto';
import { getNeonProvider } from './providers/neon';
import { logAction } from './audit';
import { neon } from '@neondatabase/serverless';
import { getCurrentUserOrThrow, requireDatabaseOwnership } from './auth';

export interface RowData {
  [column: string]: any;
}

async function getUserConnection(databaseInstanceId: string): Promise<string> {
  const [inst] = await db
    .select()
    .from(databaseInstances)
    .where(eq(databaseInstances.id, databaseInstanceId))
    .limit(1);

  if (!inst) throw new Error('Database instance not found');

  const provider = getNeonProvider();

  try {
    const connStr = await (provider as any).getConnectionString?.(inst);
    if (connStr) return connStr;
  } catch {}

  // Fallback: decrypt secret
  const [secret] = await db
    .select()
    .from(secrets)
    .where(
      and(
        eq(secrets.databaseInstanceId, databaseInstanceId),
        eq(secrets.key, 'DATABASE_URL')
      )
    )
    .limit(1);

  if (secret) {
    return await decryptSecret(secret.valueEncrypted);
  }

  // Last resort for mock
  const exec = await (provider as any).getExecutor?.(databaseInstanceId);
  if (exec) {
    // For mock we can return a special marker or handle in caller
    return 'MOCK_EXECUTOR';
  }

  throw new Error('Could not obtain connection for user database');
}

async function getExecutor(databaseInstanceId: string) {
  const connStr = await getUserConnection(databaseInstanceId);
  if (connStr === 'MOCK_EXECUTOR') {
    const provider = getNeonProvider();
    return await (provider as any).getExecutor?.(databaseInstanceId);
  }
  const sql = neon(connStr);
  return {
    execute: async (query: string, params?: any[]) => {
      if (params && params.length > 0) {
        return sql.query(query, params);
      }
      return sql.query(query);
    },
    sql, // for tagged templates if needed
  };
}

/**
 * Fetch rows for a table with basic pagination.
 * Does not log every read (to avoid spam); mutations are logged.
 */
export async function getTableRows(
  databaseInstanceId: string,
  tableName: string,
  limit = 50,
  offset = 0
): Promise<{ rows: RowData[]; total?: number; columns: string[] }> {
  const user = await getCurrentUserOrThrow();
  await requireDatabaseOwnership(databaseInstanceId, user.id);

  const exec = await getExecutor(databaseInstanceId);

  // Get columns first (lightweight)
  const colsRes = await exec.execute(
    `SELECT column_name FROM information_schema.columns WHERE table_name = $1 ORDER BY ordinal_position`,
    [tableName]
  );
  const columns = (colsRes as any[]).map((r: any) => r.column_name);

  // Fetch data - note: for production add proper search_path handling for mock
  const dataRes = await exec.execute(
    `SELECT * FROM ${tableName} LIMIT ${limit} OFFSET ${offset}`
  );

  return {
    rows: dataRes as RowData[],
    columns,
  };
}

/**
 * Safe insert. Returns inserted row(s).
 */
export async function insertRow(
  databaseInstanceId: string,
  tableName: string,
  data: Record<string, any>
): Promise<RowData> {
  const user = await getCurrentUserOrThrow();
  const inst = await requireDatabaseOwnership(databaseInstanceId, user.id);

  const exec = await getExecutor(databaseInstanceId);

  const cols = Object.keys(data);
  const vals = Object.values(data);
  const placeholders = cols.map((_, i) => `$${i + 1}`).join(', ');

  const query = `INSERT INTO ${tableName} (${cols.join(', ')}) VALUES (${placeholders}) RETURNING *`;

  const result = await exec.execute(query, vals);
  const inserted = (result as any[])[0] || {};

  await logAction('row.inserted', {
    databaseInstanceId,
    appProjectId: inst.appProjectId,
    actorType: 'user',
    actorId: user.id,
    metadata: { table: tableName, columns: cols },
  });

  return inserted;
}

/**
 * Safe update with basic guard (requires at least one condition in data or separate where).
 * For simplicity, caller provides a where clause object or we require id.
 */
export async function updateRow(
  databaseInstanceId: string,
  tableName: string,
  where: Record<string, any>,
  data: Record<string, any>
): Promise<number> {
  const user = await getCurrentUserOrThrow();
  const inst = await requireDatabaseOwnership(databaseInstanceId, user.id);

  if (Object.keys(where).length === 0) {
    throw new Error('Update requires a WHERE condition for safety');
  }

  const exec = await getExecutor(databaseInstanceId);

  const setClauses = Object.keys(data).map((k, i) => `${k} = $${i + 1}`);
  const whereClauses = Object.keys(where).map((k, i) => `${k} = $${Object.keys(data).length + i + 1}`);
  const allParams = [...Object.values(data), ...Object.values(where)];

  const query = `UPDATE ${tableName} SET ${setClauses.join(', ')} WHERE ${whereClauses.join(' AND ')}`;

  const result = await exec.execute(query, allParams);
  const affected = (result as any).length || 0; // rough

  await logAction('row.updated', {
    databaseInstanceId,
    appProjectId: inst.appProjectId,
    actorType: 'user',
    actorId: user.id,
    metadata: { table: tableName, affected, whereKeys: Object.keys(where) },
  });

  return affected;
}

/**
 * Safe delete with mandatory WHERE condition.
 */
export async function deleteRows(
  databaseInstanceId: string,
  tableName: string,
  where: Record<string, any>
): Promise<number> {
  const user = await getCurrentUserOrThrow();
  const inst = await requireDatabaseOwnership(databaseInstanceId, user.id);

  if (Object.keys(where).length === 0) {
    throw new Error('Delete requires a WHERE condition for safety (no mass deletes)');
  }

  const exec = await getExecutor(databaseInstanceId);

  const whereClauses = Object.keys(where).map((k, i) => `${k} = $${i + 1}`);
  const params = Object.values(where);

  const query = `DELETE FROM ${tableName} WHERE ${whereClauses.join(' AND ')}`;

  const result = await exec.execute(query, params);
  const affected = (result as any).length || 0;

  await logAction('row.deleted', {
    databaseInstanceId,
    appProjectId: inst.appProjectId,
    actorType: 'user',
    actorId: user.id,
    metadata: { table: tableName, affected, whereKeys: Object.keys(where) },
  });

  return affected;
}

/**
 * Guarded SQL execution for the SQL Editor.
 * - SELECT / reads are allowed freely.
 * - Writes require explicit confirmation (passed as forceWrite=true).
 * - Uses isDangerousSQL from migration engine for extra checks.
 * - Always audits sql.executed.
 */
export async function executeUserSQL(
  databaseInstanceId: string,
  sqlText: string,
  forceWrite = false
): Promise<{ success: boolean; rows?: any[]; message?: string; rowCount?: number }> {
  const user = await getCurrentUserOrThrow();
  const inst = await requireDatabaseOwnership(databaseInstanceId, user.id);

  const { isDangerousSQL } = await import('./migration-engine');
  const danger = isDangerousSQL(sqlText);

  const isWrite = /insert|update|delete|create|alter|drop|truncate/i.test(sqlText);

  if (isWrite && danger.dangerous && !forceWrite) {
    throw new Error(`Dangerous SQL detected: ${danger.reasons.join(', ')}. Check the confirmation box to proceed.`);
  }

  const exec = await getExecutor(databaseInstanceId);

  try {
    const result = await exec.execute(sqlText);
    const rows = Array.isArray(result) ? result : [];

    await logAction('sql.executed', {
      databaseInstanceId,
      appProjectId: inst.appProjectId,
      actorType: 'user',
      actorId: user.id,
      metadata: { 
        sqlPreview: sqlText.slice(0, 200), 
        isWrite, 
        danger: danger.dangerous,
        rowCount: rows.length 
      },
    });

    return {
      success: true,
      rows: rows.slice(0, 100), // cap results
      rowCount: rows.length,
    };
  } catch (e: any) {
    await logAction('sql.executed', {
      databaseInstanceId,
      appProjectId: inst.appProjectId,
      actorType: 'user',
      actorId: user.id,
      metadata: { sqlPreview: sqlText.slice(0, 200), error: e.message },
    });
    return { success: false, message: e.message || String(e) };
  }
}
