/** Cookies the browser sets so the server can render the first paint the way the device will show it. */
export const TZ_COOKIE = 'frostbox-tz';
export const WIDE_COOKIE = 'frostbox-wide';
export const freezerCookie = (householdId: string) => `frostbox-freezer-${householdId}`;

export function setPref(name: string, value: string) {
  document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=31536000; samesite=lax`;
}
