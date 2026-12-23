'use client';

import { useHousehold } from '../HouseholdShell';
import { Icon } from '@/components/frostbox/ui';
import { formatNumber, unitWord } from '@/lib/domain';

export function ActivityScreen() {
  const { items, log, nameOf, timeZone } = useHousehold();
  const byId = new Map(items.map((i) => [i.id, i]));
  const when = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone });

  return (
    <>
      <header className="screenhead">
        <div>
          <div className="t-overline muted">Everyone in the household</div>
          <h1 className="t-title screenhead__title">Activity</h1>
        </div>
      </header>
      {log.length === 0 ? (
        <div className="empty"><p className="muted">Nothing yet. Changes show up here as people add and take out food.</p></div>
      ) : (
        <ul className="fb-history" style={{ maxWidth: 720 }}>
          {log.map((m) => {
            const item = byId.get(m.itemId);
            const word = item ? unitWord(Math.abs(m.delta), item.unit) : '';
            return (
              <li key={m.id}>
                <Icon name={m.delta > 0 ? 'plus' : 'minus'} size={16} />
                <div>
                  {m.delta > 0 ? 'Added' : 'Removed'} {formatNumber(Math.abs(m.delta))}{word ? ` ${word}` : ''} · {item?.name ?? 'Deleted item'}
                  <time dateTime={m.at}>{nameOf(m.userId)} · {when.format(new Date(m.at))}{m.source === 'voice' ? ' · by voice' : ''}</time>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
