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

type Handlers = {
  onText: (text: string) => void;
  onDone: (text: string) => void;
  onError: (message: string) => void;
  /** The microphone is live: speak now. */
  onReady: () => void;
};

/** With nothing heard for this long, the session gives up and offers typing. */
const SILENCE_MS = 8000;
/** How long a new session waits for the last one to end by itself before cutting it off. */
const IDLE_MS = 1000;
/** How long after the cue starts playing listening starts, unless the cue ends sooner. */
const AFTER_CUE_START_MS = 150;
/** Most a cue that never starts can hold up listening. */
const CUE_MS = 800;

const DEAF = 'Didn’t pick anything up. Tap the mic on your keyboard to dictate, or try again.';
const BROKEN = 'Voice isn’t working right now. You can type instead.';

/**
 * iPhones (every browser there runs WebKit) hear only the first recognition session on a page: later ones report
 * audiostart and then nothing (WebKit bug 321436). Two things helped on an iPhone. Speech synthesis played before
 * each new recognizer. And a session after one that was cut off with abort() heard, while one after a session that
 * ended by itself heard nothing. So every session is cut off with abort() as soon as it is done.
 */
let made = 0;

const shared: {
  rec: Recognition | null;
  session: number;
  /** Runs once the recognizer in `rec` has ended. */
  onIdle: (() => void) | null;
} = { rec: null, session: 0, onIdle: null };

function newRecognizer(): Recognition | null {
  const Ctor = recognitionClass();
  if (!Ctor) return null;
  const r = new Ctor();
  made += 1;
  note(`made recognizer #${made}`);
  r.lang = navigator.language || 'en-US';
  r.interimResults = true;
  r.continuous = false;
  return r;
}

function ended(r: Recognition) {
  if (shared.rec !== r) return;
  shared.rec = null;
  const next = shared.onIdle;
  shared.onIdle = null;
  next?.();
}

/** Calls `next` once the last recognizer has ended by itself. One still running after IDLE_MS is cut off. */
function whenIdle(next: () => void) {
  const r = shared.rec;
  if (!r) return next();
  shared.onIdle = next;
  setTimeout(() => {
    if (shared.rec !== r) return;
    note('  last session still running: abort()');
    try { r.abort(); } catch {}
    ended(r);
  }, IDLE_MS);
}

/**
 * A soft rising chime that means "speak now". The audio context has to be made during the tap; `play` can then run
 * later, once the microphone is live.
 */
function prepareChime(): { play: () => void } {
  const w = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
  const Ctx = w.AudioContext ?? w.webkitAudioContext;
  let ctx: AudioContext | null = null;
  try {
    ctx = Ctx ? new Ctx() : null;
    void ctx?.resume();
  } catch (err) {
    note(`  chime unavailable: ${err instanceof Error ? err.name : String(err)}`);
  }
  let played = false;
  // Release the audio context even if the microphone never goes live.
  const release = setTimeout(() => void ctx?.close().catch(() => {}), 20000);
  return {
    play: () => {
      if (played || !ctx) return;
      played = true;
      try {
        const t = ctx.currentTime;
        for (const [freq, at] of [[659.25, 0], [880, 0.11]] as const) {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.value = freq;
          gain.gain.setValueAtTime(0, t + at);
          gain.gain.linearRampToValueAtTime(0.12, t + at + 0.015);
          gain.gain.exponentialRampToValueAtTime(0.0001, t + at + 0.22);
          osc.connect(gain).connect(ctx.destination);
          osc.start(t + at);
          osc.stop(t + at + 0.24);
        }
        const done = ctx;
        clearTimeout(release);
        setTimeout(() => void done.close().catch(() => {}), 500);
      } catch (err) {
        note(`  chime failed: ${err instanceof Error ? err.name : String(err)}`);
      }
    },
  };
}

/**
 * Silent speech synthesis: the workaround's trigger. Calls `go` shortly after it starts playing, or once it has
 * failed to play twice, or after CUE_MS if it never starts, whichever comes first. Must start during the tap.
 * On an iPhone, about every second utterance ends at once without playing, and those sessions heard nothing, so an
 * utterance that ends without playing is spoken again once.
 */
function silentCue(go: () => void) {
  let called = false;
  const finish = (why: string) => {
    if (called) return;
    called = true;
    clearTimeout(giveUp);
    note(`  cue ${why}`);
    go();
  };
  let giveUp = setTimeout(() => finish('never started'), CUE_MS);
  if (typeof speechSynthesis === 'undefined' || typeof SpeechSynthesisUtterance === 'undefined') return finish('unavailable');

  const speak = (attempt: number) => {
    const u = new SpeechSynthesisUtterance('ok');
    u.volume = 0;
    u.lang = navigator.language || 'en-US';
    let played = false;
    u.onstart = () => {
      played = true;
      clearTimeout(giveUp);
      note(`  cue started${attempt > 1 ? ' (second try)' : ''}`);
      setTimeout(() => finish('playing'), AFTER_CUE_START_MS);
    };
    u.onend = () => {
      if (played) return finish('ended');
      if (attempt > 1) return finish('ended twice without playing');
      note('  cue ended without playing: speaking it again');
      clearTimeout(giveUp);
      giveUp = setTimeout(() => finish('never started'), CUE_MS);
      speak(attempt + 1);
    };
    u.onerror = (e) => finish(`error: ${e.error}`);
    speechSynthesis.speak(u);
  };

  try {
    // Cancelling right before speaking can swallow the new utterance, so only clear one that is stuck.
    if (speechSynthesis.speaking || speechSynthesis.pending) speechSynthesis.cancel();
    speak(1);
  } catch (err) {
    finish(`threw: ${err instanceof Error ? err.name : String(err)}`);
  }
}

type Current = { finish: () => void; cancel: () => void };

/** Browser speech recognition. Ends by itself after a short pause, or when finish() is called. Client-only: mount after user interaction. */
export function useSpeech() {
  const [supported] = useState(() => recognitionClass() !== null);
  const current = useRef<Current | null>(null);

  // Cancel only once unmounted for good: React's development mode unmounts and remounts straight away.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      setTimeout(() => !mounted.current && current.current?.cancel(), 0);
    };
  }, []);

  const start = useCallback((h: Handlers) => {
    if (!recognitionClass()) return false;
    current.current?.cancel();
    const session = ++shared.session;
    const nav = navigator as Navigator & { userActivation?: { isActive: boolean }; standalone?: boolean };
    note(
      `session ${session}: tap still active=${nav.userActivation?.isActive ?? 'unknown'}, ` +
        `home-screen app=${nav.standalone ?? matchMedia('(display-mode: standalone)').matches}, visible=${document.visibilityState}`,
    );
    if (session === 1) note(navigator.userAgent);
    let heard = '';
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let rec: Recognition | null = null;

    /** Ends this session's recognizer with abort() before it can end by itself. */
    const cut = (why: string) => {
      if (!rec || shared.rec !== rec) return;
      note(`  abort() ${why}`);
      try { rec.abort(); } catch {}
    };
    // Settling hands the result to the sheet.
    const settle = (finish: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (current.current === me) current.current = null;
      finish();
    };
    const me: Current = {
      finish: () => {
        note('  finished from the mic button');
        settle(() => h.onDone(heard));
        cut('after the mic button');
      },
      cancel: () => {
        note('  cancelled');
        settle(() => {});
        cut('after cancel');
      },
    };
    current.current = me;

    const begin = () => {
      if (settled) return;
      const r = newRecognizer();
      if (!r) return settle(() => h.onError(BROKEN));
      rec = r;
      for (const stage of STAGES) r[stage] = () => note(`  ${stage.slice(2)}`);
      // A pause ends the session: cut it off before it ends by itself. onend then hands over what was heard.
      r.onspeechend = () => {
        note('  speechend');
        cut('when speech ended');
      };
      r.onaudiostart = () => {
        note('  audiostart');
        if (settled) return;
        chime.play();
        h.onReady();
      };
      r.onresult = (e) => {
        heard = Array.from({ length: e.results.length }, (_, i) => e.results[i][0].transcript).join('');
        note(`  result: "${heard}"`);
        clearTimeout(timer);
        if (!settled) h.onText(heard);
      };
      r.onerror = (e) => {
        note(`  error: ${e.error}`);
        if (e.error === 'aborted' || e.error === 'no-speech') return;
        settle(() =>
          h.onError(e.error === 'not-allowed' || e.error === 'service-not-allowed' ? 'The microphone is blocked for this site. You can type instead.' : BROKEN),
        );
      };
      r.onend = () => {
        note('  end');
        ended(r);
        settle(() => (heard.trim() ? h.onDone(heard) : h.onError(DEAF)));
      };
      shared.rec = r;
      try {
        note(`  start() on recognizer #${made}`);
        r.start();
      } catch (err) {
        note(`  start() threw: ${err instanceof Error ? err.name : String(err)}`);
        ended(r);
        return settle(() => h.onError(BROKEN));
      }
      // Nothing heard: this session is deaf. End it now, so it can't wake during the next session and take its words.
      timer = setTimeout(() => {
        if (heard) return;
        note('  nothing heard for 8s: offering typing');
        settle(() => h.onError(DEAF));
        cut('after hearing nothing');
      }, SILENCE_MS);
    };

    const chime = prepareChime();
    silentCue(() => whenIdle(begin));
    return true;
  }, []);

  const finish = useCallback(() => current.current?.finish(), []);
  const cancel = useCallback(() => current.current?.cancel(), []);

  return { supported, start, stop: finish, cancel };
}
