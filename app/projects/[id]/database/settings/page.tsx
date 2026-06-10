import { getDatabaseForProject, pauseDatabase, resumeDatabase, deleteDatabase } from '@/app/actions/database';
import { getNeonProvider } from '@/lib/providers/neon';
import { getCurrentUserOrThrow } from '@/lib/auth';
import Link from 'next/link';

async function handleDelete(formData: FormData) {
  'use server';
  const databaseInstanceId = formData.get('databaseInstanceId') as string;
  const confirmed = formData.get('confirmed') === 'on';

  if (!confirmed) {
    throw new Error('Please confirm the deletion');
  }

  await deleteDatabase(databaseInstanceId);
}

export default async function SettingsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: appProjectId } = await params;
  const inst = await getDatabaseForProject(appProjectId);
  const user = await getCurrentUserOrThrow();

  if (!inst) {
    return (
      <div>
        <h2 className="text-xl font-semibold mb-4">Settings</h2>
        <div className="card p-8 text-[#a1a1aa]">No database yet.</div>
      </div>
    );
  }

  const provider = getNeonProvider();
  let usage: any = { storageBytes: 0, computeSeconds: 0 };
  try {
    if (inst.neonProjectId) {
      usage = await provider.getUsage?.(inst.neonProjectId) || usage;
    }
  } catch {}

  return (
    <div>
      <h2 className="text-xl font-semibold tracking-tight mb-6">Settings</h2>

      <div className="space-y-6 max-w-2xl">
        {/* Status & Lifecycle */}
        <div className="card p-6">
          <div className="font-medium mb-4">Database Lifecycle</div>
          <div className="flex items-center gap-3 mb-4">
            <span className={`badge badge-${inst.status}`}>{inst.status}</span>
            <span className="text-sm text-[#a1a1aa]">ID: {inst.id}</span>
          </div>

          <div className="flex gap-3">
            {inst.status === 'active' && (
              <form action={async () => { 'use server'; await pauseDatabase(inst.id); }}>
                <button className="btn btn-secondary text-sm">Pause Compute</button>
              </form>
            )}
            {inst.status === 'paused' && (
              <form action={async () => { 'use server'; await resumeDatabase(inst.id); }}>
                <button className="btn btn-primary text-sm">Resume Compute</button>
              </form>
            )}
          </div>
        </div>

        {/* Usage (Phase 3 basic) */}
        <div className="card p-6">
          <div className="font-medium mb-4">Usage (simulated / provider)</div>
          <div className="grid grid-cols-2 gap-4 text-sm">
            <div>
              <div className="text-[#a1a1aa] text-xs">Storage</div>
              <div>{Math.round((usage.storageBytes || 0) / 1_000_000)} MB</div>
            </div>
            <div>
              <div className="text-[#a1a1aa] text-xs">Compute (approx)</div>
              <div>{Math.round((usage.computeSeconds || 0) / 60)} min</div>
            </div>
          </div>
          <p className="text-[11px] text-[#71717a] mt-3">Usage is recorded via usageMetrics on key events. Full billing integration in later phases.</p>
        </div>

        {/* Danger Zone */}
        <div className="card p-6 border border-red-900/50">
          <div className="font-medium mb-2 text-red-400">Danger Zone</div>
          <p className="text-sm text-[#a1a1aa] mb-4">Deleting the database will remove the Neon project (or mock schema) and all data. This cannot be undone easily.</p>

          <form action={handleDelete} className="space-y-3">
            <input type="hidden" name="databaseInstanceId" value={inst.id} />
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="confirmed" required />
              I understand this will permanently delete the database and all its data.
            </label>
            <button type="submit" className="btn btn-danger text-sm">Delete Database</button>
          </form>
        </div>

        <div className="text-xs text-[#71717a]">
          Other settings (region, compute size, transfer) are placeholders for Phase 5+ / billing.
        </div>
      </div>
    </div>
  );
}
