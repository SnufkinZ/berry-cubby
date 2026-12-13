/**
 * The demo session (design_agent §4.10): the app's side of the player. It
 * keeps the demo's place, sets the scripted clock and her ids, and gives her
 * mind the player as its model client.
 */
import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

import { appModelClient } from '../agent/appClient';
import { abortError } from '../agent/foundation/clock';
import type { ModelAdapter } from '../agent/model/types';
import { innerVoiceOn, keepThought, withInnerVoice } from '../agent/model/innerVoice';
import { currentProfile } from '../agent/profiles';
import { deviceStore } from '../data/sqlite';
import { getState as getI18nState, subscribe as subscribeI18n } from '../i18n/store';
import { wakeAudio } from '../music/music';
import { DEMO, enterDemo, leaveDemo } from '../profile/profile';
import storage from '../profile/storage';
import { appClock } from '../time/appClock';
import { DemoPlayer, type DemoNote, type DemoPhase } from './player';
import { DEMO_RECORDING_VERSION, PACE, type DemoRecording } from './recording';
import { RECORDINGS } from './recordings';
import { DEMO_SCRIPT, demoLanguage, localInstant, wallTime, type DemoLanguage } from './script';

export type { DemoNote, DemoPhase } from './player';


export interface DemoState {
  /** The next line to send, counting from 0. */
  line: number;
  total: number;
  phase: DemoPhase;
  /** Development only: this run records the demo with the author's key. */
  recording: boolean;
  /** The app's notice under the bar, if any. */
  note: DemoNote | null;
  /** A recorded follow-up is going by itself, or her answer to it is playing. */
  followingUp: boolean;
}

const KEY = 'berrycubby.demo';
const RECORD_FLAG = 'berrycubby.demoRecord';

interface Saved {
  /** The lines finished. */
  line: number;
  /** Fixed when the first line is sent; until then the app's language decides. */
  language?: DemoLanguage;
  /** Recording: what has been taken so far. */
  taken?: DemoRecording;
  /** The line being played, until it ends: a reload in between cuts it. */
  started?: number;
  /** Recording: the first line taken live; the lines before it are the shipped recording's. */
  liveFrom?: number;
}

/** Development only: the language the author is recording and its first live line, set before entering the demo. */
function recordingFlag(): { language: DemoLanguage; from: number } | null {
  if (!__DEV__ || Platform.OS !== 'web') return null;
  try {
    const [language, from] = (globalThis.sessionStorage?.getItem(RECORD_FLAG) ?? '').split('@');
    return language === 'en' || language === 'zh' ? { language, from: Number(from) || 0 } : null;
  } catch {
    return null;
  }
}

/**
 * Starts a fresh demo that records the author's run (development, web). From
 * a later line, the lines before it play from the shipped recording, with its
 * character and date, and are kept as they are.
 */
export function recordDemo(language: DemoLanguage, from = 0) {
  globalThis.sessionStorage?.setItem(RECORD_FLAG, from > 0 ? `${language}@${from}` : language);
  enterDemo();
}

const recordFlag = DEMO ? recordingFlag() : null;
const recordingIn = recordFlag?.language ?? null;
let saved: Saved | null = null;
let player: DemoPlayer | null = null;
let builtFor: DemoLanguage | null = null;
let note: DemoNote | null = null;
let followingUp = false;
let state: DemoState = { line: 0, total: 0, phase: 'loading', recording: !!recordingIn, note, followingUp };
const listeners = new Set<() => void>();

function publish() {
  const phase = player?.phase ?? (saved ? 'missing' : 'loading');
  // A follow-up comes with the line; it is over once the next line may go.
  if (phase === 'following') followingUp = true;
  else if (phase !== 'playing' && phase !== 'waiting') followingUp = false;
  state = { line: player?.line ?? 0, total: player?.total ?? 0, phase, recording: !!recordingIn, note, followingUp };
  for (const l of [...listeners]) l();
}

function persist() {
  if (saved) void storage.setItem(KEY, JSON.stringify(saved)).catch(() => undefined);
}

const language = (): DemoLanguage => saved?.language ?? demoLanguage(getI18nState().locale.tag);

/** The recording this run plays, or the one it is taking. */
function planned(): DemoRecording | null {
  if (saved?.taken) return saved.taken;
  return RECORDINGS[language()] ?? RECORDINGS.en ?? null;
}

const pad = (n: number, width: number) => Math.max(0, n).toString(16).padStart(width, '0');

/** Her record ids for a line: the same in the recording and in every replay, anywhere. */
function startLineIds(line: number) {
  const r = planned();
  const at = r ? wallTime(r.date, (r.lines[line] ?? DEMO_SCRIPT[r.language][line]).time) : 0;
  let count = line * 1000;
  deviceStore.herIds = () => `${pad(at, 12)}-${'0'.repeat(32)}-${pad(++count, 12)}`;
}

function build() {
  const r = planned();
  builtFor = language();
  if (!r || !saved) {
    player = null;
    return publish();
  }
  player = new DemoPlayer({
    recording: r,
    ...(recordingIn && { live: innerVoiceOn() ? withInnerVoice(appModelClient(currentProfile), keepThought) : appModelClient(currentProfile), liveFrom: saved.liveFrom }),
    total: saved.taken ? DEMO_SCRIPT[saved.taken.language].length : r.lines.length,
    line: saved.line,
    cut: saved.started !== undefined && saved.started >= saved.line,
    note: (what) => {
      note = what;
      publish();
    },
    sleep,
    onChange: () => {
      if (saved && player) {
        saved.line = player.line;
        if (saved.started !== undefined && player.line > saved.started) delete saved.started;
      }
      persist();
      publish();
    },
    onTaken: persist,
  });
  // The clock stands at the last line sent, or at the first line before any.
  const lines = saved.taken ? DEMO_SCRIPT[saved.taken.language] : r.lines;
  const at = lines[Math.max(0, saved.line - 1)] ?? lines[0];
  appClock.set(localInstant(r.date, at.time));
  startLineIds(Math.max(0, saved.line - 1));
  publish();
}

function today() {
  const d = appClock.date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function load() {
  const raw = await storage.getItem(KEY).catch(() => null);
  saved = raw ? (JSON.parse(raw) as Saved) : { line: 0 };
  if (recordingIn && !saved.taken) {
    saved.language = recordingIn;
    const shipped = RECORDINGS[recordingIn];
    const from = Math.min(recordFlag?.from ?? 0, shipped?.lines.length ?? 0);
    saved.taken = from > 0 && shipped
      ? { ...shipped, lines: JSON.parse(JSON.stringify(shipped.lines.slice(0, from))) as DemoRecording['lines'] }
      : { v: DEMO_RECORDING_VERSION, language: recordingIn, character: '', date: today(), lines: [] };
    if (from > 0) saved.liveFrom = from;
    persist();
  }
  build();
  // Until the first line goes, the demo follows the app's language as it loads.
  subscribeI18n(() => {
    if (!saved?.language && builtFor !== language()) build();
  });
}

if (DEMO) void load();

/** The character the recording was made with, to choose at start; none while recording from the first line. */
export function demoCharacter(): string | null {
  if (!saved || (saved.taken && !saved.liveFrom)) return null;
  return planned()?.character || null;
}

/** Runs the clock forward to `target` over the time lapse, so the sky passes through the hours. */
function runTo(target: number): Promise<void> {
  const from = appClock.now();
  if (target <= from) {
    appClock.set(target);
    return Promise.resolve();
  }
  const start = Date.now();
  return new Promise((done) => {
    const step = () => {
      const f = Math.min(1, (Date.now() - start) / PACE.timeLapse);
      const eased = f < 0.5 ? 2 * f * f : 1 - (-2 * f + 2) ** 2 / 2;
      appClock.set(from + (target - from) * eased);
      if (f < 1) requestAnimationFrame(step);
      else done();
    };
    requestAnimationFrame(step);
  });
}

/** Sends the next line: audio wakes on this tap, the clock runs to the line's time, then the line goes. */
export async function sendLine(send: (text: string) => void) {
  const r = planned();
  if (!saved || !r || !player || player.phase !== 'ready') return;
  wakeAudio();
  note = null;
  saved.language ??= language();
  const line = player.line;
  saved.started = line;
  persist();
  const next = (saved.taken ? DEMO_SCRIPT[saved.taken.language] : r.lines)[line];
  followingUp = false;
  player.moving();
  await runTo(localInstant(r.date, next.time));
  startLineIds(line);
  player.begin(line, next);
  send(next.text);
}

/** Replay: sends the line's next follow-up, once her words have arrived. */
export function sendFollowUp(send: (text: string) => void) {
  const text = player?.takeFollowUp();
  if (text) send(text);
}

/** The next line's words, while it can be sent. */
export function nextLine(): string | undefined {
  const r = planned();
  if (!saved || !r || player?.phase !== 'ready') return undefined;
  return (saved.taken ? DEMO_SCRIPT[saved.taken.language] : r.lines)[player.line]?.text;
}

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((done, fail) => {
    if (signal.aborted) return fail(abortError());
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', () => (clearTimeout(timer), fail(abortError())), { once: true });
  });
}

/** The model client in the demo: the player, which plays her recorded side or records the real model's. */
export function demoClient(): ModelAdapter {
  return {
    kind: 'openai-responses',
    async *stream(req, signal) {
      if (!player) {
        yield { kind: 'done', stop: 'end' };
        return;
      }
      yield* player.stream(req, signal);
    },
  };
}

/** Development: the finished recording, with the character it was made with. */
export function takenRecording(character: string): DemoRecording | null {
  return saved?.taken ? { ...saved.taken, character: saved.taken.character || character } : null;
}

export function subscribeDemo(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function useDemo(): DemoState {
  return useSyncExternalStore(subscribeDemo, () => state, () => state);
}

/** Starts the demo again from the first line. */
export const restartDemo = () => enterDemo();
/** Leaves the demo and opens the settings at the key field. */
export const useOwnKey = () => leaveDemo(true);
