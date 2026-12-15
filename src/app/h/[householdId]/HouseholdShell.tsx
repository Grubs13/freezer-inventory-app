'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { createContext, startTransition, useCallback, useContext, useEffect, useMemo, useOptimistic, useRef, useState } from 'react';
import { TabBar, Toast, type Tab } from '@/components/frostbox/inventory';
import { Icon, Mark } from '@/components/frostbox/ui';
import { raiseKeyboard, VoiceSheet, type VoiceMode } from '@/components/frostbox/VoiceSheet';
import { localToday, type Draft, type InventoryItem, type Source } from '@/lib/domain';
import { apply, applyActions, editItem, editPack, loadInventory, toActions, type Action, type Applied, type ItemPatch, type PackPatch } from '@/lib/inventory';
import { freezerCookie, setPref, TZ_COOKIE } from '@/lib/prefs';
import { supabaseBrowser } from '@/lib/supabase/client';
import type { Change } from '@/lib/views';

type Freezer = { id: string; name: string };

type Household = {
  household: { id: string; name: string };
  freezers: Freezer[];
  freezer: Freezer;
  setFreezerId: (id: string) => void;
  items: InventoryItem[];
  inFreezer: InventoryItem[];
  today: string;
  busy: boolean;
  change: (c: Change, source?: Source) => Promise<void>;
  /** Correct an item or one of its packs. Each resolves to an error message, or null after showing `done`. */
  fixItem: (itemId: string, patch: ItemPatch, done: string) => Promise<string | null>;
  fixPack: (lotId: string, patch: PackPatch, done: string) => Promise<string | null>;
  openVoice: (mode: VoiceMode) => void;
};

const HouseholdContext = createContext<Household | null>(null);

export function useHousehold(): Household {
  const ctx = useContext(HouseholdContext);
  if (!ctx) throw new Error('useHousehold outside HouseholdShell');
  return ctx;
}

type ToastState = { text: string; detail?: string; undo?: Action[]; error?: boolean; freezerId: string };

export function HouseholdShell({ household, freezers, initialItems, initialFreezerId, initialToday, children }: {
  household: { id: string; name: string };
  freezers: Freezer[];
  initialItems: InventoryItem[];
  initialFreezerId: string;
  /** The server's best reading of the device's date, from the time zone cookie. Corrected after hydration. */
  initialToday: string;
  children: React.ReactNode;
}) {
  const supabase = useMemo(() => supabaseBrowser(), []);
  const pathname = usePathname();
  const [items, setItems] = useState(initialItems);
  const [freezerId, setFreezerIdState] = useState(initialFreezerId);
  const [today, setToday] = useState(initialToday);
  const [shown, preview] = useOptimistic(items, (current: InventoryItem[], actions: Action[]) => applyActions(current, actions, today));
  const [busy, setBusy] = useState(false);
  const [voice, setVoice] = useState<VoiceMode | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // The tab someone just tapped lights up straight away, before its page arrives.
  const [tapped, setTapped] = useState<Tab['id'] | null>(null);
  useEffect(() => setTapped(null), [pathname]);

  useEffect(() => {
    setToday(localToday());
    setPref(TZ_COOKIE, Intl.DateTimeFormat().resolvedOptions().timeZone);
  }, []);

  const setFreezerId = useCallback((id: string) => {
    setFreezerIdState(id);
    setPref(freezerCookie(household.id), id);
  }, [household.id]);

  const loads = useRef(0);
  /** Reloads the list. When reloads overlap, only the newest one's result is kept. */
  const refresh = useCallback(async () => {
    const load = ++loads.current;
    const next = await loadInventory(supabase, household.id);
    if (load === loads.current) startTransition(() => setItems(next));
  }, [supabase, household.id]);

  useEffect(() => {
    // One save can insert a movement per pack, so a burst of events becomes one reload.
    let pending: ReturnType<typeof setTimeout> | undefined;
    const soon = () => {
      clearTimeout(pending);
      pending = setTimeout(() => void refresh(), 300);
    };
    const channel = supabase
      .channel(`movements:${household.id}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'movements', filter: `household_id=eq.${household.id}` }, soon)
      .subscribe();
    const onFocus = () => {
      setToday(localToday());
      void refresh();
    };
    window.addEventListener('focus', onFocus);
    return () => {
      clearTimeout(pending);
      void supabase.removeChannel(channel);
      window.removeEventListener('focus', onFocus);
    };
  }, [supabase, household.id, refresh]);

  const show = useCallback((t: ToastState) => {
    clearTimeout(toastTimer.current);
    setToast(t);
    toastTimer.current = setTimeout(() => setToast(null), t.error ? 6000 : 5000);
  }, []);

  /** Shows the change at once, then saves it. If saving fails, the list goes back to what the database holds. */
  const run = useCallback((target: string, actions: Action[], source: Source) => new Promise<Applied>((resolve) => {
    setBusy(true);
    startTransition(async () => {
      preview(actions);
      const result = await apply(supabase, target, actions, source);
      if (!result.error) await refresh();
      setBusy(false);
      resolve(result);
    });
  }), [supabase, refresh, preview]);

  const change = useCallback(async (c: Change, source: Source = 'manual') => {
    const result = await run(freezerId, c.actions, source);
    if (result.error !== null) show({ text: 'Couldn’t save that', detail: result.error, error: true, freezerId });
    else show({ text: c.text, detail: c.detail, undo: result.undo, freezerId });
  }, [run, show, freezerId]);

  const fix = useCallback(async (write: () => Promise<string | null>, done: string) => {
    setBusy(true);
    const failure = await write();
    if (!failure) await refresh();
    setBusy(false);
    if (!failure) show({ text: done, freezerId });
    return failure;
  }, [refresh, show, freezerId]);
  const fixItem = useCallback((itemId: string, patch: ItemPatch, done: string) => fix(() => editItem(supabase, itemId, patch), done), [fix, supabase]);
  const fixPack = useCallback((lotId: string, patch: PackPatch, done: string) => fix(() => editPack(supabase, lotId, patch), done), [fix, supabase]);

  async function undo(t: ToastState) {
    const result = await run(t.freezerId, t.undo!, 'manual');
    show(result.error !== null ? { text: 'Couldn’t undo that', detail: result.error, error: true, freezerId: t.freezerId } : { text: 'Undone', freezerId: t.freezerId });
  }

  async function saveDrafts(drafts: Draft[], source: Source) {
    const result = await run(freezerId, toActions(drafts), source);
    if (result.error !== null) return result.error;
    setVoice(null);
    const noun = voice === 'import' ? (drafts.length === 1 ? 'item' : 'items') : (drafts.length === 1 ? 'change' : 'changes');
    show({ text: `${voice === 'import' ? 'Imported' : 'Saved'} ${drafts.length} ${noun}`, undo: result.undo, freezerId });
    return null;
  }

  const freezer = freezers.find((f) => f.id === freezerId) ?? freezers[0];
  const inFreezer = useMemo(() => shown.filter((i) => i.freezerId === freezer.id), [shown, freezer.id]);
  const base = `/h/${household.id}`;
  const tabs: Tab[] = [
    { id: 'inventory', label: 'Inventory', icon: 'freezer', href: base },
    { id: 'activity', label: 'Activity', icon: 'clock', href: `${base}/activity` },
    { id: 'households', label: 'Households', icon: 'layers', href: `${base}/households` },
    { id: 'settings', label: 'Settings', icon: 'settings', href: `${base}/settings` },
  ];
  const active = tapped ?? tabs.find((t) => t.href !== base && pathname.startsWith(t.href))?.id ?? 'inventory';

  const openVoice = (mode: VoiceMode) => {
    if (mode === 'voice') raiseKeyboard();
    setVoice(mode);
  };

  const value: Household = { household, freezers, freezer, setFreezerId, items: shown, inFreezer, today, busy, change, fixItem, fixPack, openVoice };

  return (
    <div className="shell">
      <aside className="shell__side" aria-label="Sidebar">
        <Link href={base} className="fb-side__logo"><Mark />Frostbox</Link>
        {tabs.map((t) => (
          <Link key={t.id} href={t.href} onClick={() => setTapped(t.id)} className="fb-side__nav" aria-current={t.id === active ? 'page' : undefined}>
            <Icon name={t.icon} size={18} />{t.label}
          </Link>
        ))}
        <label className="fb-side__freezer">
          <span className="t-overline muted">Freezer</span>
          <select className="input" value={freezer.id} onChange={(e) => setFreezerId(e.target.value)} aria-label="Freezer">
            {freezers.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </label>
      </aside>

      <main className="shell__main">
        <HouseholdContext.Provider value={value}>{children}</HouseholdContext.Provider>
      </main>

      <div className="shell__tabs">
        <TabBar items={tabs} active={active} onSelect={setTapped} onVoice={() => openVoice('voice')} voiceState={voice === 'voice' ? 'listening' : busy ? 'processing' : 'idle'} />
      </div>

      {voice && (
        <VoiceSheet key={voice} mode={voice} items={inFreezer} today={today} freezerName={freezers.length > 1 ? freezer.name : undefined} onSave={saveDrafts} onClose={() => setVoice(null)} />
      )}
      {toast && <Toast text={toast.text} detail={toast.detail} tone={toast.error ? 'error' : undefined} onUndo={toast.undo?.length ? () => undo(toast) : undefined} />}
    </div>
  );
}
