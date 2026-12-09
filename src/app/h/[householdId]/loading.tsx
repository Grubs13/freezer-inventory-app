'use client';

import { InventoryScreen } from './InventoryScreen';
import { useHydrated } from '@/components/frostbox/useHydrated';

/**
 * The inventory needs nothing from the server that the shell doesn't already hold, so on a tab switch it shows
 * while the server answers. A full page load already brings the screen, so the server render leaves this empty.
 */
export default function Loading() {
  return useHydrated() ? <InventoryScreen /> : null;
}
