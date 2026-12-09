import { createServerClient } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { cookieOptions, supabaseUrl } from './config';

export async function supabaseServer() {
  const store = await cookies();
  return createServerClient(supabaseUrl(), process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    cookieOptions,
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => {
        try {
          for (const { name, value, options } of list) store.set(name, value, options);
        } catch {
          // Server components cannot set cookies; proxy.ts refreshes the session instead.
        }
      },
    },
  });
}

/** Checks the session token's signature locally, so a page doesn't wait on a call to Supabase Auth. */
export async function requireUser() {
  const supabase = await supabaseServer();
  const { data } = await supabase.auth.getClaims();
  if (!data) redirect('/login');
  return { supabase, user: { id: data.claims.sub, email: data.claims.email } };
}

export function supabaseAdmin() {
  return createClient(supabaseUrl(), process.env.SUPABASE_SECRET_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
