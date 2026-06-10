/**
 * DataSync — Browser Supabase client (client components only)
 *
 * Use this in 'use client' components for sign-in, sign-out, etc.
 * For server components / actions / Route Handlers, use lib/supabase.ts instead.
 *
 * This enables direct Supabase login in DataSync (useful when testing standalone
 * or when the clone redirects the user here).
 *
 * When your bolt clone uses the same Supabase project, sessions can be shared
 * via cookies (if same-site) or by passing access tokens to the DataSync APIs.
 */

import { createBrowserClient } from '@supabase/ssr';

export function createClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !anonKey) {
    throw new Error(
      'Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_ANON_KEY for browser Supabase client.'
    );
  }

  return createBrowserClient(url, anonKey);
}
