import { signOut } from '@/app/actions';
import { HouseholdList } from '@/components/frostbox/HouseholdList';
import { requireUser } from '@/lib/supabase/server';

type Params = { params: Promise<{ householdId: string }>; searchParams: Promise<{ error?: string }> };

export default async function HouseholdsPage({ params, searchParams }: Params) {
  const { householdId } = await params;
  const { error } = await searchParams;
  const { supabase, user } = await requireUser();
  await supabase.rpc('accept_my_invites');
  const { data: households } = await supabase.from('households').select('id, name').order('created_at');

  return (
    <div className="stack" style={{ gap: 'var(--space-6)', maxWidth: 640 }}>
      <header className="screenhead" style={{ paddingBottom: 0 }}>
        <div>
          <div className="t-overline muted">Signed in as {user.email}</div>
          <h1 className="t-title screenhead__title">Households</h1>
        </div>
        <form action={signOut}><button className="fb-btn fb-btn--ghost fb-btn--sm">Sign out</button></form>
      </header>
      <HouseholdList households={households ?? []} current={householdId} from={householdId} error={error} />
    </div>
  );
}
