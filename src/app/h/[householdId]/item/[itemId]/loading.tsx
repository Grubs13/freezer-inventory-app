'use client';

import { useParams } from 'next/navigation';
import { ItemDetail } from './ItemDetail';
import { useHydrated } from '@/components/frostbox/useHydrated';

/** Item pages draw from the shell's inventory, so on navigation the page itself shows while the server answers. */
export default function Loading() {
  const { itemId } = useParams<{ itemId: string }>();
  return useHydrated() ? <ItemDetail itemId={itemId} /> : null;
}
