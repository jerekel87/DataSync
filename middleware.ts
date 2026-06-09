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

  if (!user && (pathname.startsWith('/dashboard') || pathname.startsWith('/projects'))) {
    // During foundation: auto "log in" the dev user so everything just works.
    // In real life this would redirect to a real login page.
    const res = NextResponse.next();
    // We can't easily set cookie from middleware without the full token here,
    // so we rely on the /api/dev-login or a dev auto-login component.
    // For now just continue; pages will call devLogin if needed.
    return res;
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!api|_next/static|_next/image|favicon.ico).*)'],
};
