import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { HouseholdShell } from './HouseholdShell';
import { todayIn } from '@/lib/domain';
import { loadHousehold } from '@/lib/inventory';
import { freezerCookie, TZ_COOKIE, WIDE_COOKIE } from '@/lib/prefs';
import { requireUser } from '@/lib/supabase/server';

export default async function HouseholdLayout({ params, children }: { params: Promise<{ householdId: string }>; children: React.ReactNode }) {
  const { householdId } = await params;
  const { supabase, user } = await requireUser();
  const loaded = await loadHousehold(supabase, householdId);
  if (!loaded) notFound();
  const store = await cookies();
  const timeZone = store.get(TZ_COOKIE)?.value;
  const wide = store.get(WIDE_COOKIE)?.value;

  return (
    <HouseholdShell loaded={loaded} userId={user.id} initialFreezerId={store.get(freezerCookie(householdId))?.value}
      initialToday={todayIn(timeZone)} initialTimeZone={timeZone ?? 'UTC'} initialWide={wide === undefined ? undefined : wide === '1'}>
      {children}
    </HouseholdShell>
  );
}
