import { getCurrentUserOrThrow, devLogin } from '@/lib/auth';
import { db } from '@/lib/db';
import { appProjects } from '@/db/schema';
import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

export default async function NewProjectPage() {
  let user = await getCurrentUserOrThrow().catch(() => null);
  if (!user) user = await devLogin();

  async function createProject(formData: FormData) {
    'use server';
    const name = (formData.get('name') as string) || 'Untitled App';
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');

    const [proj] = await db
      .insert(appProjects)
      .values({
        userId: user!.id,
        name,
        slug: slug || 'untitled',
        plan: 'free',
      })
      .returning();

    redirect(`/dashboard`);
  }

  return (
    <div className="max-w-md mx-auto py-16 px-6">
      <h1 className="text-2xl font-semibold tracking-tighter mb-6">Create New App Project</h1>
      <form action={createProject} className="card p-6 space-y-4">
        <div>
          <label className="text-sm block mb-1">Project name</label>
          <input name="name" className="input w-full" placeholder="My SaaS" required />
        </div>
        <button type="submit" className="btn btn-primary w-full">Create Project</button>
      </form>
      <p className="text-xs text-[#71717a] mt-4">You can add a database to it from the dashboard.</p>
    </div>
  );
}
