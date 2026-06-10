/**
 * DataSync — Supabase clients (server-only)
 *
 * Provides:
 * - Browser-safe public client helpers (for future client components)
 * - Server client (with cookie handling for SSR / server components / actions)
 * - Service role client (privileged server-only operations)
 * - Helpers to extract/validate Supabase users from access tokens (for external clone API calls)
 * - User sync to local control-plane users table
 *
 * This is the foundation for Phase 1 external integration and the later full auth swap.
 * Never import this in client bundles (it uses server-only patterns and service keys).
 */

import { createServerClient } from '@supabase/ssr';
import { createClient, type User } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { db } from './db';
import { users } from '../db/schema';
import { eq } from 'drizzle-orm';
import type { SessionUser } from './auth';

// ---------------------------------------------------------------------------
// Environment guards
// ---------------------------------------------------------------------------

function requireSupabaseEnv() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) {
    throw new Error(
      'Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_ANON_KEY. ' +
      'See .env.example and run `supabase start` (local) or configure a hosted Supabase project.'
    );
  }
  return { url, anon };
}

function getServiceRoleKey(): string {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) {
    throw new Error(
      'SUPABASE_SERVICE_ROLE_KEY is required for privileged operations (bucket creation, user lookup with service role, etc.). ' +
      'Set it in .env.local (never expose to browser).'
    );
  }
  return key;
}

// ---------------------------------------------------------------------------
// Server client (respects cookies for auth state in server components/actions)
// ---------------------------------------------------------------------------

export async function createSupabaseServerClient() {
  const { url, anon } = requireSupabaseEnv();
  const cookieStore = await cookies();

  return createServerClient(url, anon, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet: Array<{ name: string; value: string; options?: any }>) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => {
            cookieStore.set(name, value, options);
          });
        } catch {
          // The `setAll` method was called from a Server Component.
          // This can be ignored if you have middleware refreshing user sessions.
        }
      },
    },
  });
}

// ---------------------------------------------------------------------------
// Service role client (full admin privileges, server ONLY)
// ---------------------------------------------------------------------------

let serviceClient: ReturnType<typeof createClient> | null = null;

export function createSupabaseServiceClient() {
  if (serviceClient) return serviceClient;

  const { url } = requireSupabaseEnv();
  const serviceKey = getServiceRoleKey();

  serviceClient = createClient(url, serviceKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
    global: {
      // Use service role for admin-level ops (user management, storage buckets, etc.)
    },
  });

  return serviceClient;
}

// ---------------------------------------------------------------------------
// Get authenticated Supabase user (from cookies in server context)
// ---------------------------------------------------------------------------

export async function getSupabaseUserFromCookies(): Promise<User | null> {
  try {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    return user;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Get user from access token (ideal for external API calls from a clone)
// The clone can forward the user's Supabase access token in Authorization: Bearer <token>
// or we can accept it in the request body for trusted server-to-server patterns.
// ---------------------------------------------------------------------------

export async function getSupabaseUserFromAccessToken(accessToken: string): Promise<User | null> {
  if (!accessToken) return null;

  try {
    const { url, anon } = requireSupabaseEnv();
    // Use anon client + the user's token to validate and fetch the user
    const supabase = createClient(url, anon, {
      global: {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      },
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });

    const {
      data: { user },
      error,
    } = await supabase.auth.getUser(accessToken);

    if (error || !user) return null;
    return user;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Ensure a Supabase user has a corresponding row in our local control-plane users table.
// This keeps ownership checks simple (we always have a local userId).
// Returns a SessionUser-shaped object compatible with existing auth code.
// ---------------------------------------------------------------------------

export async function ensureLocalUserFromSupabase(supabaseUser: User): Promise<SessionUser> {
  const email = supabaseUser.email || `user-${supabaseUser.id}@supabase.local`;
  const name = (supabaseUser.user_metadata?.full_name as string) || supabaseUser.email?.split('@')[0] || 'User';

  // Try to find existing local user by Supabase id or by email
  const [existingById] = await db
    .select()
    .from(users)
    .where(eq(users.id, supabaseUser.id))
    .limit(1);

  if (existingById) {
    return {
      id: existingById.id,
      email: existingById.email,
      role: (existingById.role as 'user' | 'admin') || 'user',
    };
  }

  const [existingByEmail] = await db
    .select()
    .from(users)
    .where(eq(users.email, email))
    .limit(1);

  if (existingByEmail) {
    // Link the Supabase id to the existing email row (common during migration)
    await db
      .update(users)
      .set({ id: supabaseUser.id, updatedAt: new Date() })
      .where(eq(users.id, existingByEmail.id));

    return {
      id: supabaseUser.id,
      email: existingByEmail.email,
      role: (existingByEmail.role as 'user' | 'admin') || 'user',
    };
  }

  // Create new local user record using the Supabase id as primary key
  const [created] = await db
    .insert(users)
    .values({
      id: supabaseUser.id,
      email,
      name,
      role: 'user',
      createdAt: new Date(),
      updatedAt: new Date(),
    })
    .onConflictDoNothing()
    .returning();

  const finalId = created?.id || supabaseUser.id;

  return {
    id: finalId,
    email,
    role: 'user',
  };
}

// ---------------------------------------------------------------------------
// Convenience: get a SessionUser from either Supabase (cookies or token) or dev session.
// This will be used to evolve getCurrentUser() in auth.ts without breaking foundation flows.
// ---------------------------------------------------------------------------

export async function getUserFromSupabase(options?: {
  accessToken?: string;
  preferCookies?: boolean;
}): Promise<SessionUser | null> {
  const { accessToken, preferCookies = true } = options || {};

  // Prefer cookies (for UI / server components when real Supabase session exists)
  if (preferCookies) {
    const user = await getSupabaseUserFromCookies();
    if (user) {
      return ensureLocalUserFromSupabase(user);
    }
  }

  // Try explicit access token (external clone API calls)
  if (accessToken) {
    const user = await getSupabaseUserFromAccessToken(accessToken);
    if (user) {
      return ensureLocalUserFromSupabase(user);
    }
  }

  return null;
}
