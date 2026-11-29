/**
 * Model ids are settings (design_agent §4.12): the shipped profile's
 * `main` and `aux` can be changed without a code change, e.g. when a model
 * is renamed or retired.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

import { OPENAI_PROFILE, type ModelProfile } from './model/client';

const KEY = `berrycubby.models.${OPENAI_PROFILE.id}`;
const listeners = new Set<() => void>();
let profile: ModelProfile = OPENAI_PROFILE;
let loaded: Promise<void> | null = null;

export function currentProfile(): ModelProfile {
  return profile;
}

export function loadProfile(): Promise<void> {
  loaded ??= AsyncStorage.getItem(KEY)
    .then((raw) => {
      if (!raw) return;
      const saved = JSON.parse(raw) as Partial<Pick<ModelProfile, 'main' | 'aux'>>;
      apply({ main: saved.main, aux: saved.aux });
    })
    .catch(() => undefined);
  return loaded;
}

/** Saves model ids; an empty id falls back to the shipped default. */
export async function setModels(models: { main?: string; aux?: string }): Promise<void> {
  apply(models);
  await AsyncStorage.setItem(KEY, JSON.stringify({ main: profile.main, aux: profile.aux })).catch(() => undefined);
}

export function subscribeProfile(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function apply(models: { main?: string; aux?: string }) {
  const main = models.main?.trim() || OPENAI_PROFILE.main;
  const aux = models.aux?.trim() || OPENAI_PROFILE.aux;
  if (main === profile.main && aux === profile.aux) return;
  profile = { ...OPENAI_PROFILE, main, aux };
  listeners.forEach((l) => l());
}
