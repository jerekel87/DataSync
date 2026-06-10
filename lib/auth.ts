/**
 * Auth layer for DataSync.
 *
 * Supports two modes (Phase 1+):
 *   1. Dev / foundation mode: signed jose JWT cookie (stable 'dev-user-1' for easy local testing).
 *   2. Real Supabase: validates sessions from cookies (UI) or Authorization: Bearer <access_token> (external clone API calls).
 *
 * getCurrentUser() now tries Supabase first (cookies), falls back to dev JWT.
 * New helpers exist for Route Handlers that receive tokens from a bolt.new clone.
 *
 * Ownership checks remain centralized and strict.
 * Local `users` table is kept in sync for simple foreign keys and ownership.
 */

import { cookies } from 'next/headers';
import { SignJWT, jwtVerify } from 'jose';
import { nanoid } from 'nanoid';
import { db } from './db';
import { appProjects, databaseInstances } from '../db/schema';
import { eq } from 'drizzle-orm';
import {
  getSupabaseUserFromCookies,
  getSupabaseUserFromAccessToken,
  ensureLocalUserFromSupabase,
  getUserFromSupabase,
} from './supabase';
import type { NextRequest } from 'next/server';

const SESSION_COOKIE = 'datasync_session';
const SESSION_TTL = 60 * 60 * 24 * 7; // 7 days

/**
 * Phase 2: Dev auth is opt-in for foundation / local testing.
 * Set DEV_AUTH_ENABLED=false (or 0) in .env to force real Supabase-only auth.
 * This makes Supabase the primary path for clone integration and production.
 */
function isDevAuthEnabled(): boolean {
  const v = process.env.DEV_AUTH_ENABLED;
  if (v === 'false' || v === '0') return false;
  return true; // default: enabled for easy foundation / local dev
}

function getSessionSecret() {
  const secret = process.env.SESSION_SECRET || process.env.SECRET_MASTER_KEY;
  if (!secret) {
    // Allow build/prerender to succeed. Real usage will fail loudly at request time.
    if (process.env.NODE_ENV === 'production' && process.env.NEXT_PHASE === 'phase-production-build') {
      return new TextEncoder().encode('build-placeholder-insecure-key');
    }
    throw new Error('SESSION_SECRET or SECRET_MASTER_KEY must be set (see .env.example)');
  }
  return new TextEncoder().encode(secret);
}

export type SessionUser = {
  id: string;
  email: string;
  role: 'user' | 'admin';
};

export async function createSession(user: SessionUser): Promise<string> {
  const secret = getSessionSecret();
  const token = await new SignJWT({ ...user })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_TTL}s`)
    .setJti(nanoid())
    .sign(secret);
  return token;
}

export async function getCurrentUser(): Promise<SessionUser | null> {
  // Always try real Supabase first (cookies from shared Supabase project with clone, or direct login)
  try {
    const supabaseUser = await getUserFromSupabase({ preferCookies: true });
    if (supabaseUser) {
      return supabaseUser;
    }
  } catch {
    // Fall through
  }

  // Dev / foundation fallback (only if explicitly allowed)
  if (!isDevAuthEnabled()) {
    return null;
  }

  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;
  if (!token) return null;

  try {
    const secret = getSessionSecret();
    const { payload } = await jwtVerify(token, secret);
    return {
      id: payload.id as string,
      email: payload.email as string,
      role: (payload.role as 'user' | 'admin') || 'user',
    };
  } catch {
    return null;
  }
}

/**
 * For Route Handlers / external API calls from a bolt.new clone.
 * Supports:
 *   - Authorization: Bearer <supabase-access-token>
 *   - Optional dev token for local testing
 *   - Falls back to cookie-based dev session
 */
export async function getCurrentUserFromRequest(request: NextRequest): Promise<SessionUser | null> {
  // 1. Try Supabase access token from Authorization header (preferred for clone-to-DataSync calls)
  const authHeader = request.headers.get('authorization') || request.headers.get('Authorization');
  if (authHeader?.toLowerCase().startsWith('bearer ')) {
    const accessToken = authHeader.slice(7).trim();
    try {
      const supabaseUser = await getUserFromSupabase({ accessToken, preferCookies: false });
      if (supabaseUser) {
        return supabaseUser;
      }
    } catch {
      // continue to other methods
    }
  }

  // 2. Try dev JWT from cookie (local testing) — only if dev auth enabled
  if (isDevAuthEnabled()) {
    const cookieToken = request.cookies.get(SESSION_COOKIE)?.value;
    if (cookieToken) {
      try {
        const secret = getSessionSecret();
        const { payload } = await jwtVerify(cookieToken, secret);
        return {
          id: payload.id as string,
          email: payload.email as string,
          role: (payload.role as 'user' | 'admin') || 'user',
        };
      } catch {
        // ignore
      }
    }
  }

  // 3. Cookie-based Supabase (shared session with clone using same Supabase project)
  try {
    const supabaseUser = await getUserFromSupabase({ preferCookies: true });
    if (supabaseUser) return supabaseUser;
  } catch {}

  return null;
}

/**
 * Like getCurrentUserOrThrow but accepts a NextRequest (for API routes).
 */
export async function getCurrentUserFromRequestOrThrow(request: NextRequest): Promise<SessionUser> {
  const user = await getCurrentUserFromRequest(request);
  if (!user) throw new Error('UNAUTHENTICATED');
  return user;
}

export async function setSessionCookie(token: string) {
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_TTL,
  });
}

export async function clearSession() {
  const cookieStore = await cookies();
  cookieStore.delete(SESSION_COOKIE);
}

/**
 * Dev helper — creates a deterministic dev user and logs them in.
 * Only available when DEV_AUTH_ENABLED is not explicitly disabled.
 * In real Supabase / clone setups, use proper Supabase login instead.
 */
export async function devLogin(email = 'dev@datasync.local') {
  if (!isDevAuthEnabled()) {
    throw new Error('Dev authentication is disabled (DEV_AUTH_ENABLED=false). Use real Supabase login instead.');
  }

  const user: SessionUser = {
    id: 'dev-user-1', // stable for testing ownership (only in dev auth mode)
    email,
    role: 'admin', // give admin during foundation so we can see everything
  };
  const token = await createSession(user);
  await setSessionCookie(token);
  return user;
}

/**
 * Strict ownership check. Throws on failure (caller should turn into 403 or redirect).
 */
export async function requireProjectOwnership(appProjectId: string, userId: string) {
  const [proj] = await db
    .select()
    .from(appProjects)
    .where(eq(appProjects.id, appProjectId))
    .limit(1);

  if (!proj) {
    throw new Error('PROJECT_NOT_FOUND');
  }
  if (proj.userId !== userId) {
    // In future: also allow admin role from JWT
    throw new Error('FORBIDDEN');
  }
  return proj;
}

export async function requireDatabaseOwnership(databaseInstanceId: string, userId: string) {
  const [inst] = await db
    .select()
    .from(databaseInstances)
    .where(eq(databaseInstances.id, databaseInstanceId))
    .limit(1);

  if (!inst) throw new Error('DB_NOT_FOUND');

  await requireProjectOwnership(inst.appProjectId, userId);
  return inst;
}

/**
 * Helper used by middleware and actions (server components / server actions).
 * Tries Supabase then dev session.
 */
export async function getCurrentUserOrThrow(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) throw new Error('UNAUTHENTICATED');
  return user;
}

/**
 * Convenience for API routes: resolves the user (Supabase token preferred) and
 * returns both the SessionUser and the raw Supabase access token (if present).
 * Useful when you need to forward the token or log the source.
 */
export async function getApiUser(request: NextRequest): Promise<{
  user: SessionUser;
  accessToken?: string;
  source: 'supabase' | 'dev';
}> {
  const authHeader = request.headers.get('authorization') || request.headers.get('Authorization');
  let accessToken: string | undefined;

  if (authHeader?.toLowerCase().startsWith('bearer ')) {
    accessToken = authHeader.slice(7).trim();
  }

  const user = await getCurrentUserFromRequestOrThrow(request);

  // Heuristic: if we got here via a bearer token that produced a non-dev id, treat as supabase
  const source = accessToken && user.id !== 'dev-user-1' ? 'supabase' : 'dev';

  return { user, accessToken, source };
}

/**
 * For Phase 1/2 integration tests / clone simulation (dev auth only).
 * Creates a local user row for a fake Supabase user id.
 */
export async function ensureDevSupabaseUserForTesting(
  supabaseUserId = 'test-supabase-user-123',
  email = 'clone-tester@datasync.local'
): Promise<SessionUser> {
  if (!isDevAuthEnabled()) {
    throw new Error('ensureDevSupabaseUserForTesting is only available when DEV_AUTH_ENABLED is not disabled.');
  }
  // This bypasses real Supabase validation — only for local integration testing of the clone path.
  const fakeUser = {
    id: supabaseUserId,
    email,
    user_metadata: {},
  } as any;

  return ensureLocalUserFromSupabase(fakeUser);
}
