import { NextRequest, NextResponse } from 'next/server';
import { getApiUser } from '@/lib/auth';
import { getDatabaseForProject } from '@/app/actions/database';
import { proposeDatabaseChange } from '@/app/actions/ai';

/**
 * Phase 4 API — Allow the bolt.new clone's AI to propose database changes.
 *
 * POST body: { prompt: string }
 *
 * Returns the proposal + created pending migration.
 * The clone can then surface the proposal to the user or auto-apply after review in its own UI.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { user } = await getApiUser(request);
    const { id: appProjectId } = await params;

    const body = await request.json();
    const { prompt } = body as { prompt?: string };

    if (!prompt || typeof prompt !== 'string' || prompt.length < 5) {
      return NextResponse.json({ success: false, error: 'prompt is required (min 5 chars)' }, { status: 400 });
    }

    // Verify the project belongs to this user (via getDatabaseForProject which does ownership)
    const inst = await getDatabaseForProject(appProjectId);
    if (!inst) {
      return NextResponse.json({ success: false, error: 'No database for project' }, { status: 404 });
    }

    const result = await proposeDatabaseChange(appProjectId, prompt);

    return NextResponse.json({
      success: true,
      proposal: result.proposal,
      migration: result.migration,
      message: 'Proposal created as pending migration. Review and apply via Migrations tab or API.',
    });
  } catch (err: any) {
    const message = err?.message || 'Failed to generate AI proposal';
    const status = message.includes('UNAUTHENTICATED') ? 401 : 500;
    return NextResponse.json({ success: false, error: message }, { status });
  }
}
