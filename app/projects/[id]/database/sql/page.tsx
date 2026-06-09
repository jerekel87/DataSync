import Link from 'next/link';

export default async function SQLEditorPlaceholder({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <div>
      <h2 className="text-xl font-semibold mb-4">SQL Editor</h2>
      <div className="card p-8 text-[#a1a1aa]">
        Full guarded SQL editor (read-only by default + confirm for writes + full audit) is post-foundation.
        All schema work today goes through the <strong>Tables</strong> form or <strong>Migrations</strong> review flow.
        <div className="mt-4">
          <Link href={`/projects/${id}/database/migrations`} className="text-[#f4a261]">Open Migrations →</Link>
        </div>
      </div>
    </div>
  );
}
