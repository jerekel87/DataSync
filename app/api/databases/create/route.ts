import { NextRequest, NextResponse } from 'next/server';
import { getApiUser } from '@/lib/auth';
import { db } from '@/lib/db';
import { appProjects } from '@/db/schema';
import { createDatabaseForProject } from '@/app/actions/database';
import { eq } from 'drizzle-orm';
import { nanoid } from 'nanoid';

/**
 * Phase 1 Integration API — Create (or return existing) database for a project.
 *
 * Callable by a bolt.new clone (server-to-server).
 *
 * Auth:
 *   - Preferred: Authorization: Bearer <Supabase access token of the end user>
 *   - Fallback: dev session cookie (for local testing)
 *
 * Body:
 *   {
 *     "appProjectId": "your-clone-project-uuid-or-slug",   // stable id from the clone
 *     "name"?: "optional display name"
 *   }
 *
 * Response:
 *   {
 *     success: true,
 *     instance: { id, status, ... },
 *     alreadyExisted: boolean
 *   }
 *
 * After this, the clone should call /api/databases/{instance.id}/connection-for-app
 * to get the safe server-only connection + example code to inject into the preview.
 */
export async function POST(request: NextRequest) {
  try {
    const { user } = await getApiUser(request);

    const body = await request.json().catch(() => ({}));
    const { appProjectId, name } = body as { appProjectId?: string; name?: string };

    if (!appProjectId || typeof appProjectId !== 'string') {
      return NextResponse.json(
        { success: false, error: 'appProjectId is required' },
        { status: 400 }
      );
    }

    // Ensure a local appProject row exists for this user + id (allows clone to use its own IDs)
    let [project] = await db
      .select()
      .from(appProjects)
      .where(eq(appProjects.id, appProjectId))
      .limit(1);

    if (!project) {
      // Create the project record owned by this Supabase (or dev) user.
      // This is the "mapping" — clone's project id becomes DataSync's appProjectId.
      const [created] = await db
        .insert(appProjects)
        .values({
          id: appProjectId,
          userId: user.id,
          name: name || 'Project from Bolt Clone',
          slug: appProjectId.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 50) || `proj-${nanoid(6)}`,
          plan: 'free',
          createdAt: new Date(),
          updatedAt: new Date(),
        })
        .onConflictDoNothing()
        .returning();

      project = created || (await db.select().from(appProjects).where(eq(appProjects.id, appProjectId)).limit(1))[0];
    } else if (project.userId !== user.id) {
      // Someone else owns this id — reject to preserve isolation
      return NextResponse.json(
        { success: false, error: 'FORBIDDEN: appProjectId belongs to another user' },
        { status: 403 }
      );
    }

    // Delegate to the existing, well-tested, guarded action.
    // It will create the DatabaseInstance, call the Neon provider (real or mock),
    // immediately encrypt the connection string, store secrets, set status, and audit.
    const result = await createDatabaseForProject(appProjectId, { name });

    return NextResponse.json({
      success: result.success,
      instance: result.instance,
      alreadyExisted: result.alreadyExisted ?? false,
      message: result.success
        ? 'Database provisioned (or already active). Call the connection-for-app endpoint for safe injection details.'
        : result.error,
    });
  } catch (err: any) {
    const message = err?.message || 'Internal error during database provisioning';
    const status = message.includes('UNAUTHENTICATED') ? 401 : 500;
    return NextResponse.json({ success: false, error: message }, { status });
  }
}
