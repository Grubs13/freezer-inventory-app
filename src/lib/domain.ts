export const CATEGORIES = [
  { id: 'meat', label: 'Meat', months: 6 },
  { id: 'poultry', label: 'Poultry', months: 9 },
  { id: 'seafood', label: 'Seafood', months: 6 },
  { id: 'frozen_meals', label: 'Frozen meals', months: 3 },
  { id: 'vegetables', label: 'Vegetables', months: 8 },
  { id: 'fruit', label: 'Fruit', months: 8 },
  { id: 'baked_goods', label: 'Bread & baked', months: 3 },
  { id: 'desserts', label: 'Desserts', months: 2 },
  { id: 'other', label: 'Other', months: 6 },
] as const;
export type Category = (typeof CATEGORIES)[number]['id'];

export const UNITS = [
  { id: 'item', one: '', many: '' },
  { id: 'pack', one: 'pack', many: 'packs' },
  { id: 'bag', one: 'bag', many: 'bags' },
  { id: 'box', one: 'box', many: 'boxes' },
  { id: 'container', one: 'container', many: 'containers' },
  { id: 'tray', one: 'tray', many: 'trays' },
  { id: 'roll', one: 'roll', many: 'rolls' },
  { id: 'piece', one: 'piece', many: 'pieces' },
  { id: 'lb', one: 'lb', many: 'lb' },
  { id: 'oz', one: 'oz', many: 'oz' },
  { id: 'kg', one: 'kg', many: 'kg' },
  { id: 'g', one: 'g', many: 'g' },
] as const;
export type Unit = (typeof UNITS)[number]['id'];

export type Freshness = 'fresh' | 'soon' | 'expired';
export type Source = 'voice' | 'manual' | 'photo';

/** One pack: what went into the freezer on one day. */
export type Lot = { id: string; quantity: number; frozenOn: string; source: Source; /** Set by a person; null means use the category default. */ bestBy: string | null };

export type InventoryItem = {
  id: string;
  freezerId: string;
  name: string;
  category: Category;
  unit: Unit;
  /** Oldest first. Empty when the item has run out. */
  lots: Lot[];
};

export type AddDraft = {
  kind: 'add';
  name: string;
  quantity: number;
  unit: Unit;
  category: Category;
  frozenOn: string;
  /** Optional best-by set by hand. */
  bestBy?: string;
};

export type RemoveDraft = {
  kind: 'remove';
  heard: string;
  itemId: string | null;
  lotId: string | null;
  quantity: number;
  /** Other items that fit what was heard about as well, best first. */
  choices: string[];
};

export type Draft = AddDraft | RemoveDraft;

export const total = (item: InventoryItem) => item.lots.reduce((n, l) => n + l.quantity, 0);

export function categoryOf(id: Category) {
  return CATEGORIES.find((c) => c.id === id) ?? CATEGORIES[CATEGORIES.length - 1];
}

export function initials(label: string): string {
  return label
    .replace(/&/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

// Building a formatter costs far more than using one, and a list formats several dates per row.
export const monthDay = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
const monthDayYear = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

const DAY = 86_400_000;
const parse = (iso: string) => new Date(`${iso}T12:00:00`);
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function localToday(now = new Date()): string {
  return iso(now);
}

/** Today in a named time zone, so the server renders the date the person's device shows. Falls back to the server's own date. */
export function todayIn(timeZone: string | undefined, now = new Date()): string {
  if (!timeZone) return localToday(now);
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
    const part = (type: string) => parts.find((p) => p.type === type)!.value;
    return `${part('year')}-${part('month')}-${part('day')}`;
  } catch {
    return localToday(now);
  }
}

export function defaultBestBy(category: Category, frozenOn: string): string {
  const d = parse(frozenOn);
  d.setMonth(d.getMonth() + categoryOf(category).months);
  return iso(d);
}

/** The pack's own best-by when someone set one, otherwise the category's typical freezer life. */
export function bestBy(category: Category, lot: Pick<Lot, 'frozenOn' | 'bestBy'>): string {
  return lot.bestBy ?? defaultBestBy(category, lot.frozenOn);
}

/** Fresh until 75% of the time between going in and best-by has passed, then Use soon, then Past best. */
export function freshness(frozenOn: string, best: string, today: string): Freshness {
  const start = parse(frozenOn).getTime();
  const end = parse(best).getTime();
  const now = parse(today).getTime();
  if (now > end) return 'expired';
  if (end <= start) return 'soon';
  return (now - start) / (end - start) >= 0.75 ? 'soon' : 'fresh';
}

export function daysSince(frozenOn: string, today: string): number {
  return Math.round((parse(today).getTime() - parse(frozenOn).getTime()) / DAY);
}

export const FRESHNESS_LABEL: Record<Freshness, string> = { fresh: 'Fresh', soon: 'Use soon', expired: 'Past best' };

export function unitWord(quantity: number, unit: Unit): string {
  const u = UNITS.find((x) => x.id === unit)!;
  return quantity === 1 ? u.one : u.many;
}

export function formatNumber(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

export function formatAmount(quantity: number, unit: Unit): string {
  const word = unitWord(quantity, unit);
  return word ? `${formatNumber(quantity)} ${word}` : formatNumber(quantity);
}

/** "Sep 12", or "Sep 12, 2025" outside the current year. */
export function shortDate(frozenOn: string, today: string, withYear = false): string {
  const d = parse(frozenOn);
  const sameYear = d.getFullYear() === parse(today).getFullYear();
  return (withYear || !sameYear ? monthDayYear : monthDay).format(d);
}

/** "Added today", "Added yesterday", "Added Sep 12". */
export function addedLabel(frozenOn: string, today: string): string {
  const days = daysSince(frozenOn, today);
  if (days === 0) return 'Added today';
  if (days === 1) return 'Added yesterday';
  return `Added ${shortDate(frozenOn, today)}`;
}
