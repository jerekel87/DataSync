'use client';

import { useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { createClient } from '@/lib/supabase-client';
import { toast } from 'sonner';

export default function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [devLoading, setDevLoading] = useState(false);

  const router = useRouter();
  const searchParams = useSearchParams();
  const returnTo = searchParams.get('returnTo') || '/dashboard';

  const supabase = createClient();

  async function handleEmailSignIn(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);

    try {
      const { error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (error) {
        toast.error(error.message);
        return;
      }

      toast.success('Signed in successfully');
      router.push(returnTo);
      router.refresh();
    } catch (err: any) {
      toast.error(err.message || 'Login failed');
    } finally {
      setLoading(false);
    }
  }

  async function handleDevLogin() {
    setDevLoading(true);
    try {
      const res = await fetch('/api/dev-login', { method: 'POST' });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Dev login failed (is DEV_AUTH_ENABLED enabled?)');
      }
      toast.success('Dev user logged in');
      router.push(returnTo);
      router.refresh();
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setDevLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-6 bg-[#0a0a0a]">
      <div className="w-full max-w-md">
        <div className="card p-8">
          <div className="flex items-center gap-3 mb-8">
            <div className="h-9 w-9 rounded bg-[#f4a261] flex items-center justify-center text-black font-bold text-xl">B</div>
            <div>
              <div className="font-semibold tracking-tight text-2xl">DataSync</div>
              <div className="text-xs text-[#a1a1aa] -mt-0.5">Neon + Supabase</div>
            </div>
          </div>

          <h1 className="text-xl font-semibold tracking-tight mb-2">Sign in</h1>
          <p className="text-sm text-[#a1a1aa] mb-6">
            Use the same Supabase project as your bolt.new clone for seamless shared identity.
          </p>

          <form onSubmit={handleEmailSignIn} className="space-y-4">
            <div>
              <label className="text-xs text-[#a1a1aa] block mb-1">Email</label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="input w-full"
                placeholder="you@example.com"
                required
              />
            </div>

            <div>
              <label className="text-xs text-[#a1a1aa] block mb-1">Password</label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="input w-full"
                placeholder="••••••••"
                required
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="btn btn-primary w-full"
            >
              {loading ? 'Signing in...' : 'Sign in with Email'}
            </button>
          </form>

          <div className="my-6 flex items-center gap-3">
            <div className="h-px flex-1 bg-[#262626]" />
            <span className="text-[10px] uppercase tracking-widest text-[#71717a]">or</span>
            <div className="h-px flex-1 bg-[#262626]" />
          </div>

          <button
            onClick={handleDevLogin}
            disabled={devLoading}
            className="btn btn-secondary w-full text-sm"
          >
            {devLoading ? 'Logging in...' : 'Use Dev Login (foundation / local testing)'}
          </button>

          <p className="mt-4 text-[11px] text-[#71717a] text-center">
            Dev login is only available when <span className="font-mono">DEV_AUTH_ENABLED</span> is not set to false.
            For production clone use, configure real Supabase keys and log in above (or via your clone).
          </p>
        </div>

        <p className="mt-6 text-center text-xs text-[#71717a]">
          After signing in you will be redirected back to your project or dashboard.
        </p>
      </div>
    </div>
  );
}
