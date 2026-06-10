import { getCurrentUserOrThrow, requireProjectOwnership } from '@/lib/auth';
import { db, ensureControlPlaneReady } from '@/lib/db';
import { appProjects, databaseInstances } from '@/db/schema';
import { eq } from 'drizzle-orm';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Database, Table, FileText, Key, Settings, Activity, Shield, HardDrive, AlertTriangle, Sparkles } from 'lucide-react';

const TABS = [
  { href: '', label: 'Overview', icon: Database },
  { href: '/tables', label: 'Tables', icon: Table },
  { href: '/migrations', label: 'Migrations', icon: FileText },
  { href: '/ai', label: 'AI Assistant', icon: Sparkles },
  { href: '/rows', label: 'Rows', icon: Table },
  { href: '/sql', label: 'SQL Editor', icon: FileText },
  { href: '/auth', label: 'Auth', icon: Key },
  { href: '/storage', label: 'Storage', icon: HardDrive },
  { href: '/logs', label: 'Logs', icon: Activity },
  { href: '/security', label: 'Security / RLS', icon: Shield },
  { href: '/settings', label: 'Settings', icon: Settings },
];

export default async function DatabaseLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ id: string }>;
}) {
  const { id: appProjectId } = await params;
  const user = await getCurrentUserOrThrow();
  await requireProjectOwnership(appProjectId, user.id);

  // Early health check so the whole DB section shows nice guidance instead of crashing
  try {
    await ensureControlPlaneReady();
  } catch (e: any) {
    return (
      <div className="p-8">
        <div className="card p-8 border border-[#f4a261]/30 max-w-2xl">
          <div className="flex items-center gap-3 text-[#f4a261] mb-4">
            <AlertTriangle className="h-6 w-6" />
            <div className="font-semibold">Control plane database not reachable</div>
          </div>
          <pre className="text-xs whitespace-pre-wrap text-[#a1a1aa] bg-black/40 p-4 rounded border border-[#262626]">{e.message}</pre>
        </div>
      </div>
    );
  }

  const [project] = await db.select().from(appProjects).where(eq(appProjects.id, appProjectId)).limit(1);
  if (!project) notFound();

  const [dbInst] = await db
    .select()
    .from(databaseInstances)
    .where(eq(databaseInstances.appProjectId, appProjectId))
    .limit(1);

  return (
    <div className="min-h-screen flex flex-col">
      {/* Top bar */}
      <div className="border-b border-[#262626] bg-[#111] sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-6 h-14 flex items-center justify-between">
          <div className="flex items-center gap-4">
            <Link href="/dashboard" className="text-[#f4a261] text-sm hover:underline">← All Projects</Link>
            <div className="h-5 w-px bg-[#262626]" />
            <div>
              <span className="font-medium">{project.name}</span>
              <span className="ml-2 text-xs px-2 py-0.5 rounded bg-[#262626] text-[#a1a1aa]">Database</span>
            </div>
          </div>
          <div className="text-xs text-[#71717a]">
            {dbInst ? (
              <span className={`badge badge-${dbInst.status}`}>{dbInst.status}</span>
            ) : (
              'No database'
            )}
          </div>
        </div>
      </div>

      <div className="flex flex-1 max-w-7xl mx-auto w-full">
        {/* Sidebar */}
        <div className="w-56 border-r border-[#262626] py-6 px-3 text-sm">
          <div className="px-3 mb-3 text-[10px] tracking-[1px] text-[#71717a] font-medium">DATABASE</div>
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const href = `/projects/${appProjectId}/database${tab.href}`;
            return (
              <Link
                key={tab.href}
                href={href}
                className="nav-item mb-0.5"
              >
                <Icon className="h-4 w-4" />
                {tab.label}
              </Link>
            );
          })}
        </div>

        {/* Main content */}
        <div className="flex-1 p-8 overflow-auto">
          {children}
        </div>
      </div>
    </div>
  );
}
