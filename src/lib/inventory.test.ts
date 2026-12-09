import { describe, expect, it } from 'vitest';
import type { InventoryItem } from './domain';
import { applyActions } from './inventory';

const lot = (id: string, frozenOn: string, quantity: number) => ({ id, frozenOn, quantity, bestBy: null, source: 'manual' as const });
const chicken: InventoryItem = {
  id: 'chicken', freezerId: 'f', name: 'Chicken thighs', category: 'poultry', unit: 'pack',
  lots: [lot('old', '2026-01-02', 1), lot('new', '2026-02-10', 3)],
};
const peas: InventoryItem = { id: 'peas', freezerId: 'f', name: 'Peas', category: 'vegetables', unit: 'bag', lots: [lot('p', '2026-02-01', 2)] };
const quantities = (items: InventoryItem[]) => items.map((i) => i.lots.map((l) => `${l.frozenOn}:${l.quantity}`));

describe('applyActions', () => {
  it('takes from the oldest pack first and drops packs that run out', () => {
    const next = applyActions([chicken, peas], [{ kind: 'remove', item_id: 'chicken', quantity: 2 }], '2026-03-01');
    expect(quantities(next)).toEqual([['2026-02-10:2'], ['2026-02-01:2']]);
  });

  it('takes only from the pack it names', () => {
    const next = applyActions([chicken], [{ kind: 'remove', item_id: 'chicken', lot_id: 'new', quantity: 1 }], '2026-03-01');
    expect(quantities(next)).toEqual([['2026-01-02:1', '2026-02-10:2']]);
  });

  it('adds to the pack frozen that day, or starts a new one in date order', () => {
    const same = applyActions([chicken], [{ kind: 'add', item_id: 'chicken', quantity: 1, frozen_on: '2026-02-10' }], '2026-03-01');
    expect(quantities(same)).toEqual([['2026-01-02:1', '2026-02-10:4']]);
    const fresh = applyActions([chicken], [{ kind: 'add', item_id: 'chicken', quantity: 1, frozen_on: '2026-01-20' }], '2026-03-01');
    expect(quantities(fresh)).toEqual([['2026-01-02:1', '2026-01-20:1', '2026-02-10:3']]);
  });

  it('leaves the list alone for items only the database can create', () => {
    const items = [chicken];
    expect(applyActions(items, [{ kind: 'add', name: 'Waffles', quantity: 2 }], '2026-03-01')[0]).toBe(chicken);
  });
});
