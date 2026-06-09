import { getDatabaseForProject } from '@/app/actions/database';
import { db } from '@/lib/db';
import { migrations } from '@/db/schema';
import { eq, desc } from 'drizzle-orm';
import { ApplyMigrationButton } from '@/components/database/ApplyMigrationButton';

export default async function MigrationsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: appProjectId } = await params;
  const inst = await getDatabaseForProject(appProjectId);

  const list = inst
    ? await db
        .select()
        .from(migrations)
        .where(eq(migrations.databaseInstanceId, inst.id))
        .orderBy(desc(migrations.createdAt))
    : [];

  return (
    <div>
      <h2 className="text-xl font-semibold tracking-tight mb-6">Migrations</h2>

      {!inst ? (
        <div className="text-[#a1a1aa]">Create a database first.</div>
      ) : list.length === 0 ? (
        <div className="card p-8">No migrations yet. Create tables from the Tables tab.</div>
      ) : (
        <div className="space-y-4">
          {list.map((m) => (
            <div key={m.id} className="card p-5">
              <div className="flex items-start justify-between">
                <div>
                  <div className="font-mono text-sm">{m.name}</div>
                  <div className="text-xs text-[#a1a1aa] mt-0.5">{m.description}</div>
                </div>
                <div className={`badge badge-${m.status === 'applied' ? 'active' : m.status === 'failed' ? 'error' : 'pending'}`}>
                  {m.status}
                </div>
              </div>

              <pre className="mt-4 p-4 bg-[#0a0a0a] border border-[#262626] rounded text-xs overflow-auto font-mono whitespace-pre-wrap">
                {m.sqlUp}
              </pre>

              {m.errorMessage && (
                <div className="mt-2 text-xs text-red-400">Error: {m.errorMessage}</div>
              )}

              {m.status === 'pending' || m.status === 'failed' ? (
                <div className="mt-4">
                  <ApplyMigrationButton migrationId={m.id} appProjectId={appProjectId} />
                </div>
              ) : null}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
