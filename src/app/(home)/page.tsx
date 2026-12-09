import { redirect } from 'next/navigation';
import { signOut } from '../actions';
import { HouseholdList } from '@/components/frostbox/HouseholdList';
import { Mark } from '@/components/frostbox/ui';
import { requireUser } from '@/lib/supabase/server';

export default async function Home({ searchParams }: { searchParams: Promise<{ all?: string; error?: string }> }) {
  const { all, error } = await searchParams;
  const { supabase, user } = await requireUser();
  await supabase.rpc('accept_my_invites');
  const { data: households } = await supabase.from('households').select('id, name').order('created_at');
  const list = households ?? [];
  if (list.length === 1 && !all) redirect(`/h/${list[0].id}`);

  return (
    <main className="page stack" style={{ gap: 'var(--space-6)' }}>
      <header className="screenhead" style={{ paddingBottom: 0 }}>
        <div className="auth__brand"><Mark size={36} />Frostbox</div>
        <form action={signOut}><button className="fb-btn fb-btn--ghost fb-btn--sm">Sign out</button></form>
      </header>
      <div>
        <h1 className="t-title">Households</h1>
        <p className="muted t-label" style={{ fontWeight: 400 }}>Signed in as {user.email}</p>
      </div>
      <HouseholdList households={list} error={error} />
    </main>
  );
}
