import { CATEGORIES, type AddDraft, type Category, type InventoryItem, type Unit } from './domain';
import { guessCategory, readItemText, similarity } from './parse';

export type Cell = string | number | boolean | Date | null | undefined;

export type Imported = {
  drafts: AddDraft[];
  /** Rows that had food but no date, or a date we couldn't read. They are dated today. */
  undated: string[];
  /** 1-based row numbers of rows with no food named. */
  skipped: number[];
};

/** Splits CSV or tab-separated text into rows. Handles quoted cells with commas, quotes and line breaks. */
export function parseDelimited(text: string): string[][] {
  const body = text.replace(/^﻿/, '');
  const firstLine = body.split(/\r?\n/, 1)[0].replace(/"[^"]*"/g, '');
  const count = (c: string) => firstLine.split(c).length - 1;
  const sep = count('\t') > 0 && count('\t') >= count(',') ? '\t' : count(';') > count(',') ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (quoted) {
      if (c === '"' && body[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && body[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
const MONTH_DAY_YEAR = new RegExp(`^${MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{2,4}))?$`);
const DAY_MONTH_YEAR = new RegExp(`^(\\d{1,2})(?:st|nd|rd|th)?\\s+${MONTH}(?:,?\\s+(\\d{2,4}))?$`);
const MONTH_YEAR = new RegExp(`^${MONTH}[\\s,/-]+(\\d{2,4})$`);

const pad = (n: number) => String(n).padStart(2, '0');
const fullYear = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y));

function build(year: number, month: number, day: number): string | null {
  const d = new Date(year, month - 1, day);
  return d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day ? `${year}-${pad(month)}-${pad(day)}` : null;
}

/** A date with no year is taken as the most recent one that isn't in the future. */
function withoutYear(month: number, day: number, today: string): string | null {
  const year = Number(today.slice(0, 4));
  const d = build(year, month, day);
  return d && d > today ? build(year - 1, month, day) : d;
}

/**
 * Reads the dates people type into spreadsheets: "Oct 19, 2026", "April 2026" (the 1st), "2026-04-11", "4/11/2026",
 * "11/4/26" when the first number can't be a month, and real date cells from Excel.
 */
export function parseDate(cell: Cell, today: string): string | null {
  // Excel date cells arrive as midnight UTC.
  if (cell instanceof Date) return Number.isNaN(cell.getTime()) ? null : build(cell.getUTCFullYear(), cell.getUTCMonth() + 1, cell.getUTCDate());
  if (typeof cell !== 'string') return null;
  const s = cell.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!s) return null;
  const monthOf = (m: string) => MONTHS.indexOf(m.slice(0, 3)) + 1;
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (m) return build(Number(m[1]), Number(m[2]), Number(m[3]));
  m = s.match(/^(\d{4})[-/.](\d{1,2})$/);
  if (m) return build(Number(m[1]), Number(m[2]), 1);
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (m) {
    const [a, b, y] = [Number(m[1]), Number(m[2]), fullYear(m[3])];
    return a > 12 ? build(y, b, a) : build(y, a, b);
  }
  m = s.match(/^(\d{1,2})[/](\d{4})$/);
  if (m) return build(Number(m[2]), Number(m[1]), 1);
  m = s.match(MONTH_DAY_YEAR);
  if (m) return m[3] ? build(fullYear(m[3]), monthOf(m[1]), Number(m[2])) : withoutYear(monthOf(m[1]), Number(m[2]), today);
  m = s.match(DAY_MONTH_YEAR);
  if (m) return m[3] ? build(fullYear(m[3]), monthOf(m[2]), Number(m[1])) : withoutYear(monthOf(m[2]), Number(m[1]), today);
  m = s.match(MONTH_YEAR);
  if (m) return build(fullYear(m[2]), monthOf(m[1]), 1);
  return null;
}

type Column = 'name' | 'frozenOn' | 'bestBy' | 'quantity' | 'unit' | 'category';

const HEADERS: [Column, RegExp][] = [
  ['bestBy', /best|expir|use ?by|eat by/],
  ['frozenOn', /date|frozen|added|when|put in|stored/],
  ['quantity', /^(?:qty|quantity|amount|count|#|number|how many)$/],
  ['unit', /^units?$/],
  ['category', /^(?:category|type|kind|group)$/],
  ['name', /item|name|food|what|description|product|contents/],
];

function readHeader(row: Cell[]): Map<Column, number> | null {
  const found = new Map<Column, number>();
  row.forEach((cell, i) => {
    const h = String(cell ?? '').trim().toLowerCase();
    const col = h && !/^\d/.test(h) && HEADERS.find(([, re]) => re.test(h))?.[0];
    if (col && !found.has(col)) found.set(col, i);
  });
  return found.has('name') ? found : null;
}

const UNIT_CELLS: Record<string, Unit> = {
  each: 'item', count: 'item', ea: 'item', item: 'item', items: 'item', pack: 'pack', packs: 'pack', package: 'pack', pkg: 'pack',
  bag: 'bag', bags: 'bag', box: 'box', boxes: 'box', container: 'container', containers: 'container', tub: 'container',
  tray: 'tray', trays: 'tray', roll: 'roll', rolls: 'roll', piece: 'piece', pieces: 'piece', lb: 'lb', lbs: 'lb', pound: 'lb',
  pounds: 'lb', oz: 'oz', ounce: 'oz', ounces: 'oz', kg: 'kg', kgs: 'kg', g: 'g', gram: 'g', grams: 'g',
};

function readCategory(cell: Cell): Category | null {
  const c = String(cell ?? '').trim().toLowerCase();
  if (!c) return null;
  return CATEGORIES.find((x) => x.id === c.replace(/\s+/g, '_') || x.label.toLowerCase() === c)?.id
    ?? CATEGORIES.find((x) => x.label.toLowerCase().startsWith(c) || c.startsWith(x.label.toLowerCase().split(/[ &]/)[0]))?.id
    ?? null;
}

const text = (cell: Cell) => (cell instanceof Date ? '' : String(cell ?? '').trim());

/**
 * Turns spreadsheet rows into items to add. The first row is a header when it names an item column; otherwise the
 * first column is the food and the second its date. Names that match an item already in the freezer, or an earlier
 * row, use that item's spelling so they land on one item.
 */
export function rowsToDrafts(rows: Cell[][], inventory: InventoryItem[], today: string): Imported {
  const header = rows.length ? readHeader(rows[0]) : null;
  const cols = header ?? new Map<Column, number>([['name', 0], ['frozenOn', 1]]);
  const at = (row: Cell[], c: Column) => (cols.has(c) ? row[cols.get(c)!] : undefined);
  const known: { name: string; unit: Unit; category: Category }[] = inventory.map((i) => ({ name: i.name, unit: i.unit, category: i.category }));

  const out: Imported = { drafts: [], undated: [], skipped: [] };
  rows.forEach((row, index) => {
    if (header && index === 0) return;
    const cell = text(at(row, 'name'));
    if (!cell) {
      if (row.some((c) => text(c) || c instanceof Date)) out.skipped.push(index + 1);
      return;
    }
    const read = readItemText(cell);
    const qtyCell = Number(String(at(row, 'quantity') ?? '').trim());
    const unitCell = UNIT_CELLS[text(at(row, 'unit')).toLowerCase()];
    const same = known.find((k) => similarity(read.name, k.name) === 1 && (!(unitCell ?? read.unit) || k.unit === (unitCell ?? read.unit)));
    const name = same?.name ?? read.name;
    const unit = unitCell ?? read.unit ?? same?.unit ?? 'item';
    const category = readCategory(at(row, 'category')) ?? same?.category ?? guessCategory(name);

    const dateCell = at(row, 'frozenOn');
    const frozenOn = parseDate(dateCell ?? null, today);
    if (!frozenOn) out.undated.push(name);
    const bestBy = parseDate(at(row, 'bestBy') ?? null, today);

    out.drafts.push({
      kind: 'add', name, unit, category,
      quantity: qtyCell > 0 ? qtyCell : read.quantity ?? 1,
      frozenOn: frozenOn ?? today,
      ...(bestBy && bestBy >= (frozenOn ?? today) ? { bestBy } : {}),
    });
    if (!same) known.push({ name, unit, category });
  });
  return out;
}

/** A file the importer can't read, with a message for the person who chose it. */
export class UnreadableSpreadsheet extends Error {}

/** Reads an uploaded .csv, .tsv, .txt or .xlsx file into rows. */
export async function readSpreadsheet(file: File): Promise<Cell[][]> {
  if (/\.xlsx$/i.test(file.name) || file.type === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') {
    const { readSheet } = await import('read-excel-file/browser');
    return (await readSheet(file)) as Cell[][];
  }
  if (/\.(xls|numbers|ods)$/i.test(file.name)) throw new UnreadableSpreadsheet(`${file.name} is in a format the app can’t read. Save it as .xlsx or .csv and try again.`);
  return parseDelimited(await file.text());
}
