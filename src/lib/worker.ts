type Message = { type: 'start' | 'signed-out' } | { type: 'changing' | 'changed'; path: string };

/** Speaks to public/sw.js, which keeps the last inventory page on the device so the app opens from it. */
export function tellWorker(message: Message) {
  navigator.serviceWorker?.controller?.postMessage(message);
}

export async function startWorker() {
  if (process.env.NODE_ENV !== 'production' || !navigator.serviceWorker) return;
  const first = !navigator.serviceWorker.controller;
  await navigator.serviceWorker.register('/sw.js');
  if (first) (await navigator.serviceWorker.ready).active?.postMessage({ type: 'start' } satisfies Message);
}
