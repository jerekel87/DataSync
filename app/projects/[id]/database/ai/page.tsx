import { getDatabaseForProject } from '@/app/actions/database';
import { proposeDatabaseChange } from '@/app/actions/ai';
import { getCurrentUserOrThrow } from '@/lib/auth';
import { db } from '@/lib/db';
import { auditLogs, migrations } from '@/db/schema';
import { eq, desc } from 'drizzle-orm';
import Link from 'next/link';
import { revalidatePath } from 'next/cache';

async function handlePropose(formData: FormData) {
  'use server';
  const appProjectId = formData.get('appProjectId') as string;
  const prompt = formData.get('prompt') as string;

  if (!prompt || prompt.trim().length < 5) {
    throw new Error('Please describe the change you want the AI to make.');
  }

  await proposeDatabaseChange(appProjectId, prompt);
  revalidatePath(`/projects/${appProjectId}/database/ai`);
}

export default async function AiPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: appProjectId } = await params;
  const user = await getCurrentUserOrThrow();
  const inst = await getDatabaseForProject(appProjectId);

  if (!inst) {
    return (
      <div>
        <h2 className="text-xl font-semibold mb-4">AI Database Assistant</h2>
        <div className="card p-8 text-[#a1a1aa]">Create a database first from the Overview tab to use the AI agent.</div>
      </div>
    );
  }

  // Recent AI proposals from audit + linked migrations for SQL preview
  const recentProposals = await db
    .select()
    .from(auditLogs)
    .where(eq(auditLogs.databaseInstanceId, inst.id))
    .orderBy(desc(auditLogs.createdAt))
    .limit(5);

  const aiProposals = recentProposals.filter(log => log.action === 'ai.proposal.created');

  // Fetch the actual pending migrations created by AI for better preview
  const recentAiMigrations = await db
    .select()
    .from(migrations)
    .where(eq(migrations.databaseInstanceId, inst.id))
    .orderBy(desc(migrations.createdAt))
    .limit(3);

  return (
    <div>
      <h2 className="text-xl font-semibold tracking-tight mb-2">AI Database Assistant</h2>
      <p className="text-sm text-[#a1a1aa] mb-6">
        Describe the schema change you want in plain English. The AI will inspect your current schema and propose safe SQL.
        Proposals are created as <strong>pending migrations</strong> — you must review and apply them manually (same safety as the Tables/Migrations tabs).
      </p>

      <div className="max-w-3xl space-y-8">
        {/* Prompt Form */}
        <div className="card p-6">
          <form action={handlePropose} className="space-y-4">
            <input type="hidden" name="appProjectId" value={appProjectId} />
            <div>
              <label className="block text-sm font-medium mb-1">What change do you want?</label>
              <textarea
                name="prompt"
                className="input w-full h-28 font-sans"
                placeholder="Add a comments table linked to posts with user_id RLS so users can only see their own comments"
                required
                minLength={10}
              />
            </div>
            <button type="submit" className="btn btn-primary flex items-center gap-2">
              <span>Ask AI to propose changes</span>
            </button>
            <p className="text-[11px] text-[#71717a]">
              The AI uses the current schema snapshot. Proposals are never applied automatically.
            </p>
          </form>
        </div>

        {/* Recent AI Proposals */}
        {aiProposals.length > 0 && (
          <div>
            <div className="font-medium mb-3">Recent AI Proposals</div>
            <div className="space-y-4">
              {aiProposals.map((log) => {
                const meta = log.metadata as any || {};
                return (
                  <div key={log.id} className="card p-5">
                    <div className="text-xs text-[#71717a] mb-1">{new Date(log.createdAt).toLocaleString()}</div>
                    <div className="font-mono text-sm mb-2 text-[#f4a261]">{meta.prompt?.slice(0, 120) || 'AI proposal'}</div>
                    {meta.estimatedRisk && (
                      <div className="text-xs mb-2">Risk: <span className="font-medium">{meta.estimatedRisk}</span></div>
                    )}
                    <div className="text-xs">
                      Created migration <span className="font-mono">{meta.migrationId}</span>. Go to the <Link href={`/projects/${appProjectId}/database/migrations`} className="text-[#f4a261]">Migrations tab</Link> to review and apply.
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div className="text-xs text-[#71717a] border-t border-[#262626] pt-4">
          The AI agent is powered by xAI. All proposals go through the same guarded migration system as manual changes. 
          For production use, review every proposal carefully before applying.
        </div>
      </div>
    </div>
  );
}
