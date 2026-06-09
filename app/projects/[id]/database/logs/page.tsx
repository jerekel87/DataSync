import { getDatabaseForProject } from '@/app/actions/database';
import { db } from '@/lib/db';
import { auditLogs } from '@/db/schema';
import { eq, desc } from 'drizzle-orm';

export default async function LogsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: appProjectId } = await params;
  const inst = await getDatabaseForProject(appProjectId);

  const logs = inst
    ? await db
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.databaseInstanceId, inst.id))
        .orderBy(desc(auditLogs.createdAt))
        .limit(100)
    : [];

  return (
    <div>
      <h2 className="text-xl font-semibold tracking-tight mb-6">Audit Logs</h2>
      {!inst ? (
        <div className="text-[#a1a1aa]">No database yet.</div>
      ) : logs.length === 0 ? (
        <div className="card p-8 text-[#a1a1aa]">No activity yet.</div>
      ) : (
        <div className="card divide-y divide-[#262626] text-sm">
          {logs.map((l) => (
            <div key={l.id} className="p-4 flex gap-4">
              <div className="w-40 text-xs text-[#71717a] font-mono">{l.createdAt?.toISOString()}</div>
              <div className="flex-1">
                <span className="font-mono text-[#f4a261]">{l.action}</span>
                <span className="ml-2 text-[#a1a1aa]">by {l.actorType}</span>
                {l.metadata != null && (
                  <pre className="mt-1 text-[10px] text-[#71717a] overflow-auto">{JSON.stringify(l.metadata as any, null, 2)}</pre>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
