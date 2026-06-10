'use server';

import { revalidatePath } from 'next/cache';
import { getCurrentUserOrThrow, requireProjectOwnership } from '@/lib/auth';
import { getDatabaseForProject } from './database';
import { inspectSchema } from '@/lib/schema-inspector';
import { generateDatabaseProposal } from '@/lib/ai-db-agent';
import { createPendingMigration } from '@/lib/migration-engine';
import { logAction } from '@/lib/audit';

/**
 * Phase 4: AI Database Agent proposal action.
 * 
 * Called from the AI tab UI or externally by a clone's AI.
 * - Inspects current schema
 * - Asks the AI agent for a safe proposal
 * - Creates a PENDING migration (never auto-applies)
 * - Audits the proposal
 */
export async function proposeDatabaseChange(
  appProjectId: string,
  prompt: string
) {
  const user = await getCurrentUserOrThrow();
  await requireProjectOwnership(appProjectId, user.id);

  const inst = await getDatabaseForProject(appProjectId);
  if (!inst) {
    throw new Error('No database instance for this project. Create one first.');
  }

  // Get fresh schema snapshot for the AI
  const snapshot = await inspectSchema(inst.id);

  // Generate proposal (this calls xAI)
  const proposal = await generateDatabaseProposal(prompt, snapshot);

  // Turn the proposal into a pending migration using the existing safe engine
  const migration = await createPendingMigration(
    inst.id,
    {
      description: proposal.description,
      sqlUp: proposal.sqlUp,
      actorType: 'ai',
    },
    user.id
  );

  await logAction('ai.proposal.created', {
    databaseInstanceId: inst.id,
    appProjectId,
    actorType: 'ai',
    actorId: user.id,
    metadata: {
      migrationId: migration.id,
      prompt: prompt.slice(0, 300),
      estimatedRisk: proposal.estimatedRisk,
      tablesAffected: proposal.tablesAffected,
    },
  });

  revalidatePath(`/projects/${appProjectId}/database/ai`);
  revalidatePath(`/projects/${appProjectId}/database/migrations`);

  return {
    success: true,
    proposal,
    migration: {
      id: migration.id,
      name: migration.name,
      sqlUp: migration.sqlUp,
      status: migration.status,
    },
  };
}
