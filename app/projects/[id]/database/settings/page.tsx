import Link from 'next/link';
export default async function SettingsPlaceholder({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <div className="card p-8 text-[#a1a1aa]">Pause, delete, transfer, region settings, and usage — post-foundation. <Link href={`/projects/${id}/database`} className="text-[#f4a261]">Back to Overview</Link></div>;
}
