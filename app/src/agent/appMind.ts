/**
 * The app's minds, one per character profile (design_agent §5.7): each has
 * its own session log directory. The user's records and rooms are shared.
 */
import AsyncStorage from '../profile/storage';

import { getLocales } from 'expo-localization';

import { appModelClient, appTransport, profileKey } from './appClient';
import { innerVoiceOn, keepThought, withInnerVoice } from './model/innerVoice';
import { openAiModeration } from './crisis/moderation';
import { systemClock } from './foundation/clock';
import { freshSeed, seededRandom } from './foundation/random';
import { keyStore } from './keys';
import { appFiles } from './log/appFiles';
import { serialized } from './log/files';
import { SessionLog } from './log/sessionLog';
import { currentProfile, loadProfile, subscribeProfile } from './profiles';
import { CHARACTERS, characterById, type Character } from './prompts';
import { currentTexts } from './prompts/edits';
import { AgentMind } from './runner/agentMind';
import { ChatIndex } from './memory/chatIndex';
import { MemoryPipeline } from './memory/pipeline';
import { readDiary, readMemory } from './memory/snapshot';
import { MemoryStore } from './memory/store';
import { deviceStore } from '../data/sqlite';
import { greetingOn, loadGreeting } from './greeting';
import { loadNotificationSettings, notificationSettings, subscribeNotificationSettings } from '../notifications/settings';
import { noteLine, notesTo, offerNotifications, notifications, rulesChanged } from './wakes/wakeNotifications';
import { wakeTools } from './wakes/wakeTools';
import { Wakes } from './wakes/wakes';
import { buildingTools, deeds } from './tools/app';
import { memoryTools } from './tools/memoryTools';
import { presence } from './tools/presence';
import { demoClient } from '../demo/session';
import { DEMO_KNOWN } from '../demo/script';
import { DEMO } from '../profile/profile';

/** Her files, every character's (§4.7, §4.8). */
export const files = serialized(appFiles());
const ids = seededRandom(freshSeed());

/** Ids for the user's messages (their perception ids). */
export const newMessageId = () => ids.id('u');
const minds = new Map<string, AgentMind>();
const wakesOf = new Map<string, Wakes>();
// Replaced code must not wake her too (design_agent §4.13).
if (__DEV__) (module as { hot?: { dispose(fn: () => void): void } }).hot?.dispose(() => wakesOf.forEach((w) => w.close()));

/** Resolves once she is in no turn. */
export async function turnsDone(): Promise<void> {
  for (const mind of minds.values()) while (mind.status() === 'thinking') await new Promise((done) => setTimeout(done, 200));
}

export function mindFor(character: Character, locale: () => string): AgentMind {
  let mind = minds.get(character.id);
  if (mind) return mind;
  void loadProfile();
  // The demo plays her recorded side and calls no model (design_agent §4.10).
  const client = DEMO ? demoClient() : innerVoiceOn() ? withInnerVoice(appModelClient(currentProfile), keepThought) : appModelClient(currentProfile);
  const log = new SessionLog(files, `agent/${character.id}`, systemClock);
  const store = new MemoryStore(files, `agent/${character.id}/memory`, systemClock);
  let summary = '';
  // In the demo she has lived here a while: no first meeting (design_agent §4.10).
  void store.summary().then((text) => (summary = text || (DEMO ? DEMO_KNOWN : '')));
  const chat = new ChatIndex(log, () => mind?.currentSession() ?? null);
  const pipeline = new MemoryPipeline({
    log,
    store,
    client,
    profile: currentProfile,
    character,
    prompts: DEMO ? undefined : () => currentTexts(character),
    clock: systemClock,
    currentSession: () => mind?.currentSession() ?? null,
    onSummary: (text) => (summary = text),
  });
  const wakes = new Wakes({
    files,
    path: `agent/${character.id}/wakes.json`,
    clock: systemClock,
    random: seededRandom(freshSeed()),
    fire: (p) => {
      mind!.perceive(p);
      if (p.kind === 'wake') void notifications.dismiss('wakes', p.wake.slice(0, p.wake.lastIndexOf(':') + 1));
    },
    limits: () => ({ perDay: notificationSettings().wakesPerDay, gapMs: notificationSettings().wakeGapMinutes * 60_000 }),
    zone: () => Intl.DateTimeFormat().resolvedOptions().timeZone,
    onChange: () => void syncNotifications(locale()),
    // Only the character who lives here wakes.
    ready: async () => !DEMO && (await loadNotificationSettings(), currentCharacter()).id === character.id && !!(await profileKey(currentProfile())),
    lastUserAt: () => mind!.lastUserAt(),
    greeting: async () => {
      await loadGreeting();
      return greetingOn();
    },
  });
  mind = new AgentMind({
    client,
    profile: currentProfile,
    character,
    prompts: DEMO ? undefined : () => currentTexts(character),
    log,
    clock: systemClock,
    random: seededRandom(freshSeed()),
    region: () => getLocales()[0]?.regionCode ?? null,
    moderate: DEMO ? undefined : openAiModeration({ profile: currentProfile, getKey: () => profileKey(currentProfile()), transport: appTransport(), clock: systemClock }),
    stableCallKeys: DEMO,
    innerVoice: innerVoiceOn(),
    hasKey: async () => DEMO || !!(await profileKey(currentProfile())),
    tools: [...memoryTools(store, chat), ...buildingTools, ...wakeTools(wakes, async (w) => {
      void offerNotifications();
      return noteLine(w, await wakes.list());
    })],
    deeds,
    wakes: () => wakes.moment(),
    onPassive: (p) => {
      const done = wakes.perceive(p);
      if (p.kind === 'app-opened') void done.then(() => syncNotifications(locale()));
    },
    here: presence.here,
    place: presence.place,
    recordTitle: (id) => {
      const fields = deviceStore.record(id)?.fields;
      return fields && String(fields.title ?? fields.body ?? '').slice(0, 60);
    },
    // On a screen that is not a room (Chat, Settings) she stands nowhere.
    body: (room) => (presence.here()?.room === room ? presence.body(room) : undefined),
    known: () => summary,
    locale,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    onAppOpened: () => void runIfKeyed(pipeline),
    onSessionOpened: () => void runIfKeyed(pipeline),
    // What she remembers stays (§5.6); she can no longer look the words up.
    onDeleted: (_ids, ref) => chat.invalidate(ref.session),
  });
  const refresh = () => {
    void mind!.refreshKey();
    void wakes.tick();
  };
  keyStore.subscribe(refresh);
  // Another provider may have a key where the last had none, or none at all.
  subscribeProfile(refresh);
  minds.set(character.id, mind);
  memories.set(character.id, { store, pipeline, log });
  wakesOf.set(character.id, wakes);
  return mind;
}

// ─── the memory page (§4.9) ────────────────────────────────────────────────

const memories = new Map<string, { store: MemoryStore; pipeline: MemoryPipeline; log: SessionLog }>();

export const loadMemory = async () => {
  const m = memories.get(currentCharacter().id);
  return m ? readMemory(m.store, m.pipeline, m.log) : null;
};

/** The chosen character's diary (§4.8). */
export const loadDiary = async () => {
  const m = memories.get(currentCharacter().id);
  return m ? readDiary(m.store) : [];
};

/** Consolidates now, on the user's key. False when no model can be called. */
export async function consolidateNow(): Promise<boolean> {
  const m = memories.get(currentCharacter().id);
  if (!m || DEMO || !(await profileKey(currentProfile()))) return false;
  await m.pipeline.trigger(true);
  return true;
}

/** The chosen character's log, for the trace view (§4.9). */
export const traceLog = () => new SessionLog(files, `agent/${currentCharacter().id}`, systemClock);

// ─── notifications ─────────────────────────────────────────────────────────

/** Makes the phone's queue match the chosen character's wakes, which cancels any other's (design_notifications §3). */
export async function syncNotifications(locale: string): Promise<void> {
  await loadNotificationSettings();
  const character = currentCharacter();
  const wakes = wakesOf.get(character.id);
  if (!wakes) return;
  const list = await wakes.list();
  // The character may have changed meanwhile.
  if (currentCharacter() === character) await notesTo(list, character.name[locale.startsWith('zh') ? 'zh-Hans' : 'en']);
}

/** A notification was tapped (design_notifications §3). */
export function notificationTapped(id: string) {
  void loadCharacter().then(() => wakesOf.get(currentCharacter().id)?.tapped(id));
}

/** Follows the user's settings: tells her what changed, then syncs. */
export function followNotificationSettings(locale: () => string): () => void {
  return subscribeNotificationSettings((next, before) => {
    const wakes = wakesOf.get(currentCharacter().id);
    if (!wakes) return;
    void (async () => {
      for (const line of await rulesChanged(await wakes.list(), before, next)) await wakes.tell(line);
      await syncNotifications(locale());
      await wakes.tick();
    })();
  });
}

/** The pipeline calls the model, so it waits for a key. */
async function runIfKeyed(pipeline: MemoryPipeline) {
  if (DEMO) return;
  if (await profileKey(currentProfile())) await pipeline.trigger();
}

// ─── the chosen character ──────────────────────────────────────────────────

const CHARACTER_KEY = 'berrycubby.character';
const listeners = new Set<() => void>();
let chosen: Character | null = null;
let loaded: Promise<void> | null = null;

/** The chosen character; the first one until a choice is loaded or made. */
export function currentCharacter(): Character {
  return chosen ?? CHARACTERS[0];
}

export function loadCharacter(): Promise<void> {
  loaded ??= AsyncStorage.getItem(CHARACTER_KEY)
    .then((id) => {
      const found = id ? characterById(id) : undefined;
      if (found && found !== chosen) {
        chosen = found;
        listeners.forEach((l) => l());
      }
    })
    .catch(() => undefined);
  return loaded;
}

/** Choosing another character switches to its own profile (design_agent §5.7). */
export async function chooseCharacter(id: Character['id']): Promise<void> {
  const found = characterById(id);
  if (!found || found === currentCharacter()) return;
  chosen = found;
  listeners.forEach((l) => l());
  await AsyncStorage.setItem(CHARACTER_KEY, id).catch(() => undefined);
}

export function subscribeCharacter(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
