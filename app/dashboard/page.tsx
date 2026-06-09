import { getCurrentUser, devLogin } from '@/lib/auth';
import { db, ensureControlPlaneReady } from '@/lib/db';
import { appProjects, databaseInstances } from '@/db/schema';
import { eq } from 'drizzle-orm';
import Link from 'next/link';
import { CreateDatabaseButton } from '@/components/database/CreateDatabaseButton';
import { Database, Plus, AlertTriangle } from 'lucide-react';

export default async function DashboardPage() {
  let user = await getCurrentUser();
  if (!user) {
    user = await devLogin();
  }

  // Check control plane connectivity early and show nice setup guidance if missing
  let controlPlaneReady = true;
  let setupError: string | null = null;

  try {
    await ensureControlPlaneReady();
  } catch (e: any) {
    controlPlaneReady = false;
    setupError = e.message || String(e);
  }

  let projectsWithDb: any[] = [];

  if (controlPlaneReady) {
    // Seed a default project for the dev user if none exists
    const existing = await db.select().from(appProjects).where(eq(appProjects.userId, user.id)).limit(5);

    let projects = existing;
    if (projects.length === 0) {
      const [proj] = await db
        .insert(appProjects)
        .values({
          userId: user.id,
          name: 'Demo App',
          slug: 'demo-app',
          plan: 'free',
        })
        .returning();
      projects = [proj];
    }

    // Load DB status for each
    projectsWithDb = await Promise.all(
      projects.map(async (p) => {
        const [dbInst] = await db
          .select()
          .from(databaseInstances)
          .where(eq(databaseInstances.appProjectId, p.id))
          .limit(1);
        return { ...p, database: dbInst };
      })
    );
  }

  if (!controlPlaneReady) {
    return (
      <div className="min-h-screen p-8">
        <div className="max-w-2xl mx-auto">
          <div className="flex items-center gap-3 mb-6">
            <div className="h-9 w-9 rounded bg-[#f4a261] flex items-center justify-center text-black font-bold text-xl">B</div>
            <div className="text-2xl font-semibold tracking-tighter">DataSync</div>
          </div>

          <div className="card p-8 border border-[#f4a261]/30">
            <div className="flex items-center gap-3 text-[#f4a261] mb-4">
              <AlertTriangle className="h-6 w-6" />
              <div className="font-semibold text-lg">Control plane database not reachable</div>
            </div>

            <div className="text-sm text-[#a1a1aa] mb-6 whitespace-pre-wrap font-mono bg-black/40 p-4 rounded border border-[#262626]">
              {setupError}
            </div>

            <div className="space-y-3 text-sm">
              <div className="font-medium">Run these commands (in this directory):</div>
              <pre className="code block p-4 overflow-auto">docker compose up -d
docker exec -it datasync-postgres psql -U datasync -c "CREATE DATABASE datasync_simulator;"
npm run db:push</pre>
              <div>Then refresh this page or restart <span className="font-mono">npm run dev</span>.</div>
            </div>

            <div className="mt-6 pt-6 border-t border-[#262626] text-xs text-[#71717a]">
              Once the control plane is up you will see your projects and be able to click <strong>Create Database</strong>.
              The mock provider will give you real tables + migrations against the local simulator (no real Neon spend).
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen">
      <div className="border-b border-[#262626] bg-[#111]">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="h-8 w-8 rounded bg-[#f4a261] flex items-center justify-center text-black font-bold">B</div>
            <div>
              <div className="font-semibold tracking-tight">DataSync</div>
              <div className="text-[10px] text-[#a1a1aa] -mt-1">Neon + Supabase</div>
            </div>
          </div>
          <div className="text-sm text-[#a1a1aa]">
            {user.email} • <span className="text-[#f4a261]">{user.role}</span>
          </div>
        </div>
      </div>

      <div className="max-w-6xl mx-auto px-6 py-10">
        <div className="flex items-end justify-between mb-8">
          <div>
            <h1 className="text-3xl font-semibold tracking-tighter">Your Projects</h1>
            <p className="text-[#a1a1aa] mt-1">Each project can have its own isolated Neon Postgres database, auth, and storage.</p>
          </div>
          <Link href="/projects/new" className="btn btn-secondary flex items-center gap-2">
            <Plus className="h-4 w-4" /> New App Project
          </Link>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {projectsWithDb.map((project) => (
            <div key={project.id} className="card p-6 flex flex-col">
              <div className="flex-1">
                <div className="flex items-center gap-3 mb-3">
                  <Database className="h-5 w-5 text-[#f4a261]" />
                  <div className="font-medium text-lg tracking-tight">{project.name}</div>
                </div>
                <div className="text-xs text-[#71717a] mb-4">/{project.slug}</div>

                {project.database ? (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-[#a1a1aa]">Database Status</span>
                      <span className={`badge badge-${project.database.status === 'active' ? 'active' : project.database.status}`}>
                        {project.database.status}
                      </span>
                    </div>
                    {project.database.neonProjectId && (
                      <div className="text-xs font-mono text-[#71717a] truncate">
                        {project.database.neonProjectId}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="text-sm text-[#a1a1aa]">No database yet. Create one for instant isolated Postgres.</div>
                )}
              </div>

              <div className="mt-6 pt-6 border-t border-[#262626] flex items-center justify-between">
                <CreateDatabaseButton
                  appProjectId={project.id}
                  currentStatus={project.database?.status}
                />
                <Link
                  href={`/projects/${project.id}/database`}
                  className="text-xs text-[#f4a261] hover:underline"
                >
                  Manage →
                </Link>
              </div>
            </div>
          ))}
        </div>

        <div className="mt-12 text-xs text-[#71717a] max-w-md">
          Foundation mode: Using <span className="font-mono text-[#f4a261]">NEON_MOCK=true</span> by default.
          All "Neon" databases are real schemas inside your local simulator Postgres (docker compose).
          Connection strings are encrypted at rest.
        </div>
      </div>
    </div>
  );
}
