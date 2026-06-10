import { NextRequest, NextResponse } from 'next/server';
import { devLogin } from '@/lib/auth';

export async function POST(req: NextRequest) {
  await devLogin();
  return NextResponse.json({ ok: true, message: 'Dev user logged in (admin for foundation). Set DEV_AUTH_ENABLED=false to disable dev auth.' });
}

export async function GET(request: NextRequest) {
  await devLogin();
  return NextResponse.redirect(new URL('/dashboard', request.url || 'http://localhost:3000'));
}
