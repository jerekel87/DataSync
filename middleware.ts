import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { getCurrentUser } from './lib/auth';

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Public routes
  if (
    pathname.startsWith('/_next') ||
    pathname.startsWith('/api/dev-login') ||
    pathname === '/' ||
    pathname.startsWith('/login')
  ) {
    return NextResponse.next();
  }

  const user = await getCurrentUser();

  const isProtected = pathname.startsWith('/dashboard') || pathname.startsWith('/projects');

  if (!user && isProtected) {
    // Phase 2+: Require real auth (Supabase session from clone or direct login).
    // When DEV_AUTH_ENABLED=true (default for foundation), the /login page will offer a dev login button.
    const loginUrl = new URL('/login', request.url);
    loginUrl.searchParams.set('returnTo', pathname + request.nextUrl.search);
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!api|_next/static|_next/image|favicon.ico).*)'],
};
