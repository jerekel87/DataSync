import Link from 'next/link';

export default async function RowsPlaceholder({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <div>
      <h2 className="text-xl font-semibold mb-4">Rows / Data Browser</h2>
      <div className="card p-8 text-[#a1a1aa]">
        Data browser coming after foundation gate (Phase 4). Use the <strong>Tables</strong> tab to create schema and the <strong>SQL Editor</strong> for now.
        <div className="mt-4">
          <Link href={`/projects/${id}/database/tables`} className="text-[#f4a261]">Go to Tables →</Link>
        </div>
      </div>
    </div>
  );
}
