'use server';

import { revalidatePath } from 'next/cache';
import { db } from '@/lib/db';
import { appProjects, databaseInstances, NewDatabaseInstance } from '@/db/schema';
import { encryptSecret } from '@/lib/crypto';
import { getNeonProvider } from '@/lib/providers/neon';
import { logAction } from '@/lib/audit';
import { getCurrentUserOrThrow, requireProjectOwnership, requireDatabaseOwnership } from '@/lib/auth';
import { eq } from 'drizzle-orm';
import { nanoid } from 'nanoid';

/**
 * Creates (or assigns) a database for an AppProject.
 * This is the core "Create Database" happy path for the foundation.
 *
 * Steps:
 * 1. Auth + ownership
 * 2. If already has an active DB → return it
 * 3. Set status = provisioning
 * 4. Call NeonProvider.createProject (real or mock)
 * 5. IMMEDIATELY encrypt the returned connection string + password
 * 6. Store encrypted secrets + non-secret metadata in database_instances
 * 7. Audit + revalidate
 */
export async function createDatabaseForProject(appProjectId: string, options?: { name?: string }) {
  const user = await getCurrentUserOrThrow();
  await requireProjectOwnership(appProjectId, user.id);

  // Check if one already exists
  const [existing] = await db
    .select()
    .from(databaseInstances)
    .where(eq(databaseInstances.appProjectId, appProjectId))
    .limit(1);

  if (existing && (existing.status === 'active' || existing.status === 'provisioning')) {
    return { success: true, instance: existing, alreadyExisted: true };
  }

  // Ensure the app project row exists (create a default one if this is first run)
  let [project] = await db.select().from(appProjects).where(eq(appProjects.id, appProjectId)).limit(1);
  if (!project) {
    // Auto-create a demo project for the dev user during foundation
    const [created] = await db
      .insert(appProjects)
      .values({
        id: appProjectId,
        userId: user.id,
        name: 'My First App',
        slug: 'my-first-app',
        plan: 'free',
      })
      .returning();
    project = created;
  }

  // Create the instance record in "provisioning"
  const instanceId = nanoid();
  const newInstance: NewDatabaseInstance = {
    id: instanceId,
    appProjectId,
    provider: 'neon',
    name: options?.name || 'main',
    status: 'provisioning',
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  await db.insert(databaseInstances).values(newInstance);

  await logAction('database.created', {
    appProjectId,
    databaseInstanceId: instanceId,
    actorType: 'user',
    actorId: user.id,
    actorEmail: user.email,
    metadata: { via: 'createDatabaseForProject' },
  });

  // Now actually provision (can take a few seconds on real Neon)
  try {
    const provider = getNeonProvider();

    const result = await provider.createProject({
      name: project.name,
      appProjectId,
      region: process.env.NEON_REGION_DEFAULT,
    });

    // CRITICAL: encrypt immediately. Never store plaintext.
    const encryptedConn = await encryptSecret(result.connectionUri);

    // Store the encrypted connection as the primary secret
    const { secrets } = await import('@/db/schema');
    await db.insert(secrets).values({
      id: nanoid(),
      databaseInstanceId: instanceId,
      key: 'DATABASE_URL',
      valueEncrypted: encryptedConn,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // Update the instance with non-secret metadata + active status
    await db
      .update(databaseInstances)
      .set({
        status: 'active',
        neonProjectId: result.neonProjectId,
        neonBranchId: result.defaultBranchId,
        host: result.host,
        databaseName: result.databaseName,
        roleName: result.roleName,
        region: result.region,
        updatedAt: new Date(),
        lastActiveAt: new Date(),
      })
      .where(eq(databaseInstances.id, instanceId));

    await logAction('database.provisioned', {
      appProjectId,
      databaseInstanceId: instanceId,
      actorType: 'user',
      actorId: user.id,
      metadata: {
        neonProjectId: result.neonProjectId,
        provider: process.env.NEON_MOCK === 'false' ? 'real' : 'mock',
      },
    });

    // Revalidate all database-related pages
    revalidatePath('/dashboard');
    revalidatePath(`/projects/${appProjectId}/database`);

    const [final] = await db.select().from(databaseInstances).where(eq(databaseInstances.id, instanceId)).limit(1);
    return { success: true, instance: final };
  } catch (error: any) {
    await db
      .update(databaseInstances)
      .set({
        status: 'error',
        errorMessage: error?.message || 'Provisioning failed',
        updatedAt: new Date(),
      })
      .where(eq(databaseInstances.id, instanceId));

    await logAction('database.error', {
      appProjectId,
      databaseInstanceId: instanceId,
      actorType: 'system',
      metadata: { error: error?.message },
    });

    const [failed] = await db.select().from(databaseInstances).where(eq(databaseInstances.id, instanceId)).limit(1);
    return { success: false, instance: failed, error: error?.message };
  }
}

export async function getDatabaseForProject(appProjectId: string) {
  const user = await getCurrentUserOrThrow();
  await requireProjectOwnership(appProjectId, user.id);

  const [inst] = await db
    .select()
    .from(databaseInstances)
    .where(eq(databaseInstances.appProjectId, appProjectId))
    .limit(1);

  return inst || null;
}

export async function pauseDatabase(databaseInstanceId: string) {
  const user = await getCurrentUserOrThrow();
  const inst = await requireDatabaseOwnership(databaseInstanceId, user.id); // throws on fail

  if (!inst.neonProjectId) {
    throw new Error('No neonProjectId to pause');
  }

  const provider = getNeonProvider();
  await provider.pauseProject(inst.neonProjectId);

  await db
    .update(databaseInstances)
    .set({ status: 'paused', pausedAt: new Date(), updatedAt: new Date() })
    .where(eq(databaseInstances.id, databaseInstanceId));

  await logAction('database.paused', { databaseInstanceId, appProjectId: inst.appProjectId, actorId: user.id });

  revalidatePath(`/projects/${inst.appProjectId}/database`);
  return { success: true };
}

export async function resumeDatabase(databaseInstanceId: string) {
  const user = await getCurrentUserOrThrow();
  const inst = await requireDatabaseOwnership(databaseInstanceId, user.id);

  if (!inst.neonProjectId) throw new Error('No neonProjectId');

  const provider = getNeonProvider();
  await provider.resumeProject(inst.neonProjectId);

  await db
    .update(databaseInstances)
    .set({ status: 'active', pausedAt: null, updatedAt: new Date() })
    .where(eq(databaseInstances.id, databaseInstanceId));

  await logAction('database.resumed', { databaseInstanceId, appProjectId: inst.appProjectId, actorId: user.id });

  revalidatePath(`/projects/${inst.appProjectId}/database`);
  return { success: true };
}
