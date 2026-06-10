import { getDatabaseForProject } from '@/app/actions/database';
import { enableAuthTemplate } from '@/app/actions/database';
import { getCurrentUserOrThrow } from '@/lib/auth';
import Link from 'next/link';

async function handleEnableAuth(formData: FormData) {
  'use server';
  const appProjectId = formData.get('appProjectId') as string;
  const template = (formData.get('template') as any) || 'email-password';
  await enableAuthTemplate(appProjectId, template);
}

export default async function AuthPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: appProjectId } = await params;
  const inst = await getDatabaseForProject(appProjectId);
  const user = await getCurrentUserOrThrow();

  if (!inst) {
    return <div className="card p-8 text-[#a1a1aa]">Create a database first to enable auth templates.</div>;
  }

  return (
    <div>
      <h2 className="text-xl font-semibold tracking-tight mb-2">Auth Templates</h2>
      <p className="text-sm text-[#a1a1aa] mb-6">
        One-click templates that add profiles table + RLS policies directly into your isolated Neon database.
        Changes go through the migration system for safety and audit.
      </p>

      <div className="grid gap-4 max-w-2xl">
        {(['email-password', 'magic-link', 'basic-rls'] as const).map((t) => (
          <div key={t} className="card p-6">
            <div className="font-medium mb-2 capitalize">{t.replace('-', ' ')} + Profiles + RLS</div>
            <p className="text-sm text-[#a1a1aa] mb-4">
              {t === 'email-password' && 'Creates profiles table + RLS + basic new user trigger for email/password auth.'}
              {t === 'magic-link' && 'Same as email/password but optimized for passwordless magic links.'}
              {t === 'basic-rls' && 'Lightweight profiles table with row level security policies.'}
            </p>
            <form action={handleEnableAuth}>
              <input type="hidden" name="appProjectId" value={appProjectId} />
              <input type="hidden" name="template" value={t} />
              <button type="submit" className="btn btn-primary text-sm">Add Login Template</button>
            </form>
          </div>
        ))}
      </div>

      <div className="mt-8 text-xs text-[#71717a]">
        After enabling, generated apps can use the profiles table with RLS. See the Connect tab (or example code in integrations) for client setup.
        Full example app connection code will be expanded in later phases.
      </div>
    </div>
  );
}
