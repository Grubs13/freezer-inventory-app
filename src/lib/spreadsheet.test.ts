import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { InventoryItem } from './domain';
import { parseDate, parseDelimited, readSpreadsheet, rowsToDrafts, UnreadableSpreadsheet } from './spreadsheet';

const today = '2026-11-29';
const sheet = readFileSync(new URL('./fixtures/freezer-inventory.csv', import.meta.url), 'utf8');

describe('reading a real freezer spreadsheet', () => {
  const result = rowsToDrafts(parseDelimited(sheet), [], today);
  const find = (name: string) => result.drafts.filter((d) => d.name === name);

  it('makes one add per food row and skips the header and blank line', () => {
    expect(result.drafts).toHaveLength(39);
    expect(result.skipped).toEqual([]);
  });

  it('reads amounts, units and names', () => {
    expect(find('Whole chickens')).toEqual([{ kind: 'add', name: 'Whole chickens', quantity: 2, unit: 'item', category: 'poultry', frozenOn: '2026-04-01' }]);
    expect(find('Frozen rhubarb')[0]).toMatchObject({ quantity: 3, unit: 'pack', category: 'fruit' });
    expect(find('Chicken thighs (bone-in, skin-on)')[0]).toMatchObject({ quantity: 1, unit: 'pack', frozenOn: '2026-11-08' });
    expect(find('Frozen butter chicken')[0]).toMatchObject({ unit: 'container', category: 'frozen_meals' });
    expect(find('Unsalted butters')[0]).toMatchObject({ quantity: 3, unit: 'item' });
  });

  it('moves a size word after the name', () => {
    expect(find('Tortellini soup (large)')[0]).toMatchObject({ frozenOn: '2024-11-19', category: 'frozen_meals' });
    expect(find('Vodka sauce (small)')[0]).toMatchObject({ frozenOn: '2026-03-01' });
  });

  it('puts plural and singular spellings on one item', () => {
    expect(find('Italian sausage')).toHaveLength(3);
    expect(find('Italian sausages')).toHaveLength(0);
  });

  it('lists rows with no date, which go in as today', () => {
    expect(result.undated).toHaveLength(11);
    expect(find('Pot stickers')[0]).toMatchObject({ frozenOn: today, category: 'frozen_meals' });
  });
});

describe('dates', () => {
  it.each([
    ['Oct 19, 2026', '2026-10-19'],
    ['October 2026', '2026-10-01'],
    ['Sept 3 2025', '2025-09-03'],
    ['3 March 2026', '2026-03-03'],
    ['2026-04-11', '2026-04-11'],
    ['4/11/2026', '2026-04-11'],
    ['25/12/25', '2025-12-25'],
    ['Dec 25', '2025-12-25'],
    ['Nov 2', '2026-11-02'],
    ['', null],
    ['sometime', null],
    ['Feb 30, 2026', null],
  ])('%s → %s', (cell, want) => expect(parseDate(cell, today)).toBe(want));

});

describe('Excel files', () => {
  it('reads rows, numbers and date cells as the calendar day typed in Excel', async () => {
    const bytes = readFileSync(new URL('./fixtures/freezer-inventory.xlsx', import.meta.url));
    const rows = await readSpreadsheet(new File([bytes], 'freezer-inventory.xlsx'));
    expect(rowsToDrafts(rows, [], today)).toEqual({
      drafts: [
        { kind: 'add', name: 'Whole chickens', quantity: 2, unit: 'item', category: 'poultry', frozenOn: '2026-04-01' },
        { kind: 'add', name: 'Ribs', quantity: 1, unit: 'pack', category: 'meat', frozenOn: '2026-07-26' },
      ],
      undated: [],
      skipped: [4],
    });
  });
});

describe('other layouts', () => {
  it('reads quantity, unit, category and best-by columns', () => {
    const rows = parseDelimited('Food\tQty\tUnit\tCategory\tFrozen on\tBest by\nVenison steaks\t4\tlb\tMeat\t2026-10-01\t2027-06-01\n');
    expect(rowsToDrafts(rows, [], today).drafts).toEqual([
      { kind: 'add', name: 'Venison steaks', quantity: 4, unit: 'lb', category: 'meat', frozenOn: '2026-10-01', bestBy: '2027-06-01' },
    ]);
  });

  it('treats a sheet without a header as food then date', () => {
    const { drafts } = rowsToDrafts(parseDelimited('2 bags peas,Jan 5 2026\r\nice cream,\r\n'), [], today);
    expect(drafts.map((d) => [d.name, d.quantity, d.unit, d.frozenOn])).toEqual([['Peas', 2, 'bag', '2026-01-05'], ['Ice cream', 1, 'item', today]]);
  });

  it('uses the spelling and unit of an item already in the freezer', () => {
    const have: InventoryItem[] = [{ id: 'i', freezerId: 'f', name: 'Ground Beef', category: 'meat', unit: 'pack', lots: [] }];
    expect(rowsToDrafts([['Item'], ['ground beef']], have, today).drafts[0]).toMatchObject({ name: 'Ground Beef', unit: 'pack', category: 'meat' });
  });

  it('reads a tab-separated file whose first row has a comma inside quotes', () => {
    expect(parseDelimited('"Ribs, pork"\tJul 26, 2026\n')).toEqual([['Ribs, pork', 'Jul 26, 2026']]);
  });

  it('rejects old .xls files with an error the sheet can show', async () => {
    await expect(readSpreadsheet(new File(['x'], 'freezer.xls'))).rejects.toBeInstanceOf(UnreadableSpreadsheet);
  });

  it('keeps quoted commas and line breaks inside a cell', () => {
    expect(parseDelimited('a,"b, ""c""\nd",e\n')).toEqual([['a', 'b, "c"\nd', 'e']]);
  });
});
