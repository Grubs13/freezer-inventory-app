'use client';

import { useLinkStatus } from 'next/link';
import { Icon } from './ui';

/** A link's chevron, which turns into a spinner from the tap until the page arrives. Place it inside a Link. */
export function LinkPending() {
  const { pending } = useLinkStatus();
  return pending ? <span className="fb-spinner" style={{ width: 16, height: 16, borderWidth: 2 }} aria-hidden /> : <Icon name="chevronRight" size={16} />;
}
