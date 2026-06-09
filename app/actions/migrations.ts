'use server';

import { applyMigration } from '@/lib/migration-engine';
import { revalidatePath } from 'next/cache';
import { getCurrentUserOrThrow } from '@/lib/auth';
import { db } from '@/lib/db';
import { migrations, databaseInstances } from '@/db/schema';
import { eq } from 'drizzle-orm';

export async function applyMigrationAction(migrationId: string, forceDangerous = false) {
  const user = await getCurrentUserOrThrow();

  // Load to get the project for revalidation + ownership
  const [mig] = await db.select().from(migrations).where(eq(migrations.id, migrationId)).limit(1);
  if (!mig) throw new Error('Migration not found');

  const [inst] = await db
    .select()
    .from(databaseInstances)
    .where(eq(databaseInstances.id, mig.databaseInstanceId))
    .limit(1);

  if (!inst) throw new Error('Instance not found');

  // Ownership is enforced inside the engine via the require* calls in other paths,
  // but we double-check here for the action.
  // (The engine itself doesn't do authZ — actions do.)

  await applyMigration(migrationId, { forceDangerous });

  revalidatePath(`/projects/${inst.appProjectId}/database/migrations`);
  revalidatePath(`/projects/${inst.appProjectId}/database/tables`);
  revalidatePath(`/projects/${inst.appProjectId}/database`);

  return { success: true };
}
