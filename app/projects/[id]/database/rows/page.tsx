import { getDatabaseForProject } from '@/app/actions/database';
import { inspectSchema } from '@/lib/schema-inspector';
import { getTableRows, insertRow, deleteRows, updateRow } from '@/lib/safe-dml';
import { getCurrentUserOrThrow } from '@/lib/auth';
import { revalidatePath } from 'next/cache';
import Link from 'next/link';

async function handleInsert(formData: FormData) {
  'use server';
  const appProjectId = formData.get('appProjectId') as string;
  const tableName = formData.get('tableName') as string;
  const user = await getCurrentUserOrThrow();

  const inst = await getDatabaseForProject(appProjectId);
  if (!inst) throw new Error('No database');

  // Simple form encoding: columns as JSON or key=value pairs for demo
  const dataStr = formData.get('data') as string;
  let data: Record<string, any> = {};
  try {
    data = JSON.parse(dataStr);
  } catch {
    // fallback: simple key:value, separated by newlines or commas
    const pairs = dataStr.split(/[\n,]/).map(s => s.trim()).filter(Boolean);
    pairs.forEach(p => {
      const [k, ...v] = p.split(':');
      if (k) data[k.trim()] = v.join(':').trim();
    });
  }

  await insertRow(inst.id, tableName, data);
  revalidatePath(`/projects/${appProjectId}/database/rows`);
}

async function handleDelete(formData: FormData) {
  'use server';
  const appProjectId = formData.get('appProjectId') as string;
  const tableName = formData.get('tableName') as string;
  const whereStr = formData.get('where') as string;

  const inst = await getDatabaseForProject(appProjectId);
  if (!inst) throw new Error('No database');

  let where: Record<string, any> = {};
  try {
    where = JSON.parse(whereStr);
  } catch {
    const [k, v] = whereStr.split('=').map(s => s.trim());
    if (k) where[k] = v;
  }

  await deleteRows(inst.id, tableName, where);
  revalidatePath(`/projects/${appProjectId}/database/rows`);
}

export default async function RowsPage({ 
  params, 
  searchParams 
}: { 
  params: Promise<{ id: string }>; 
  searchParams: Promise<{ table?: string }> 
}) {
  const { id: appProjectId } = await params;
  const sp = await searchParams;
  const currentTable = sp.table;

  const user = await getCurrentUserOrThrow();
  const inst = await getDatabaseForProject(appProjectId);

  if (!inst) {
    return (
      <div>
        <h2 className="text-xl font-semibold mb-4">Rows / Data Browser</h2>
        <div className="card p-8 text-[#a1a1aa]">Create a database first from the Overview tab.</div>
      </div>
    );
  }

  let snapshot = null;
  let rowsData: any = null;
  try {
    snapshot = await inspectSchema(inst.id);
    if (currentTable && snapshot.tables.some(t => t.name === currentTable)) {
      rowsData = await getTableRows(inst.id, currentTable, 25, 0);
    }
  } catch (e) {
    // graceful
  }

  const tables = snapshot?.tables || [];

  return (
    <div>
      <h2 className="text-xl font-semibold tracking-tight mb-2">Rows / Data Browser</h2>
      <p className="text-sm text-[#a1a1aa] mb-6">Safe CRUD with audit logging. All changes are recorded.</p>

      {!currentTable && tables.length === 0 && (
        <div className="card p-8 text-[#a1a1aa]">
          No tables yet. <Link href={`/projects/${appProjectId}/database/tables`} className="text-[#f4a261]">Create tables first →</Link>
        </div>
      )}

      {/* Table selector */}
      {tables.length > 0 && (
        <div className="mb-6">
          <form method="GET" className="flex items-center gap-3">
            <input type="hidden" name="table" value="" /> {/* for reset? */}
            <select 
              name="table" 
              defaultValue={currentTable || ''} 
              className="input w-64"
              onChange={(e) => { /* client navigation better but server form ok for now */ }}
            >
              <option value="">Select a table...</option>
              {tables.map(t => (
                <option key={t.name} value={t.name}>{t.name} ({t.rowCount} rows)</option>
              ))}
            </select>
            <button type="submit" className="btn btn-secondary text-sm">Load Table</button>
          </form>
        </div>
      )}

      {currentTable && rowsData && (
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <div className="font-mono text-lg">{currentTable}</div>
            <Link href={`/projects/${appProjectId}/database/rows`} className="text-xs text-[#f4a261]">Clear selection</Link>
          </div>

          {/* Data table */}
          <div className="card overflow-auto">
            <table className="table text-sm min-w-full">
              <thead>
                <tr>
                  {rowsData.columns.map((col: string) => (
                    <th key={col}>{col}</th>
                  ))}
                  <th className="w-20">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rowsData.rows.length === 0 && (
                  <tr><td colSpan={rowsData.columns.length + 1} className="text-[#a1a1aa] p-4">No rows yet.</td></tr>
                )}
                {rowsData.rows.map((row: any, idx: number) => (
                  <tr key={idx}>
                    {rowsData.columns.map((col: string) => (
                      <td key={col} className="font-mono text-xs max-w-[200px] truncate">{String(row[col] ?? '—')}</td>
                    ))}
                    <td>
                      <form action={handleDelete}>
                        <input type="hidden" name="appProjectId" value={appProjectId} />
                        <input type="hidden" name="tableName" value={currentTable} />
                        <input type="hidden" name="where" value={JSON.stringify({ id: row.id })} /> {/* assumes id column for demo */}
                        <button type="submit" className="text-red-400 text-xs hover:underline">Delete</button>
                      </form>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Insert form */}
          <div className="card p-6 max-w-2xl">
            <div className="font-medium mb-3">Insert new row into {currentTable}</div>
            <form action={handleInsert} className="space-y-3">
              <input type="hidden" name="appProjectId" value={appProjectId} />
              <input type="hidden" name="tableName" value={currentTable} />
              <textarea 
                name="data" 
                className="input w-full h-24 font-mono text-sm" 
                defaultValue={`{\n  "id": "uuid-here",\n  "title": "New item"\n}`}
                placeholder='{"column": "value", ...} or key:value lines'
              />
              <button type="submit" className="btn btn-primary text-sm">Insert Row</button>
              <p className="text-[11px] text-[#71717a]">Provide JSON object or key:value pairs. Changes are audited.</p>
            </form>
          </div>

          {/* Simple delete by condition */}
          <div className="card p-6 max-w-2xl">
            <div className="font-medium mb-3 text-red-400">Danger: Delete rows (requires condition)</div>
            <form action={handleDelete} className="space-y-3">
              <input type="hidden" name="appProjectId" value={appProjectId} />
              <input type="hidden" name="tableName" value={currentTable} />
              <input name="where" className="input w-full" placeholder='{"id": "specific-id"} or id=xxx' />
              <button type="submit" className="btn btn-danger text-sm">Delete Matching Rows</button>
            </form>
          </div>
        </div>
      )}

      {currentTable && !rowsData && (
        <div className="card p-8 text-[#a1a1aa]">Could not load rows for {currentTable}. Check schema or connection.</div>
      )}
    </div>
  );
}
