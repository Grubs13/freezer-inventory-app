import { useSyncExternalStore } from 'react';

const never = () => () => {};

/** False during the server render and hydration, true once the app runs in the browser. */
export function useHydrated() {
  return useSyncExternalStore(never, () => true, () => false);
}
