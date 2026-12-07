/**
 * The app's one music player (docs/design_music.md §4.6, §5): one score at
 * a time, requests numbered so a stale one never sounds, the user's switch,
 * the browser's hold on audio, and silence in the background.
 */
import AsyncStorage from '../profile/storage';
import { Asset } from 'expo-asset';
import { useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';
import type { AudioBuffer, AudioContext } from 'react-native-audio-api';
import { parseScore, type Score } from './abc';
import { num } from './fraction';
import { SAMPLE_FILES } from './generated/samples';
import { playScore, samplesNeeded, type Playing } from './player';

export interface MusicState {
  /** loading: samples are decoding; waiting: the browser holds audio until a touch. */
  status: 'idle' | 'loading' | 'waiting' | 'playing' | 'paused';
  /** Seconds into the score where it was paused. */
  at?: number;
  room?: string;
  name?: string;
  /** The text it was started from; a changed score stops (§4.6). */
  text?: string;
  title?: string;
  /** Seconds. */
  length?: number;
  loop?: boolean;
  /** Instruments that could not load. */
  missing?: string[];
}

const SWITCH_KEY = 'berrycubby.music';
let state: MusicState = { status: 'idle' };
let enabled = true;
let request = 0;
let current: Playing | null = null;
/** The score now playing or paused, to pause, seek and resume it. */
let held: { score: Score; base: Omit<MusicState, 'status'>; missing: string[] } | null = null;
let ctx: AudioContext | null = null;
const buffers = new Map<string, AudioBuffer>();
const listeners = new Set<() => void>();

function set(next: MusicState) {
  state = next;
  listeners.forEach((l) => l());
}
export const musicState = () => state;
/** The score `room` started that plays, waits or is paused: `music.playing` in its code (§4.6). */
export const musicFeed = {
  read: (room: string): string | null => (state.status !== 'idle' && state.room === room ? state.name ?? null : null),
  subscribe: (listener: () => void) => subscribeMusic(listener),
};
export function subscribeMusic(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
export const useMusic = () => useSyncExternalStore(subscribeMusic, musicState, musicState);
/** Seconds into the score now playing. */
export const musicPosition = () => (state.status === 'paused' ? state.at ?? 0 : current?.position() ?? 0);

/** The audio context, made when music first plays: the library loads only then. */
async function audioContext(): Promise<AudioContext> {
  if (!ctx) {
    // Loaded here, not at the top: the native module loads only when music first plays.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const api = require('react-native-audio-api') as typeof import('react-native-audio-api');
    if (Platform.OS === 'ios')
      api.AudioManager.setSystemOptions({ ios: { category: 'ambient', options: ['mixWithOthers'] } });
    ctx ??= new api.AudioContext();
  }
  return ctx;
}
/** Starts audio from a tap, since a browser allows sound only after one (design_agent §4.10). */
export function wakeAudio() {
  audioContext().then((audio) => audio.resume(), () => undefined).catch(() => undefined);
}
/** The context, once `audioContext` has made it. */
const context = () => ctx as AudioContext;

async function load(keys: string[]): Promise<string[]> {
  const audio = await audioContext();
  const missing: string[] = [];
  await Promise.all(keys.filter((k) => !buffers.has(k)).map(async (key) => {
    try {
      const asset = Asset.fromModule(SAMPLE_FILES[key]);
      if (!asset.localUri && Platform.OS !== 'web') await asset.downloadAsync();
      buffers.set(key, await audio.decodeAudioData(asset.localUri ?? asset.uri));
    } catch {
      missing.push(key.split('/')[0]);
    }
  }));
  return [...new Set(missing)];
}

/**
 * Plays a score for a room, replacing what plays (§4.6). Called only after
 * the room's turn commits.
 */
export async function playMusic(room: string, name: string, text: string, loop = false): Promise<void> {
  const mine = ++request;
  stopNow();
  if (!enabled) return;
  const score = parseScore(text, name);
  if (score.issues.some((i) => i.level === 'error')) return;
  const base: Omit<MusicState, 'status'> = { room, name, text, title: score.title, length: num(score.length) * score.secondsPerWhole, loop };
  set({ ...base, status: 'loading' });
  const missing = await load(samplesNeeded(score));
  if (mine !== request) return;
  await audioContext();
  if (mine !== request) return;
  whenRunning(mine, score, base, missing);
}

/**
 * Starts once audio runs. A browser that holds audio may leave `resume()`
 * pending until a touch, so the touch is listened for before it is awaited.
 */
function whenRunning(mine: number, score: Score, base: Omit<MusicState, 'status'>, missing: string[], from = 0) {
  const audio = context();
  if (audio.state === 'running') return start(mine, score, base, missing, from);
  let begun = false;
  const go = () => {
    if (begun || mine !== request || audio.state !== 'running') return;
    begun = true;
    start(mine, score, base, missing, from);
  };
  set({ ...base, missing, status: 'waiting' });
  waitForTouch(mine, go);
  audio.resume().then(go, () => undefined);
}

function start(mine: number, score: Score, base: Omit<MusicState, 'status'>, missing: string[], from = 0) {
  held = { score, base, missing };
  current = playScore(context(), buffers, score, !!base.loop, () => {
    if (mine === request) {
      current = null;
      held = null;
      set({ status: 'idle' });
    }
  }, from);
  set({ ...base, ...(missing.length && { missing }), status: 'playing' });
}

/** On the web, the first touch anywhere starts a waiting score (§5.2). */
function waitForTouch(mine: number, go: () => void) {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  const touched = () => {
    document.removeEventListener('pointerdown', touched, true);
    if (mine === request) context().resume().then(go, () => undefined);
  };
  document.addEventListener('pointerdown', touched, true);
}

/** Pauses what plays; the user's control on the score sheet (§4.5). */
export function pauseMusic() {
  if (state.status !== 'playing') return;
  const at = musicPosition();
  request++;
  stopNow();
  set({ ...state, status: 'paused', at });
}

/** Plays a paused score on from where it stopped, or from `at` seconds. */
export async function resumeMusic(at?: number) {
  if (!held || (state.status !== 'paused' && state.status !== 'playing')) return;
  const from = at !== undefined && Number.isFinite(at) ? at : musicPosition();
  const mine = ++request;
  stopNow();
  const { score, base, missing } = held;
  await audioContext();
  if (mine !== request) return;
  whenRunning(mine, score, base, missing, from);
}

/** Moves the score to `at` seconds: playing, it plays on from there; paused, it waits there. */
export function seekMusic(at: number) {
  if (!Number.isFinite(at)) return;
  if (state.status === 'paused') set({ ...state, at: Math.max(0, Math.min(at, state.length ?? 0)) });
  else if (state.status === 'playing') void resumeMusic(at);
}

function stopNow() {
  current?.stop();
  current = null;
}

/** Stops what plays, if `room` started it; with no room, whatever plays. */
export function stopMusic(room?: string) {
  if (room !== undefined && state.room !== room) return;
  request++;
  stopNow();
  held = null;
  if (state.status !== 'idle') set({ status: 'idle' });
}

/** A room's score changed or left: what plays from its old text stops (§4.6). */
export function scoreChanged(room: string, scores: Record<string, string> | undefined) {
  if (state.room === room && state.name !== undefined && scores?.[state.name] !== state.text) stopMusic(room);
}

export const musicEnabled = () => enabled;
export async function setMusicEnabled(on: boolean) {
  enabled = on;
  if (!on) stopMusic();
  listeners.forEach((l) => l());
  await AsyncStorage.setItem(SWITCH_KEY, on ? '1' : '0').catch(() => undefined);
}
export async function loadMusicSwitch() {
  const v = await AsyncStorage.getItem(SWITCH_KEY).catch(() => null);
  enabled = v !== '0';
  // A play made before the switch was read must not sound when it is off.
  if (!enabled) stopMusic();
  listeners.forEach((l) => l());
}

AppState.addEventListener?.('change', (s) => {
  if (s === 'background') stopMusic();
});

/** The score sheet the shell shows over the page (§4.5), or none. */
export interface OpenSheet {
  room: string;
  name: string;
}
let sheet: OpenSheet | null = null;
export function showScore(room: string, name: string) {
  sheet = { room, name };
  listeners.forEach((l) => l());
}
export function closeScore() {
  sheet = null;
  listeners.forEach((l) => l());
}
const sheetState = () => sheet;
export const useScoreSheet = () => useSyncExternalStore(subscribeMusic, sheetState, sheetState);
