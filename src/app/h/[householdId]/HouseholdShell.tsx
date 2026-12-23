'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { createContext, startTransition, useCallback, useContext, useEffect, useMemo, useOptimistic, useRef, useState } from 'react';
import { ActivityScreen } from './activity/ActivityScreen';
import { InventoryScreen } from './InventoryScreen';
import { ItemDetail } from './item/[itemId]/ItemDetail';
import { TabBar, TabLink, Toast, type Tab } from '@/components/frostbox/inventory';
import { Icon, Mark } from '@/components/frostbox/ui';
import { raiseKeyboard, VoiceSheet, type VoiceMode } from '@/components/frostbox/VoiceSheet';
import { localToday, type Draft, type InventoryItem, type Source } from '@/lib/domain';
import {
  apply, applyActions, editItem, editPack, loadHousehold, toActions,
  type Action, type Applied, type HouseholdData, type ItemPatch, type Movement, type PackPatch,
} from '@/lib/inventory';
import { freezerCookie, setPref, TZ_COOKIE, WIDE_COOKIE } from '@/lib/prefs';
import { supabaseBrowser } from '@/lib/supabase/client';
import type { Change } from '@/lib/views';
import { startWorker, tellWorker } from '@/lib/worker';

type Freezer = { id: string; name: string };

type Household = {
  household: { id: string; name: string };
  freezers: Freezer[];
  freezer: Freezer;
  setFreezerId: (id: string) => void;
  items: InventoryItem[];
  inFreezer: InventoryItem[];
  /** The newest movements in the household, newest first. */
  log: Movement[];
  /** "You", or the first part of a member's email. */
  nameOf: (userId: string) => string;
  today: string;
  timeZone: string;
  /** Whether the desktop layout fits. Undefined until a device has told us, and then both layouts are drawn. */
  wide: boolean | undefined;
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

export function HouseholdShell({ loaded, userId, initialFreezerId, initialToday, initialTimeZone, initialWide, children }: {
  /** The household as the server last read it. A newer reading replaces what the shell holds. */
  loaded: HouseholdData;
  userId: string;
  initialFreezerId?: string;
  /** The server's best reading of the device's date and time zone, from a cookie. Corrected after hydration. */
  initialToday: string;
  initialTimeZone: string;
  initialWide?: boolean;
  children: React.ReactNode;
}) {
  const supabase = useMemo(() => supabaseBrowser(), []);
  const pathname = usePathname();
  const [data, setData] = useState(loaded);
  const [adopted, setAdopted] = useState(loaded);
  if (loaded !== adopted) {
    setAdopted(loaded);
    setData(loaded);
  }
  const { household, freezers, items, log, members } = data;
  const [chosenFreezer, setChosenFreezer] = useState(initialFreezerId);
  const freezer = freezers.find((f) => f.id === chosenFreezer) ?? freezers[0];
  const freezerId = freezer.id;
  const [today, setToday] = useState(initialToday);
  const [timeZone, setTimeZone] = useState(initialTimeZone);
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
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    setTimeZone(zone);
    setPref(TZ_COOKIE, zone);
  }, []);

  const [wide, setWide] = useState(initialWide);
  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 1024px)');
    const read = () => {
      setWide(desktop.matches);
      setPref(WIDE_COOKIE, desktop.matches ? '1' : '0');
    };
    read();
    desktop.addEventListener('change', read);
    return () => desktop.removeEventListener('change', read);
  }, []);

  const setFreezerId = useCallback((id: string) => {
    setChosenFreezer(id);
    setPref(freezerCookie(household.id), id);
  }, [household.id]);

  const loads = useRef(0);
  /** Reloads the household. When reloads overlap, only the newest one's result is kept. Offline, what's shown stays. */
  const refresh = useCallback(async () => {
    const load = ++loads.current;
    const next = await loadHousehold(supabase, household.id).catch(() => undefined);
    if (load !== loads.current || next === undefined) return;
    if (next === null) {
      // The household is gone, or no longer theirs. The query keeps the worker from answering with its kept page.
      tellWorker({ type: 'changing', path: `/h/${household.id}` });
      window.location.assign('/?all=1');
      return;
    }
    startTransition(() => setData((shown) => (JSON.stringify(shown) === JSON.stringify(next) ? shown : next)));
  }, [supabase, household.id]);

  // The page may have been drawn from the copy on this device, so catch up as soon as it runs.
  useEffect(() => {
    void refresh();
    void startWorker();
  }, [refresh]);

  // What the kept page would draw. When that changes, the worker fetches the page again.
  const base = `/h/${household.id}`;
  const drawn = useMemo(() => JSON.stringify([data, freezerId, wide, timeZone]), [data, freezerId, wide, timeZone]);
  const kept = useRef(drawn);
  useEffect(() => {
    if (kept.current === drawn) return;
    kept.current = drawn;
    tellWorker({ type: 'changed', path: base });
  }, [drawn, base]);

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

  const saves = useRef({ waiting: 0, last: Promise.resolve() as Promise<unknown> });
  /**
   * Shows the change at once, then saves it after any saves still waiting, so quick taps all count and land in order.
   * The last save in a run reloads the household, which also drops the preview of any save that failed.
   */
  const run = useCallback((target: string, actions: Action[], source: Source) => new Promise<Applied>((resolve) => {
    const queue = saves.current;
    queue.waiting++;
    setBusy(true);
    tellWorker({ type: 'changing', path: `/h/${household.id}` });
    startTransition(async () => {
      preview(actions);
      const saved = queue.last.then(() => apply(supabase, target, actions, source));
      queue.last = saved;
      const result = await saved;
      queue.waiting--;
      if (queue.waiting === 0) await refresh();
      if (queue.waiting === 0) setBusy(false);
      resolve(result);
    });
  }), [supabase, household.id, refresh, preview]);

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

  const inFreezer = useMemo(() => shown.filter((i) => i.freezerId === freezer.id), [shown, freezer.id]);
  const tabs: Tab[] = [
    { id: 'inventory', label: 'Inventory', icon: 'freezer', href: base, inShell: true },
    { id: 'activity', label: 'Activity', icon: 'clock', href: `${base}/activity`, inShell: true },
    { id: 'households', label: 'Households', icon: 'layers', href: `${base}/households` },
    { id: 'settings', label: 'Settings', icon: 'settings', href: `${base}/settings` },
  ];
  const itemId = pathname.startsWith(`${base}/item/`) ? pathname.slice(`${base}/item/`.length) : null;
  const screen = itemId ? <ItemDetail key={itemId} itemId={itemId} />
    : pathname === base ? <InventoryScreen />
    : pathname === `${base}/activity` ? <ActivityScreen />
    : children;
  const active = tapped ?? tabs.find((t) => t.href !== base && pathname.startsWith(t.href))?.id ?? 'inventory';

  const openVoice = useCallback((mode: VoiceMode) => {
    if (mode === 'voice') raiseKeyboard();
    setVoice(mode);
  }, []);

  const nameOf = useMemo(() => {
    const names = new Map(members.map((m) => [m.userId, m.userId === userId ? 'You' : m.email.split('@')[0]]));
    return (id: string) => names.get(id) ?? 'Former member';
  }, [members, userId]);
  // Kept the same between renders, so lighting up a tab or showing a toast doesn't redraw the whole screen.
  const value: Household = useMemo(
    () => ({ household, freezers, freezer, setFreezerId, items: shown, inFreezer, log, nameOf, today, timeZone, wide, change, fixItem, fixPack, openVoice }),
    [household, freezers, freezer, setFreezerId, shown, inFreezer, log, nameOf, today, timeZone, wide, change, fixItem, fixPack, openVoice],
  );

  return (
    <div className="shell">
      <aside className="shell__side" aria-label="Sidebar">
        <Link href={base} className="fb-side__logo"><Mark />Frostbox</Link>
        {tabs.map((t) => (
          <TabLink key={t.id} tab={t} onClick={() => setTapped(t.id)} className="fb-side__nav" aria-current={t.id === active ? 'page' : undefined}>
            <Icon name={t.icon} size={18} />{t.label}
          </TabLink>
        ))}
        <label className="fb-side__freezer">
          <span className="t-overline muted">Freezer</span>
          <select className="input" value={freezer.id} onChange={(e) => setFreezerId(e.target.value)} aria-label="Freezer">
            {freezers.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </label>
      </aside>

      <main className="shell__main">
        <HouseholdContext.Provider value={value}>{screen}</HouseholdContext.Provider>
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
