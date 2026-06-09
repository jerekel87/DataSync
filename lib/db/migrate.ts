/**
 * Simple migration runner for the control plane.
 * Usage: npm run db:migrate
 *
 * In real life you would use drizzle-kit migrate or a more robust tool.
 * For foundation we keep it simple and explicit.
 */

import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';

const connectionString = process.env.CONTROL_PLANE_DATABASE_URL || 'postgresql://datasync:datasync@localhost:5433/datasync_control';

async function main() {
  console.log('Running control plane migrations...');
  const sql = postgres(connectionString, { max: 1 });
  const db = drizzle(sql);

  await migrate(db, { migrationsFolder: './db/migrations' });
  console.log('Migrations complete.');
  await sql.end();
  process.exit(0);
}

main().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
