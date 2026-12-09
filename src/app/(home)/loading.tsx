import { Mark } from '@/components/frostbox/ui';

/** Shown the moment the Households tab is tapped, while the server loads the list. */
export default function Loading() {
  return (
    <main className="page stack" style={{ gap: 'var(--space-6)' }} aria-busy="true">
      <div className="auth__brand"><Mark size={36} />Frostbox</div>
      <div className="skeleton">
        {[0, 1, 2, 3, 4].map((i) => <span key={i} />)}
      </div>
    </main>
  );
}
