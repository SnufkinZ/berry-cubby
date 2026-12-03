/**
 * The app's minds, one per character profile (design_agent §5.7): each has
 * its own session log directory. The user's records and rooms are shared.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

import { appModelClient } from './appClient';
import { systemClock } from './foundation/clock';
import { freshSeed, seededRandom } from './foundation/random';
import { keyStore } from './keys';
import { appFiles } from './log/appFiles';
import { serialized } from './log/files';
import { SessionLog } from './log/sessionLog';
import { currentProfile, loadProfile } from './profiles';
import { CHARACTERS, characterById, type Character } from './prompts';
import { AgentMind } from './runner/agentMind';
import { ChatIndex } from './memory/chatIndex';
import { MemoryPipeline } from './memory/pipeline';
import { MemoryStore } from './memory/store';
import { buildingTools, deeds } from './tools/app';
import { memoryTools } from './tools/memoryTools';
import { presence } from './tools/presence';

const files = serialized(appFiles());
const ids = seededRandom(freshSeed());

/** Ids for the user's messages (their perception ids). */
export const newMessageId = () => ids.id('u');
const minds = new Map<string, AgentMind>();

export function mindFor(character: Character, locale: () => string): AgentMind {
  let mind = minds.get(character.id);
  if (mind) return mind;
  void loadProfile();
  const client = appModelClient(currentProfile());
  const log = new SessionLog(files, `agent/${character.id}`, systemClock);
  const store = new MemoryStore(files, `agent/${character.id}/memory`, systemClock);
  let summary = '';
  void store.summary().then((text) => (summary = text));
  const chat = new ChatIndex(log, () => mind?.currentSession() ?? null);
  const pipeline = new MemoryPipeline({
    log,
    store,
    client,
    profile: currentProfile,
    character,
    clock: systemClock,
    currentSession: () => mind?.currentSession() ?? null,
    onSummary: (text) => (summary = text),
  });
  mind = new AgentMind({
    client,
    profile: currentProfile,
    character,
    log,
    clock: systemClock,
    random: seededRandom(freshSeed()),
    hasKey: async () => !!(await keyStore.get(currentProfile().id)),
    tools: [...memoryTools(store, chat), ...buildingTools],
    deeds,
    // On a screen that is not a room (Chat, Settings) she stands nowhere.
    body: (room) => (presence.here()?.room === room ? presence.body(room) : undefined),
    known: () => summary,
    locale,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    onAppOpened: () => void runIfKeyed(pipeline),
    onSessionOpened: () => void runIfKeyed(pipeline),
    onDeleted: (ids, ref) => {
      chat.invalidate(ref.session);
      void pipeline.deleted(ids, ref);
    },
  });
  keyStore.subscribe(() => void mind!.refreshKey());
  minds.set(character.id, mind);
  return mind;
}

/** The pipeline calls the model, so it waits for a key. */
async function runIfKeyed(pipeline: MemoryPipeline) {
  if (await keyStore.get(currentProfile().id)) await pipeline.trigger();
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
