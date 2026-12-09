import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { HouseholdShell } from './HouseholdShell';
import { todayIn } from '@/lib/domain';
import { loadInventory } from '@/lib/inventory';
import { freezerCookie, TZ_COOKIE } from '@/lib/prefs';
import { requireUser } from '@/lib/supabase/server';

export default async function HouseholdLayout({ params, children }: { params: Promise<{ householdId: string }>; children: React.ReactNode }) {
  const { householdId } = await params;
  const { supabase } = await requireUser();
  const [{ data: household }, { data: freezers }, items] = await Promise.all([
    supabase.from('households').select('id, name').eq('id', householdId).maybeSingle(),
    supabase.from('freezers').select('id, name').eq('household_id', householdId).order('created_at'),
    loadInventory(supabase, householdId).catch((e: Error) => e),
  ]);
  if (!household || !freezers?.length) notFound();
  if (items instanceof Error) throw items;
  const store = await cookies();
  const saved = store.get(freezerCookie(householdId))?.value;

  return (
    <HouseholdShell key={freezers.map((f) => f.id + f.name).join()} household={household} freezers={freezers} initialItems={items}
      initialFreezerId={freezers.some((f) => f.id === saved) ? saved! : freezers[0].id} initialToday={todayIn(store.get(TZ_COOKIE)?.value)}>
      {children}
    </HouseholdShell>
  );
}
