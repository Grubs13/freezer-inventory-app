// Opens the app from the copy kept on this device, then fetches a fresh one for next time. The open page reloads its
// own data as soon as it starts (HouseholdShell), so what is drawn from the copy is brought up to date right away.
const PAGES = 'frostbox-pages';
const FILES = 'frostbox-files';
const START = '/'; // Holds the address of the household that "/" leads to, when it leads to exactly one.
const household = /^\/h\/[^/]+$/;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

// Goes up whenever kept pages are dropped, so a fetch that began earlier cannot put an old one back.
let era = 0;
async function dropPages() {
  era++;
  await caches.delete(PAGES);
}

/** Fetches a page and keeps it, with every script and style it needs, if it is a household's inventory. */
async function keep(path) {
  const began = era;
  const res = await fetch(path, { credentials: 'same-origin', cache: 'no-store' });
  const landed = new URL(res.url).pathname;
  if (landed.startsWith('/login')) {
    // The session ended. Take any page still showing the household to the sign-in screen.
    await dropPages();
    for (const client of await self.clients.matchAll({ type: 'window' })) {
      if (new URL(client.url).pathname.startsWith('/h/')) await client.navigate('/login').catch(() => {});
    }
    return;
  }
  const pages = await caches.open(PAGES);
  if (path === START && !household.test(landed)) return pages.delete(START);
  if (res.status === 404) return pages.delete(path);
  if (!res.ok || !household.test(landed)) return;
  const html = await res.text();
  const files = await caches.open(FILES);
  const needed = [...new Set(html.match(/\/_next\/static\/[^"'\\\s)]+/g))];
  await Promise.all(needed.map(async (url) => (await files.match(url)) ?? files.add(url)));
  const old = (await files.keys()).slice(0, -200);
  await Promise.all(old.map((request) => files.delete(request)));
  if (began !== era) return;
  await pages.put(landed, new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } }));
  if (path === START) await pages.put(START, new Response(landed));
}

let starting = null;
async function open(event, path) {
  const kept = await (await caches.open(PAGES)).match(path);
  // Opening at "/" already fetches the household page it leads to.
  if (path === START) event.waitUntil(starting ??= keep(START).catch(() => {}).finally(() => { starting = null; }));
  else if (!starting) event.waitUntil(keep(path).catch(() => {}));
  if (!kept) return fetch(event.request);
  return path === START ? Response.redirect(await kept.text()) : kept;
}

async function file(request) {
  const files = await caches.open(FILES);
  const kept = await files.match(request);
  if (kept) return kept;
  const res = await fetch(request);
  if (res.ok) await files.put(request, res.clone());
  return res;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/_next/static/')) event.respondWith(file(request));
  else if (request.mode === 'navigate' && !url.search && (url.pathname === START || household.test(url.pathname))) event.respondWith(open(event, url.pathname));
});

// start: keep the page "/" leads to. changing: a save has begun, so the kept page is about to be wrong.
// changed: fetch the page again. signed-out: nothing may stay on the device.
self.addEventListener('message', (event) => {
  const { type, path } = event.data;
  const forget = async () => {
    era++;
    await (await caches.open(PAGES)).delete(path);
  };
  const work = {
    start: () => keep(START),
    changing: forget,
    changed: () => forget().then(() => keep(path)),
    'signed-out': dropPages,
  }[type];
  if (work) event.waitUntil(work().catch(() => {}));
});
