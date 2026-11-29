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

const files = serialized(appFiles());
const ids = seededRandom(freshSeed());

/** Ids for the user's messages (their perception ids). */
export const newMessageId = () => ids.id('u');
const minds = new Map<string, AgentMind>();

export function mindFor(character: Character, locale: () => string): AgentMind {
  let mind = minds.get(character.id);
  if (!mind) {
    void loadProfile();
    const profile = currentProfile();
    mind = new AgentMind({
      client: appModelClient(profile),
      profile: currentProfile,
      character,
      log: new SessionLog(files, `agent/${character.id}`, systemClock),
      clock: systemClock,
      random: seededRandom(freshSeed()),
      hasKey: async () => !!(await keyStore.get(profile.id)),
      locale,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    keyStore.subscribe(() => void mind!.refreshKey());
    minds.set(character.id, mind);
  }
  return mind;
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
