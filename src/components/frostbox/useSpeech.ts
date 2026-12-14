'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

type Recognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
} & Partial<Record<(typeof STAGES)[number], (() => void) | null>>;

/** Events the engine reports between start and end. Logged so a failing phone shows which step never happens. */
const STAGES = ['onstart', 'onaudiostart', 'onsoundstart', 'onspeechstart', 'onspeechend', 'onsoundend', 'onaudioend', 'onnomatch'] as const;

const LOG_KEY = 'frostbox:voice-log';
const log: string[] = [];
let logStart = 0;

/** One line in the voice log: seconds since the first voice use on this page, then what happened. */
function note(line: string) {
  if (!logStart) logStart = Date.now();
  log.push(`${((Date.now() - logStart) / 1000).toFixed(2)}s ${line}`);
  if (log.length > 300) log.splice(0, log.length - 300);
  try {
    sessionStorage.setItem(LOG_KEY, JSON.stringify(log));
  } catch {}
}

/** The voice log for this app session, oldest first. */
export function voiceLog(): string[] {
  if (log.length) return [...log];
  try {
    return JSON.parse(sessionStorage.getItem(LOG_KEY) ?? '[]');
  } catch {
    return [];
  }
}

function recognitionClass(): (new () => Recognition) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

type Handlers = { onText: (text: string) => void; onDone: (text: string) => void; onError: (message: string) => void };

/** With nothing heard for this long, listening stops instead of waiting forever. */
const SILENCE_MS = 8000;
/** How long a stop or abort gets to end the session before it counts as stuck. */
const END_MS = 1500;

const STUCK = 'Voice stopped responding. Try again, or type it.';

/**
 * One recognizer for the life of the page. On an iPhone home-screen app, a second recognizer created after the
 * first never gets sound, so every session after the first reuses this one. `running` is true from start() until
 * onend. start() throws while a session runs, so a new session first waits for the old one to end.
 */
let made = 0;

const shared: {
  rec: Recognition | null;
  running: boolean;
  session: number;
  /** Runs once the running session has ended. */
  onIdle: (() => void) | null;
  /** True once a session has ended on this page. */
  usedOnce: boolean;
} = { rec: null, running: false, session: 0, onIdle: null, usedOnce: false };

/**
 * On an iPhone home-screen app, every session after the first starts with a silent microphone. Opening the
 * microphone directly and holding it for the session may wake it. Resolves to a release function, or null.
 */
async function holdMicrophone(): Promise<(() => void) | null> {
  if (!navigator.mediaDevices?.getUserMedia) return null;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const [track] = stream.getAudioTracks();
    note(`  microphone opened: ${track ? `muted=${track.muted}, state=${track.readyState}` : 'no audio track'}`);
    return () => stream.getTracks().forEach((t) => t.stop());
  } catch (err) {
    note(`  microphone open failed: ${err instanceof Error ? err.name : String(err)}`);
    return null;
  }
}

function recognizer(): Recognition | null {
  if (shared.rec) return shared.rec;
  const Ctor = recognitionClass();
  if (!Ctor) return null;
  const r = new Ctor();
  made += 1;
  note(`made recognizer #${made}`);
  r.lang = navigator.language || 'en-US';
  r.interimResults = true;
  r.continuous = false;
  shared.rec = r;
  return r;
}

function ended() {
  shared.running = false;
  shared.usedOnce = true;
  const next = shared.onIdle;
  shared.onIdle = null;
  next?.();
}

/** Ends any running session, then calls `next`. A recognizer that never ends is dropped, so `next` gets a new one. */
function whenIdle(next: () => void) {
  if (!shared.running) return next();
  shared.onIdle = next;
  const stuck = shared.rec;
  note('abort() to end the running session');
  try { stuck?.abort(); } catch {}
  setTimeout(() => {
    if (!shared.running || shared.rec !== stuck) return;
    note('running session never ended: dropping recognizer');
    shared.rec = null;
    ended();
  }, END_MS);
}

/** Browser speech recognition. Ends by itself after a short pause, or when stop() is called. Client-only: mount after user interaction. */
export function useSpeech() {
  const [supported] = useState(() => recognitionClass() !== null);
  const cancelCurrent = useRef<(() => void) | null>(null);

  // Cancel only once unmounted for good: React's development mode unmounts and remounts straight away.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      setTimeout(() => !mounted.current && cancelCurrent.current?.(), 0);
    };
  }, []);

  const start = useCallback((h: Handlers) => {
    if (!recognitionClass()) return false;
    cancelCurrent.current?.();
    const session = ++shared.session;
    const nav = navigator as Navigator & { userActivation?: { isActive: boolean }; standalone?: boolean };
    note(
      `session ${session}: tap still active=${nav.userActivation?.isActive ?? 'unknown'}, ` +
        `home-screen app=${nav.standalone ?? matchMedia('(display-mode: standalone)').matches}, visible=${document.visibilityState}`,
    );
    if (session === 1) note(navigator.userAgent);
    const mine = () => shared.session === session;
    let heard = '';
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let releaseMic: (() => void) | null = null;

    const settle = (finish: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      releaseMic?.();
      releaseMic = null;
      if (cancelCurrent.current === cancel) cancelCurrent.current = null;
      finish();
    };
    const fail = (message: string) => settle(() => h.onError(message));
    const cancel = () => {
      note('  cancelled');
      settle(() => {});
      if (mine() && shared.running) whenIdle(() => {});
    };
    cancelCurrent.current = cancel;

    const begin = () => {
      const r = mine() && !settled ? recognizer() : null;
      if (!r) return;
      for (const stage of STAGES) r[stage] = () => note(`  ${stage.slice(2)}`);
      r.onresult = (e) => {
        heard = Array.from({ length: e.results.length }, (_, i) => e.results[i][0].transcript).join('');
        note(`  result: "${heard}"`);
        clearTimeout(timer);
        if (mine()) h.onText(heard);
      };
      r.onerror = (e) => {
        note(`  error: ${e.error}`);
        if (!mine() || e.error === 'aborted') return;
        fail(
          e.error === 'not-allowed' || e.error === 'service-not-allowed'
            ? 'The microphone is blocked for this site. You can type instead.'
            : e.error === 'no-speech'
              ? 'Didn’t hear anything. Try again, or type it.'
              : 'Voice isn’t working right now. You can type instead.',
        );
      };
      r.onend = () => {
        note('  end');
        ended();
        if (mine()) settle(() => h.onDone(heard));
      };
      try {
        note(`  start() on recognizer #${made}`);
        r.start();
      } catch (err) {
        note(`  start() threw: ${err instanceof Error ? err.name : String(err)}`);
        return fail('Voice isn’t working right now. You can type instead.');
      }
      shared.running = true;
      // Nothing heard yet: ask it to stop. If even that never ends the session, it is wedged: drop it.
      timer = setTimeout(() => {
        if (heard) return;
        note('  nothing heard for 8s: stop()');
        try { r.stop(); } catch {}
        timer = setTimeout(() => {
          if (shared.rec === r) shared.rec = null;
          ended();
          fail(STUCK);
        }, END_MS);
      }, SILENCE_MS);
    };

    if (!shared.usedOnce) whenIdle(begin);
    else
      void holdMicrophone().then((release) => {
        if (settled || !mine()) return release?.();
        releaseMic = release;
        whenIdle(begin);
      });
    return true;
  }, []);

  const stop = useCallback(() => {
    note('  stop() from the mic button');
    if (shared.running) try { shared.rec?.stop(); } catch {}
  }, []);
  const cancel = useCallback(() => cancelCurrent.current?.(), []);

  return { supported, start, stop, cancel };
}
