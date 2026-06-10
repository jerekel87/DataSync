import { getDatabaseForProject, createStorageBucket } from '@/app/actions/database';
import { db } from '@/lib/db';
import { storageBuckets } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { getCurrentUserOrThrow } from '@/lib/auth';
import Link from 'next/link';

async function handleCreateBucket(formData: FormData) {
  'use server';
  const appProjectId = formData.get('appProjectId') as string;
  const name = (formData.get('name') as string || 'uploads').trim();
  const isPublic = formData.get('isPublic') === 'on';
  await createStorageBucket(appProjectId, name, isPublic);
}

export default async function StoragePage({ params }: { params: Promise<{ id: string }> }) {
  const { id: appProjectId } = await params;
  const inst = await getDatabaseForProject(appProjectId);
  const user = await getCurrentUserOrThrow();

  if (!inst) {
    return <div className="card p-8 text-[#a1a1aa]">Create a database first.</div>;
  }

  const buckets = await db
    .select()
    .from(storageBuckets)
    .where(eq(storageBuckets.databaseInstanceId, inst.id));

  return (
    <div>
      <h2 className="text-xl font-semibold tracking-tight mb-2">Storage</h2>
      <p className="text-sm text-[#a1a1aa] mb-6">
        Supabase Storage buckets + metadata table (with RLS) created in your Neon DB.
      </p>

      <div className="card p-6 mb-6 max-w-md">
        <div className="font-medium mb-3">Create New Bucket</div>
        <form action={handleCreateBucket} className="space-y-3">
          <input type="hidden" name="appProjectId" value={appProjectId} />
          <input name="name" className="input w-full" placeholder="uploads" defaultValue="uploads" />
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="isPublic" /> Make bucket public
          </label>
          <button type="submit" className="btn btn-primary text-sm">Create Bucket + Metadata</button>
        </form>
      </div>

      <div>
        <div className="font-medium mb-3">Your Buckets</div>
        {buckets.length === 0 ? (
          <div className="card p-6 text-[#a1a1aa]">No buckets yet.</div>
        ) : (
          <div className="space-y-2">
            {buckets.map(b => (
              <div key={b.id} className="card p-4 flex justify-between text-sm">
                <div>
                  <span className="font-mono">{b.name}</span>
                  {b.isPublic && <span className="ml-2 text-xs px-2 py-0.5 bg-green-900 rounded">public</span>}
                </div>
                <div className="text-[#71717a] text-xs">Supabase Storage + RLS metadata in Neon</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
