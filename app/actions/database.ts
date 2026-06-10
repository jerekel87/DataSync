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
import { createSupabaseServiceClient } from '@/lib/supabase';
import { 
  generateAuthProfilesSQL, 
  generateStorageMetadataTableSQL, 
  generateRLSPolicySQL,
  createPendingMigration 
} from '@/lib/migration-engine';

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

export async function deleteDatabase(databaseInstanceId: string) {
  const user = await getCurrentUserOrThrow();
  const inst = await requireDatabaseOwnership(databaseInstanceId, user.id);

  const provider = getNeonProvider();

  try {
    if (inst.neonProjectId) {
      await provider.deleteProject(inst.neonProjectId);
    }

    await db
      .update(databaseInstances)
      .set({ 
        status: 'deleting', 
        updatedAt: new Date(),
        errorMessage: null 
      })
      .where(eq(databaseInstances.id, databaseInstanceId));

    await logAction('database.deleted', {
      databaseInstanceId,
      appProjectId: inst.appProjectId,
      actorType: 'user',
      actorId: user.id,
    });

    // Note: In real systems we might soft-delete the instance row or clean secrets separately.
    // For now the status + provider delete is sufficient. Cascade will clean some relations.

    revalidatePath(`/projects/${inst.appProjectId}/database`);
    revalidatePath('/dashboard');
    return { success: true };
  } catch (error: any) {
    await db
      .update(databaseInstances)
      .set({ status: 'error', errorMessage: error?.message || 'Delete failed' })
      .where(eq(databaseInstances.id, databaseInstanceId));

    throw error;
  }
}

export async function recordUsage(databaseInstanceId: string, metric: string, value: number) {
  // Placeholder to be called on key events (migrations, row ops, etc.)
  // For Phase 3 we can call it manually or from within safe-dml / migration apply.
  const { usageMetrics } = await import('@/db/schema');
  await db.insert(usageMetrics).values({
    id: nanoid(),
    databaseInstanceId,
    metric,
    value,
    periodStart: new Date(),
    createdAt: new Date(),
  }).onConflictDoNothing();
}

// ---------------------------------------------------------------------------
// Phase 5: Auth Templates, Storage, RLS
// ---------------------------------------------------------------------------

import { storageBuckets } from '@/db/schema';

export async function enableAuthTemplate(
  appProjectId: string, 
  template: 'email-password' | 'magic-link' | 'basic-rls' = 'email-password'
) {
  const user = await getCurrentUserOrThrow();
  const inst = await getDatabaseForProject(appProjectId);
  if (!inst) throw new Error('No database for project');

  const sqlUp = generateAuthProfilesSQL(template);

  const migration = await createPendingMigration(
    inst.id,
    {
      description: `Enable auth template: ${template} (profiles + RLS)`,
      sqlUp,
      actorType: 'user',
    },
    user.id
  );

  await logAction('auth.enabled', {
    databaseInstanceId: inst.id,
    appProjectId,
    actorType: 'user',
    actorId: user.id,
    metadata: { template, migrationId: migration.id },
  });

  // Auto-apply for one-click UX (safe additive change)
  const { applyMigration } = await import('@/lib/migration-engine');
  await applyMigration(migration.id);

  revalidatePath(`/projects/${appProjectId}/database/auth`);
  revalidatePath(`/projects/${appProjectId}/database/migrations`);

  return { success: true, migration };
}

export async function createStorageBucket(
  appProjectId: string,
  bucketName: string,
  isPublic: boolean = false
) {
  const user = await getCurrentUserOrThrow();
  const inst = await getDatabaseForProject(appProjectId);
  if (!inst) throw new Error('No database for project');

  // Create bucket in Supabase Storage (service role)
  const supabase = createSupabaseServiceClient();
  const { error } = await supabase.storage.createBucket(bucketName, {
    public: isPublic,
  });

  if (error && !error.message.includes('already exists')) {
    throw new Error(`Failed to create bucket: ${error.message}`);
  }

  // Record in our control plane
  await db.insert(storageBuckets).values({
    id: nanoid(),
    databaseInstanceId: inst.id,
    appProjectId,
    name: bucketName,
    isPublic,
    provider: 'supabase',
    createdAt: new Date(),
  }).onConflictDoNothing();

  // Generate metadata table + RLS in the *user's* Neon DB via migration
  const sqlUp = generateStorageMetadataTableSQL();

  const migration = await createPendingMigration(
    inst.id,
    {
      description: `Add storage metadata table + RLS for bucket ${bucketName}`,
      sqlUp,
      actorType: 'user',
    },
    user.id
  );

  await logAction('storage.bucket.created', {
    databaseInstanceId: inst.id,
    appProjectId,
    actorType: 'user',
    actorId: user.id,
    metadata: { bucket: bucketName, isPublic, migrationId: migration.id },
  });

  // Auto-apply the metadata migration
  const { applyMigration } = await import('@/lib/migration-engine');
  await applyMigration(migration.id);

  revalidatePath(`/projects/${appProjectId}/database/storage`);

  return { success: true, bucketName, migrationId: migration.id };
}

export async function generateRLSPolicy(
  appProjectId: string,
  tableName: string,
  policyName: string,
  usingClause: string,
  withCheck?: string
) {
  const user = await getCurrentUserOrThrow();
  const inst = await getDatabaseForProject(appProjectId);
  if (!inst) throw new Error('No database');

  const sqlUp = generateRLSPolicySQL(tableName, policyName, usingClause, withCheck);

  const migration = await createPendingMigration(
    inst.id,
    {
      description: `Add RLS policy "${policyName}" on ${tableName}`,
      sqlUp,
      actorType: 'user',
    },
    user.id
  );

  await logAction('rls.policy.created', {
    databaseInstanceId: inst.id,
    appProjectId,
    actorType: 'user',
    actorId: user.id,
    metadata: { table: tableName, policy: policyName, migrationId: migration.id },
  });

  const { applyMigration } = await import('@/lib/migration-engine');
  await applyMigration(migration.id);

  revalidatePath(`/projects/${appProjectId}/database/security`);

  return { success: true, migration };
}
