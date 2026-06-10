import { NextRequest, NextResponse } from 'next/server';
import { getApiUser } from '@/lib/auth';
import { getSafeConnectionForApp } from '@/lib/connection-for-app';
import { db } from '@/lib/db';
import { databaseInstances } from '@/db/schema';
import { eq } from 'drizzle-orm';

/**
 * Phase 1 — Get safe, server-only connection details + example code for a generated app.
 *
 * This is what the bolt.new clone calls after (or instead of) the create step
 * to obtain everything it needs to inject a working DB into the live preview.
 *
 * Auth: Same as /create — Authorization: Bearer <Supabase token> or dev session.
 *
 * Usage from clone (server side):
 *   const res = await fetch(`${DATASYNC_URL}/api/databases/${dbId}/connection-for-app`, {
 *     headers: { Authorization: `Bearer ${userAccessToken}` }
 *   });
 *   const { safeInfo } = await res.json();
 *
 *   // Then use MiniBlitzEmbed handle to write server-only code:
 *   await handle.writeFile('app/lib/db.server.ts', safeInfo.examples.neonHttpServer.replace('process.env.DATABASE_URL!', JSON.stringify(safeInfo.serverOnly.databaseUrl)));
 *
 * Response never leaks the real URL in a way that would be bundled to the client.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { user } = await getApiUser(request);
    const { id: databaseInstanceId } = await params;

    if (!databaseInstanceId) {
      return NextResponse.json({ success: false, error: 'database id required' }, { status: 400 });
    }

    // Verify the instance exists and belongs to this user (via its appProject)
    const [inst] = await db
      .select()
      .from(databaseInstances)
      .where(eq(databaseInstances.id, databaseInstanceId))
      .limit(1);

    if (!inst) {
      return NextResponse.json({ success: false, error: 'Database instance not found' }, { status: 404 });
    }

    // Ownership check using the project (lightweight — full require* would also work)
    // We query the project owner here rather than calling the full require (which throws).
    const { appProjects } = await import('@/db/schema');
    const [proj] = await db
      .select()
      .from(appProjects)
      .where(eq(appProjects.id, inst.appProjectId))
      .limit(1);

    if (!proj || proj.userId !== user.id) {
      return NextResponse.json({ success: false, error: 'FORBIDDEN' }, { status: 403 });
    }

    const info = await getSafeConnectionForApp(databaseInstanceId);

    // For extra safety in the HTTP response we can omit the raw databaseUrl from the top level
    // and only include it inside serverOnly (the consumer is expected to handle it carefully).
    return NextResponse.json({
      success: true,
      info, // contains serverOnly.databaseUrl + rich examples
      usage: {
        warning: 'Inject serverOnly content only into server-only files in the preview (use MiniBlitzEmbed writeFile / applyPatch). Never put the raw URL in client bundles or .env that gets exposed.',
        recommendedNextStep: 'Use the examples.neonHttpServer or examples.drizzleNeonServer as a base and replace the placeholder with the real serverOnly.databaseUrl at injection time.',
      },
    });
  } catch (err: any) {
    const message = err?.message || 'Failed to retrieve connection info';
    const status = message.includes('UNAUTHENTICATED') ? 401 : 500;
    return NextResponse.json({ success: false, error: message }, { status });
  }
}
