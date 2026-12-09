'use client';

import { useHousehold } from './HouseholdShell';

/** Shown the moment a tab is tapped, while the server loads that screen. */
export function ScreenLoading({ title, overline }: { title: string; overline?: string }) {
  const { household } = useHousehold();
  return (
    <div aria-busy="true">
      <header className="screenhead">
        <div>
          <div className="t-overline muted">{overline ?? household.name}</div>
          <h1 className="t-title screenhead__title">{title}</h1>
        </div>
      </header>
      <div className="skeleton" style={{ maxWidth: 720 }}>
        {[0, 1, 2, 3, 4].map((i) => <span key={i} />)}
      </div>
    </div>
  );
}
