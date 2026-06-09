/**
 * Minimal dev-friendly auth + ownership for the foundation.
 *
 * In production you would replace getCurrentUser() with real Supabase:
 *   const supabase = createServerClient(...)
 *   const { data: { user } } = await supabase.auth.getUser()
 *
 * For the foundation gate we use a signed cookie so the app is immediately usable
 * without requiring a full Supabase project + email setup on day one.
 *
 * All ownership checks live here so isolation bugs are centralized.
 */

import { cookies } from 'next/headers';
import { SignJWT, jwtVerify } from 'jose';
import { nanoid } from 'nanoid';
import { db } from './db';
import { appProjects, databaseInstances } from '../db/schema';
import { eq } from 'drizzle-orm';

const SESSION_COOKIE = 'datasync_session';
const SESSION_TTL = 60 * 60 * 24 * 7; // 7 days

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
 * Call from a /dev-login route or button during foundation.
 */
export async function devLogin(email = 'dev@datasync.local') {
  const user: SessionUser = {
    id: 'dev-user-1', // stable for testing ownership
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
 * Helper used by middleware and actions.
 */
export async function getCurrentUserOrThrow(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) throw new Error('UNAUTHENTICATED');
  return user;
}
