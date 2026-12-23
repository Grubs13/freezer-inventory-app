'use client';

/**
 * Goes to a screen HouseholdShell draws from the data it already holds (inventory, activity, an item), so the server
 * isn't asked and the router isn't involved. Opening in a new tab still works like any link.
 */
export function ShellLink({ href, onClick, ...rest }: React.ComponentProps<'a'> & { href: string }) {
  return (
    <a href={href} {...rest} onClick={(e) => {
      onClick?.(e);
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      if (window.location.pathname !== href) window.history.pushState(null, '', href);
      window.scrollTo(0, 0);
    }} />
  );
}
