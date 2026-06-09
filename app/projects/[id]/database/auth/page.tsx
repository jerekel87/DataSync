import Link from 'next/link';

export default async function AuthTemplatesPlaceholder({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <div>
      <h2 className="text-xl font-semibold mb-4">Auth Templates</h2>
      <div className="card p-8 text-[#a1a1aa]">
        "Add Login" (email/password, magic link, OAuth-ready + roles + RLS policies in your Neon DB) is built after the core database + migration foundation is verified.
        <div className="mt-4">
          <Link href={`/projects/${id}/database/tables`} className="text-[#f4a261]">Create tables manually for now →</Link>
        </div>
      </div>
    </div>
  );
}
