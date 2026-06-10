import { getDatabaseForProject } from '@/app/actions/database';
import { CreateDatabaseButton } from '@/components/database/CreateDatabaseButton';
import { db, ensureControlPlaneReady } from '@/lib/db';
import { migrations } from '@/db/schema';
import { inspectSchema } from '@/lib/schema-inspector';
import { eq, desc } from 'drizzle-orm';
import Link from 'next/link';

export default async function DatabaseOverview({ params }: { params: Promise<{ id: string }> }) {
  const { id: appProjectId } = await params;

  // Graceful setup guard (same as dashboard)
  try {
    await ensureControlPlaneReady();
  } catch (e: any) {
    return (
      <div className="card p-8 border border-[#f4a261]/30">
        <div className="text-[#f4a261] font-medium mb-3">Control plane not ready</div>
        <pre className="text-xs whitespace-pre-wrap text-[#a1a1aa]">{e.message}</pre>
      </div>
    );
  }

  const inst = await getDatabaseForProject(appProjectId);

  const recentMigrations = inst
    ? await db
        .select()
        .from(migrations)
        .where(eq(migrations.databaseInstanceId, inst.id))
        .orderBy(desc(migrations.createdAt))
        .limit(5)
    : [];

  let schemaInfo: { tableCount: number; totalRows: number } | null = null;
  if (inst) {
    try {
      const snap = await inspectSchema(inst.id);
      schemaInfo = {
        tableCount: snap.tables.length,
        totalRows: snap.tables.reduce((sum, t) => sum + (t.rowCount || 0), 0),
      };
    } catch {}
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-8">
        <div>
          <h1 className="text-2xl font-semibold tracking-tighter">Overview</h1>
          <p className="text-[#a1a1aa] mt-1">Your isolated Postgres database powered by Neon.</p>
        </div>
        <CreateDatabaseButton appProjectId={appProjectId} currentStatus={inst?.status} />
      </div>

      {!inst ? (
        <div className="card p-8 text-center max-w-md">
          <div className="mx-auto mb-4 h-12 w-12 rounded-full bg-[#f4a261]/10 flex items-center justify-center">
            <span className="text-2xl">🗄️</span>
          </div>
          <div className="font-medium mb-2">No database yet</div>
          <p className="text-sm text-[#a1a1aa] mb-6">
            Click “Create Database” to instantly provision an isolated Neon Postgres instance,
            complete with encrypted connection strings and ready for migrations.
          </p>
          <CreateDatabaseButton appProjectId={appProjectId} />
        </div>
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="card p-5">
              <div className="text-xs text-[#71717a] mb-1">STATUS</div>
              <div className={`text-lg font-medium badge badge-${inst.status} inline-block`}>{inst.status}</div>
              {inst.errorMessage && <div className="text-xs text-red-400 mt-2">{inst.errorMessage}</div>}
            </div>
            <div className="card p-5">
              <div className="text-xs text-[#71717a] mb-1">NEON PROJECT</div>
              <div className="font-mono text-sm truncate">{inst.neonProjectId || '— (mock)'}</div>
              <div className="text-xs text-[#71717a] mt-1">{inst.region || 'local-mock'}</div>
            </div>
            <div className="card p-5">
              <div className="text-xs text-[#71717a] mb-1">HOST / DB</div>
              <div className="font-mono text-sm">{inst.host || 'simulator'} / {inst.databaseName || 'neondb'}</div>
              <div className="text-xs text-[#71717a] mt-1">Role: {inst.roleName || 'datasync'}</div>
            </div>
            {schemaInfo && (
              <div className="card p-5">
                <div className="text-xs text-[#71717a] mb-1">SCHEMA</div>
                <div className="text-lg font-medium">{schemaInfo.tableCount} tables</div>
                <div className="text-xs text-[#71717a] mt-1">{schemaInfo.totalRows} total rows</div>
              </div>
            )}
          </div>

          <div className="card p-6">
            <div className="flex items-center justify-between mb-4">
              <div className="font-medium">Recent Migrations</div>
              <Link href={`/projects/${appProjectId}/database/migrations`} className="text-xs text-[#f4a261]">View all →</Link>
            </div>
            {recentMigrations.length === 0 ? (
              <div className="text-sm text-[#a1a1aa]">No migrations yet. Use the Tables tab to create your first table.</div>
            ) : (
              <ul className="text-sm space-y-2">
                {recentMigrations.map((m) => (
                  <li key={m.id} className="flex justify-between border-b border-[#262626] pb-2 last:border-0">
                    <span className="font-mono text-xs">{m.name}</span>
                    <span className={`badge badge-${m.status === 'applied' ? 'active' : 'pending'}`}>{m.status}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="text-xs text-[#71717a]">
            Connection string is stored encrypted. Never exposed to the browser. All schema changes go through the migration system.
          </div>
        </div>
      )}
    </div>
  );
}
