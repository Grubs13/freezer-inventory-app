import type { SupabaseClient } from '@supabase/supabase-js';
import type { Category, Draft, InventoryItem, Lot, Source, Unit } from './domain';

type ItemRow = { id: string; freezer_id: string; name: string; category: Category; unit: Unit };
type LotRow = { id: string; item_id: string; quantity: number | string; frozen_on: string; best_by: string | null; source: Source };

export type Movement = { id: number; itemId: string; delta: number; source: string; userId: string; at: string };
type MovementRow = { id: number; item_id: string; delta: number | string; source: string; user_id: string; created_at: string };

/** The newest movements kept with the household. A shorter log than this is the whole history. */
export const LOG_SIZE = 100;

/** Everything the household's screens draw from, so moving between them needs no request. */
export type HouseholdData = {
  household: { id: string; name: string };
  /** Oldest first, never empty. */
  freezers: { id: string; name: string }[];
  items: InventoryItem[];
  /** Newest first. */
  log: Movement[];
  members: { userId: string; email: string }[];
};

const toMovement = (m: MovementRow): Movement => ({ id: m.id, itemId: m.item_id, delta: Number(m.delta), source: m.source, userId: m.user_id, at: m.created_at });
const MOVEMENT = 'id, item_id, delta, source, user_id, created_at';

/** Resolves to null when there is no such household, or it isn't theirs to see. Throws when the database can't be reached. */
export async function loadHousehold(supabase: SupabaseClient, householdId: string): Promise<HouseholdData | null> {
  const [household, freezers, items, log, members] = await Promise.all([
    supabase.from('households').select('id, name').eq('id', householdId).maybeSingle(),
    supabase.from('freezers').select('id, name').eq('household_id', householdId).order('created_at'),
    loadInventory(supabase, householdId).catch((e: Error) => e),
    supabase.from('movements').select(MOVEMENT).eq('household_id', householdId).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(LOG_SIZE),
    supabase.from('memberships').select('user_id, email').eq('household_id', householdId),
  ]);
  if (household.error?.code === '22P02') return null; // The address holds something that isn't an id.
  const failed = household.error ?? freezers.error ?? log.error ?? members.error;
  if (failed) throw new Error(failed.message);
  if (items instanceof Error) throw items;
  if (!household.data || !freezers.data?.length) return null;
  return {
    household: household.data,
    freezers: freezers.data,
    items,
    log: (log.data as MovementRow[]).map(toMovement),
    members: members.data!.map((m) => ({ userId: m.user_id as string, email: m.email as string })),
  };
}

export async function loadItemLog(supabase: SupabaseClient, itemId: string): Promise<Movement[] | null> {
  const { data } = await supabase.from('movements').select(MOVEMENT).eq('item_id', itemId).order('created_at', { ascending: false }).limit(50);
  return data && (data as MovementRow[]).map(toMovement);
}

async function loadInventory(supabase: SupabaseClient, householdId: string): Promise<InventoryItem[]> {
  const [items, lots] = await Promise.all([
    supabase.from('items').select('id, freezer_id, name, category, unit').eq('household_id', householdId).order('name'),
    supabase.from('lots').select('id, item_id, quantity, frozen_on, best_by, source').eq('household_id', householdId).order('frozen_on').order('created_at'),
  ]);
  if (items.error) throw new Error(items.error.message);
  if (lots.error) throw new Error(lots.error.message);

  const byItem = new Map<string, Lot[]>();
  for (const l of lots.data as LotRow[]) {
    const list = byItem.get(l.item_id) ?? [];
    list.push({ id: l.id, quantity: Number(l.quantity), frozenOn: l.frozen_on, bestBy: l.best_by, source: l.source });
    byItem.set(l.item_id, list);
  }
  return (items.data as ItemRow[]).map((r) => ({
    id: r.id,
    freezerId: r.freezer_id,
    name: r.name,
    category: r.category,
    unit: r.unit,
    lots: byItem.get(r.id) ?? [],
  }));
}

/** The JSON shape apply_actions accepts. Undo results come back in the same shape. */
export type Action =
  | { kind: 'add'; name?: string; category?: Category; unit?: Unit; item_id?: string; lot_id?: string; quantity: number; frozen_on?: string; best_by?: string }
  | { kind: 'remove'; item_id: string; lot_id?: string; quantity: number };

const UNSAVED = 'pending-';
/** A pack shown before its save finishes. It has no id in the database yet, so nothing can be asked of it by id. */
export const isUnsaved = (lotId: string) => lotId.startsWith(UNSAVED);

/**
 * The inventory as it will look once apply_actions saves these actions, mirroring its rules: an add joins the named
 * pack or the pack frozen that day, a remove empties the named pack or the oldest packs first, and empty packs go.
 * Actions that create items are left out, since only the database knows their ids.
 */
export function applyActions(items: InventoryItem[], actions: Action[], today: string): InventoryItem[] {
  return items.map((item) => {
    const mine = actions.filter((a) => a.item_id === item.id);
    if (!mine.length) return item;
    let lots: Lot[] = item.lots.map((l) => ({ ...l }));
    for (const a of mine) {
      if (a.kind === 'add') {
        const frozenOn = a.frozen_on ?? today;
        const lot = lots.find((l) => (a.lot_id ? l.id === a.lot_id : l.frozenOn === frozenOn));
        if (lot) lot.quantity += a.quantity;
        else lots = [...lots, { id: `${UNSAVED}${frozenOn}`, quantity: a.quantity, frozenOn, bestBy: a.best_by ?? null, source: 'manual' as const }]
          .sort((x, y) => x.frozenOn.localeCompare(y.frozenOn));
      } else {
        let left = a.quantity;
        for (const l of lots) {
          if (left <= 0) break;
          if (a.lot_id && l.id !== a.lot_id) continue;
          const take = Math.min(l.quantity, left);
          l.quantity -= take;
          left -= take;
        }
      }
      lots = lots.filter((l) => l.quantity > 0);
    }
    return { ...item, lots };
  });
}

export type Applied = { error: string } | { error: null; undo: Action[] };

export function toActions(drafts: Draft[]): Action[] {
  return drafts.map((d) =>
    d.kind === 'add'
      ? { kind: 'add', name: d.name.trim(), category: d.category, unit: d.unit, quantity: d.quantity, frozen_on: d.frozenOn, ...(d.bestBy ? { best_by: d.bestBy } : {}) }
      : { kind: 'remove', item_id: d.itemId!, quantity: d.quantity, ...(d.lotId ? { lot_id: d.lotId } : {}) },
  );
}

export type ItemPatch = { name?: string; category?: Category; unit?: Unit; freezer_id?: string };
export type PackPatch = { frozen_on?: string; best_by?: string | null };

/** Correct an item's name, category, unit or freezer. Resolves to an error message or null. */
export async function editItem(supabase: SupabaseClient, itemId: string, patch: ItemPatch): Promise<string | null> {
  const { error } = await supabase.from('items').update(patch).eq('id', itemId);
  if (!error) return null;
  if (error.code === '23505') return 'That freezer already has an item with this name and unit.';
  if (error.code === '23514') return 'Names need 1 to 80 characters.';
  return error.message;
}

/** Correct one pack's date in, or set its best-by. A null best-by goes back to the category default. */
export async function editPack(supabase: SupabaseClient, lotId: string, patch: PackPatch): Promise<string | null> {
  const { error } = await supabase.from('lots').update(patch).eq('id', lotId);
  if (!error) return null;
  if (error.code === '23505') return 'Another pack of this item went in that day.';
  if (error.code === '23514') return 'Best-by can’t be before the day it went in.';
  return error.message;
}

export async function apply(supabase: SupabaseClient, freezerId: string, actions: Action[], source: Source): Promise<Applied> {
  const { data, error } = await supabase.rpc('apply_actions', { p_freezer_id: freezerId, p_actions: actions, p_source: source });
  return error ? { error: error.message } : { error: null, undo: data as Action[] };
}
