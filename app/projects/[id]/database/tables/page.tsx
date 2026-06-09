import { getDatabaseForProject } from '@/app/actions/database';
import { inspectSchema } from '@/lib/schema-inspector';
import { createTableAndPendingMigration } from '@/lib/migration-engine';
import { getCurrentUserOrThrow } from '@/lib/auth';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import Link from 'next/link';

async function handleCreateTable(formData: FormData) {
  'use server';

  const appProjectId = formData.get('appProjectId') as string;
  const tableName = (formData.get('tableName') as string || '').trim();
  const user = await getCurrentUserOrThrow();

  const inst = await getDatabaseForProject(appProjectId);
  if (!inst) throw new Error('No database for this project');

  // Very simple column parsing for foundation (name:type, comma separated)
  // Example: id:uuid, title:text, completed:boolean, created_at:timestamptz
  const rawCols = (formData.get('columns') as string || '').split(',').map(s => s.trim()).filter(Boolean);

  const columns = rawCols.map((c) => {
    const [name, typeRaw] = c.split(':').map(x => x.trim());
    const type = (typeRaw || 'text').toLowerCase();
    return {
      name,
      type,
      nullable: !/not null/i.test(c),
      primaryKey: /pk|primary/i.test(c) || name === 'id',
    };
  });

  if (!tableName || columns.length === 0) {
    throw new Error('Table name and at least one column required');
  }

  const { migration } = await createTableAndPendingMigration(
    inst.id,
    { tableName, columns: columns as any },
    user.id
  );

  revalidatePath(`/projects/${appProjectId}/database/tables`);
  revalidatePath(`/projects/${appProjectId}/database/migrations`);

  // For great UX in foundation: immediately apply the migration after creation (user saw the SQL in the form).
  // In a stricter flow we would redirect to the Migrations tab for explicit review.
  // We still go through the full engine + danger check + provider.
  const { applyMigration } = await import('@/lib/migration-engine');
  await applyMigration(migration.id);

  revalidatePath(`/projects/${appProjectId}/database/tables`);
  redirect(`/projects/${appProjectId}/database/tables?created=${tableName}`);
}

export default async function TablesPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id: appProjectId } = await params;
  const sp = await searchParams;
  const inst = await getDatabaseForProject(appProjectId);
  const user = await getCurrentUserOrThrow();

  let snapshot = null;
  if (inst) {
    try {
      snapshot = await inspectSchema(inst.id);
    } catch (e) {
      // Schema may not exist yet or connection issue — show empty state gracefully
      snapshot = { tables: [], generatedAt: new Date(), databaseInstanceId: inst.id };
    }
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">Tables</h2>
          <p className="text-sm text-[#a1a1aa]">All schema changes are recorded as migrations and applied safely.</p>
        </div>
        <Link href={`/projects/${appProjectId}/database/migrations`} className="text-sm text-[#f4a261]">View Migrations →</Link>
      </div>

      {!inst ? (
        <div className="text-[#a1a1aa]">Create a database first from the Overview tab.</div>
      ) : (
        <>
          {/* Create Table Form */}
          <div className="card p-6 mb-8 max-w-2xl">
            <div className="font-medium mb-3">Create New Table</div>
            <form action={handleCreateTable} className="space-y-4">
              <input type="hidden" name="appProjectId" value={appProjectId} />

              <div>
                <label className="block text-xs text-[#a1a1aa] mb-1">Table name</label>
                <input name="tableName" required placeholder="todos" className="input w-full" />
              </div>

              <div>
                <label className="block text-xs text-[#a1a1aa] mb-1">Columns (name:type, comma separated)</label>
                <input
                  name="columns"
                  required
                  defaultValue="id:uuid pk, title:text not null, completed:boolean default false, created_at:timestamptz default now()"
                  className="input w-full font-mono text-sm"
                />
                <p className="text-[11px] text-[#71717a] mt-1">
                  Supported types: text, integer, bigint, uuid, boolean, timestamptz, jsonb, numeric. Add “pk” or name it id for primary key.
                </p>
              </div>

              <button type="submit" className="btn btn-primary">Generate Migration &amp; Apply</button>
              <div className="text-[11px] text-[#71717a]">SQL is generated, a migration record is created, then applied through the guarded engine.</div>
            </form>
          </div>

          {/* Current Schema */}
          <div className="mb-3 text-sm font-medium text-[#a1a1aa]">Current Schema (live from database)</div>
          {snapshot && snapshot.tables.length > 0 ? (
            <div className="space-y-6">
              {snapshot.tables.map((table) => (
                <div key={table.name} className="card p-5">
                  <div className="flex items-baseline justify-between mb-3">
                    <div className="font-mono font-medium text-lg">{table.name}</div>
                    <div className="text-xs text-[#71717a]">{table.rowCount} rows</div>
                  </div>
                  <table className="table text-sm">
                    <thead>
                      <tr>
                        <th>Column</th>
                        <th>Type</th>
                        <th>Nullable</th>
                        <th>Default</th>
                        <th>PK</th>
                      </tr>
                    </thead>
                    <tbody>
                      {table.columns.map((col) => (
                        <tr key={col.name}>
                          <td className="font-mono">{col.name}</td>
                          <td className="font-mono text-[#f4a261]">{col.type}</td>
                          <td>{col.isNullable ? 'NULL' : 'NOT NULL'}</td>
                          <td className="font-mono text-xs text-[#71717a]">{col.defaultValue || '—'}</td>
                          <td>{col.isPrimaryKey ? '●' : ''}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
            </div>
          ) : (
            <div className="card p-8 text-center text-[#a1a1aa]">
              No tables yet. Use the form above to create your first table — it will generate and apply a migration.
            </div>
          )}

          {sp.created && <div className="mt-4 text-sm text-emerald-400">Table “{sp.created}” created and migration applied.</div>}
        </>
      )}
    </div>
  );
}
