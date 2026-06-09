import Link from 'next/link';
export default async function StoragePlaceholder({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <div className="card p-8 text-[#a1a1aa]">Storage buckets (Supabase) + file metadata table generator is post-foundation. <Link href={`/projects/${id}/database/tables`} className="text-[#f4a261]">Tables →</Link></div>;
}
