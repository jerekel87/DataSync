import { getDatabaseForProject, generateRLSPolicy } from '@/app/actions/database';
import { getCurrentUserOrThrow } from '@/lib/auth';
import Link from 'next/link';

async function handleGeneratePolicy(formData: FormData) {
  'use server';
  const appProjectId = formData.get('appProjectId') as string;
  const tableName = formData.get('tableName') as string;
  const policyName = formData.get('policyName') as string || 'user_access';
  const usingClause = formData.get('usingClause') as string || 'auth.uid() = user_id';
  await generateRLSPolicy(appProjectId, tableName, policyName, usingClause);
}

export default async function SecurityPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: appProjectId } = await params;
  const inst = await getDatabaseForProject(appProjectId);

  if (!inst) {
    return <div className="card p-8 text-[#a1a1aa]">Create a database first.</div>;
  }

  return (
    <div>
      <h2 className="text-xl font-semibold tracking-tight mb-2">Security / RLS</h2>
      <p className="text-sm text-[#a1a1aa] mb-6">Generate and apply Row Level Security policies as migrations.</p>

      <div className="card p-6 max-w-xl">
        <div className="font-medium mb-3">Generate RLS Policy</div>
        <form action={handleGeneratePolicy} className="space-y-3">
          <input type="hidden" name="appProjectId" value={appProjectId} />
          <div>
            <label className="text-xs text-[#a1a1aa] block mb-1">Table name</label>
            <input name="tableName" className="input w-full" placeholder="todos" required />
          </div>
          <div>
            <label className="text-xs text-[#a1a1aa] block mb-1">Policy name</label>
            <input name="policyName" className="input w-full" defaultValue="user_access" />
          </div>
          <div>
            <label className="text-xs text-[#a1a1aa] block mb-1">USING clause (auth.uid() = user_id works with Supabase JWTs)</label>
            <input name="usingClause" className="input w-full font-mono text-sm" defaultValue="auth.uid() = user_id" />
          </div>
          <button type="submit" className="btn btn-primary text-sm">Generate &amp; Apply Policy Migration</button>
        </form>
        <p className="text-[11px] text-[#71717a] mt-3">This creates a pending + applied migration with CREATE POLICY. Review in Migrations tab.</p>
      </div>
    </div>
  );
}
