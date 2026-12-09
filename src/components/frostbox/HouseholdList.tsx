import Link from 'next/link';
import { createHousehold } from '@/app/actions';
import { Icon } from './ui';

/** The user's households and a form to create another. `from` is the household whose shell shows this, if any. */
export function HouseholdList({ households, current, from, error }: {
  households: { id: string; name: string }[];
  current?: string;
  from?: string;
  error?: string;
}) {
  return (
    <>
      {households.length > 0 && (
        <nav className="fb-list" aria-label="Your households">
          {households.map((h) => (
            <Link key={h.id} href={`/h/${h.id}`} className="linkrow" aria-current={h.id === current ? 'page' : undefined}>
              {h.name}<Icon name="chevronRight" size={16} />
            </Link>
          ))}
        </nav>
      )}

      <form action={createHousehold} className="card stack">
        {from && <input type="hidden" name="from" value={from} />}
        <h2 className="t-heading">{households.length ? 'Create another household' : 'Create your household'}</h2>
        {households.length === 0 && <p className="muted">You’ll be its owner and can invite people from Settings.</p>}
        <label className="field"><span>Household name</span>
          <input name="name" required maxLength={80} placeholder="Home" className="input" />
        </label>
        <label className="field"><span>First freezer</span>
          <input name="freezer" maxLength={60} placeholder="Deep freeze" className="input" />
        </label>
        <button className="fb-btn fb-btn--primary fb-btn--lg fb-btn--block">Create household</button>
        {error && <p role="alert" className="notice notice--error">{error}</p>}
      </form>
    </>
  );
}
