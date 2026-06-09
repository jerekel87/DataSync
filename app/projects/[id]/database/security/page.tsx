import Link from 'next/link';
export default async function SecurityPlaceholder({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <div className="card p-8 text-[#a1a1aa]">RLS policy generator and simulator is post-foundation. <Link href={`/projects/${id}/database/migrations`} className="text-[#f4a261]">Use Migrations to add policies manually for now →</Link></div>;
}
