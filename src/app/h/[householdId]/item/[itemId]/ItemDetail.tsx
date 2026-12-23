'use client';

import { useEffect, useMemo, useState } from 'react';
import { useHousehold } from '../../HouseholdShell';
import { ShellLink } from '@/components/frostbox/ShellLink';
import { LotList } from '@/components/frostbox/inventory';
import { Button, Icon, StatCard } from '@/components/frostbox/ui';
import { CATEGORIES, UNITS, bestBy, categoryOf, daysSince, formatNumber, initials, shortDate, total, unitWord, type Category, type InventoryItem, type Unit } from '@/lib/domain';
import { loadItemLog, LOG_SIZE, type ItemPatch, type Movement } from '@/lib/inventory';
import { supabaseBrowser } from '@/lib/supabase/client';
import { itemStatus, lotViews, stepLot } from '@/lib/views';

export function ItemDetail({ itemId }: { itemId: string }) {
  const { household, freezers, freezer, setFreezerId, items, log, nameOf, today, timeZone, change, fixItem, fixPack } = useHousehold();
  const [editing, setEditing] = useState(false);
  const supabase = useMemo(() => supabaseBrowser(), []);
  const item = items.find((i) => i.id === itemId);
  const [older, setOlder] = useState<Movement[] | null>(null);
  const have = item ? total(item) : 0;

  useEffect(() => {
    if (item && item.freezerId !== freezer.id) setFreezerId(item.freezerId);
  }, [item, freezer.id, setFreezerId]);

  // The household's log usually holds this item's whole history. Only a full log can be missing older entries.
  const cutOff = log.length === LOG_SIZE;
  useEffect(() => {
    if (!cutOff) return;
    let live = true;
    void loadItemLog(supabase, itemId).then((rows) => { if (live) setOlder(rows); });
    return () => {
      live = false;
    };
  }, [supabase, itemId, cutOff]);
  const recent = log.filter((m) => m.itemId === itemId);
  const seen = new Set(recent.map((m) => m.id));
  const history = [...recent, ...(older ?? []).filter((m) => !seen.has(m.id))];

  const when = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone });

  const back = (
    <ShellLink href={`/h/${household.id}`} className="fb-back"><Icon name="chevronLeft" size={20} />{freezers.find((f) => f.id === item?.freezerId)?.name ?? freezer.name}</ShellLink>
  );
  if (!item) {
    return (
      <>
        {back}
        <div className="empty" style={{ marginTop: 'var(--space-4)' }}><p className="muted">This item isn’t in the household any more.</p></div>
      </>
    );
  }

  const category = categoryOf(item.category);
  const oldestLot = item.lots[0];
  const weighed = ['lb', 'oz', 'kg', 'g'].includes(item.unit);
  const addPack = () => change({
    actions: [{ kind: 'add', item_id: item.id, quantity: 1, frozen_on: today }],
    text: `Added 1 ${unitWord(1, item.unit) || 'more'} of ${item.name}`,
    detail: item.lots.some((l) => l.frozenOn === today) ? 'Into today’s pack' : 'New pack dated today',
  });

  return (
    <>
      {back}
      <div className="detailhead">
        <div className="fb-item__tile" aria-hidden>{initials(category.label)}</div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h1 className="t-title">{item.name}</h1>
          <div className="t-label muted" style={{ fontWeight: 400 }}>{category.label} · keeps about {category.months} months</div>
        </div>
        {!editing && <Button size="sm" onClick={() => setEditing(true)}>Edit</Button>}
      </div>
      {editing && (
        <ItemEditor item={item} freezers={freezers} onClose={() => setEditing(false)}
          onSave={(patch) => fixItem(item.id, patch, `Saved changes to ${patch.name ?? item.name}`)} />
      )}

      {oldestLot ? (
        <>
          <div className="stats">
            <StatCard compact label="On hand" value={formatNumber(have)} hint={unitWord(have, item.unit) || 'count'} />
            <StatCard compact label="Oldest" value={`${daysSince(oldestLot.frozenOn, today)}d`} hint={shortDate(oldestLot.frozenOn, today)} tone={itemStatus(item, today)} />
            <StatCard compact label="Best by" value={shortDate(bestBy(item.category, oldestLot), today).replace(/, \d{4}$/, '')}
              hint={`oldest pack, ${bestBy(item.category, oldestLot).slice(0, 4)}`} />
          </div>
          <div style={{ marginTop: 'var(--space-4)' }}>
            <LotList lots={lotViews(item, today)} unit={weighed ? item.unit : undefined} onAdd={addPack}
              onQtyChange={(l, n) => change(stepLot(item, item.lots.find((x) => x.id === l.id)!, n, today))}
              onEdit={(l, patch) => fixPack(l.id, patch, patch.frozen_on ? `Pack moved to ${shortDate(patch.frozen_on, today)}`
                : patch.best_by ? `Best-by set to ${shortDate(patch.best_by, today)}` : 'Best-by back to the default')} />
          </div>
        </>
      ) : (
        <div className="empty">
          <p className="t-heading">None left in the freezer.</p>
          <Button variant="primary" size="lg" icon="plus" onClick={addPack}>Add a pack</Button>
        </div>
      )}

      <div className="fb-section-head"><h2>History</h2></div>
      {history.length > 0 ? (
        <ul className="fb-history">
          {history.map((m) => {
            const n = m.delta;
            const word = unitWord(Math.abs(n), item.unit);
            return (
              <li key={m.id}>
                <Icon name={n > 0 ? 'plus' : 'minus'} size={16} />
                <div>
                  {n > 0 ? 'Added' : 'Removed'} {formatNumber(Math.abs(n))}{word ? ` ${word}` : ''}
                  <time dateTime={m.at}>
                    {when.format(new Date(m.at))} · {nameOf(m.userId)}
                    {m.source === 'voice' ? ' · by voice' : ''}
                  </time>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="muted t-label" style={{ fontWeight: 400 }}>{cutOff && !older ? 'Loading…' : 'No history yet.'}</p>
      )}
    </>
  );
}

/** Fixes the item itself. Sends only the fields that changed. */
function ItemEditor({ item, freezers, onSave, onClose }: {
  item: InventoryItem;
  freezers: { id: string; name: string }[];
  onSave: (patch: ItemPatch) => Promise<string | null>;
  onClose: () => void;
}) {
  const [name, setName] = useState(item.name);
  const [category, setCategory] = useState<Category>(item.category);
  const [unit, setUnit] = useState<Unit>(item.unit);
  const [freezerId, setFreezerId] = useState(item.freezerId);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function save() {
    const patch: ItemPatch = {
      ...(name.trim() !== item.name ? { name: name.trim() } : {}),
      ...(category !== item.category ? { category } : {}),
      ...(unit !== item.unit ? { unit } : {}),
      ...(freezerId !== item.freezerId ? { freezer_id: freezerId } : {}),
    };
    if (Object.keys(patch).length === 0) return onClose();
    setBusy(true);
    const failure = await onSave(patch);
    setBusy(false);
    if (failure) setError(failure);
    else onClose();
  }

  return (
    <form className="fb-lot__edit" style={{ marginBottom: 'var(--space-4)' }} onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <label className="field"><span>Name</span>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} autoFocus />
      </label>
      <label className="field"><span>Category</span>
        <select className="input" value={category} onChange={(e) => setCategory(e.target.value as Category)}>
          {CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
        </select>
      </label>
      <label className="field"><span>Unit</span>
        <select className="input" value={unit} onChange={(e) => setUnit(e.target.value as Unit)}>
          {UNITS.map((u) => <option key={u.id} value={u.id}>{u.id === 'item' ? 'Count (no unit)' : u.many}</option>)}
        </select>
      </label>
      {freezers.length > 1 && (
        <label className="field"><span>Freezer</span>
          <select className="input" value={freezerId} onChange={(e) => setFreezerId(e.target.value)}>
            {freezers.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </label>
      )}
      <p className="t-caption muted">Changing the unit keeps the amounts as they are. To fix a pack’s date or amount, use the pack below.</p>
      {error && <p className="t-caption" role="alert" style={{ color: 'var(--expired)' }}>{error}</p>}
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <Button type="submit" variant="primary" size="sm" disabled={busy || !name.trim()}>Save changes</Button>
        <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
      </div>
    </form>
  );
}
