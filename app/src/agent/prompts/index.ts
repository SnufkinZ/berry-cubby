/** The prompt texts (design_agent §4.4), versioned with the agent's code. */
import { bree } from './characters/bree';
import { juni } from './characters/juni';
import { rowan } from './characters/rowan';
import { tay } from './characters/tay';
import { CONSTITUTION, CONSTITUTION_VERSION } from './constitution';
import { SHARED_RULES, SHARED_VERSION } from './shared';
import type { Character } from './types';

export type { Character, Pacing } from './types';
export { CONSTITUTION };

export const CHARACTERS: readonly Character[] = [juni, rowan, bree, tay];

export function characterById(id: string): Character | undefined {
  return CHARACTERS.find((c) => c.id === id);
}

/** Layer 2: the shared rules, then the character's card. */
export function personaLayer(character: Character, innerVoice = false): string {
  // Her examples show her thoughts only when she has an inner voice (model/innerVoice.ts).
  const card = innerVoice ? character.card : character.card.replace(/^> <thought>.*\n/gm, '');
  return `${SHARED_RULES}\n${card}`;
}

/** Layer 3. */
export { MANUAL_INDEX } from '../tools/manual';

/** Version ids for the session log's meta line. */
export function promptVersions(character: Character) {
  return { constitution: CONSTITUTION_VERSION, shared: SHARED_VERSION, character: `${character.id}@${character.version}` };
}

/** Pacing for a UI language: CJK scripts type fewer characters per second. */
export function pacingFor(character: Character, language: string) {
  return /^(zh|ja|ko)\b/.test(language) ? character.pacing.zh : character.pacing.en;
}
