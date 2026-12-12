/**
 * Model ids and the endpoint are settings (design_agent §4.12): the shipped
 * profile's `main`, `aux` and base URL can be changed without a code change,
 * e.g. when a model is renamed or retired, or for Azure OpenAI.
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
      const saved = JSON.parse(raw) as Partial<Pick<ModelProfile, 'main' | 'aux' | 'baseUrl'>>;
      apply({ main: saved.main, aux: saved.aux, baseUrl: saved.baseUrl });
    })
    .catch(() => undefined);
  return loaded;
}

/**
 * A base URL as the user may paste it: the endpoint with or without
 * `/responses`, with trailing slashes. Empty means the shipped one; null
 * means it is not an https URL.
 */
export function normalizeBaseUrl(raw: string | undefined): string | null {
  const text = (raw ?? '').trim();
  if (!text) return OPENAI_PROFILE.baseUrl;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.search || url.hash) return null;
  return url.href.replace(/\/+$/, '').replace(/\/responses$/, '').replace(/\/+$/, '');
}

/**
 * The address an Azure OpenAI endpoint likely meant, when it stops short of
 * `/openai/v1`: there `/responses` answers 404 with no CORS header, which a
 * browser reports as a network failure. Null when it is not Azure or is fine.
 */
export function azureEndpointHint(raw: string): string | null {
  const url = normalizeBaseUrl(raw);
  if (!url) return null;
  const { origin, hostname, pathname } = new URL(url);
  if (!hostname.endsWith('.azure.com') || pathname.replace(/\/+$/, '') === '/openai/v1') return null;
  return `${origin}/openai/v1`;
}

/** Saves model ids and the endpoint; an empty one falls back to the shipped default. */
export async function setModels(models: { main?: string; aux?: string; baseUrl?: string }): Promise<boolean> {
  if (normalizeBaseUrl(models.baseUrl ?? profile.baseUrl) === null) return false;
  apply(models);
  await AsyncStorage.setItem(KEY, JSON.stringify({ main: profile.main, aux: profile.aux, baseUrl: profile.baseUrl })).catch(() => undefined);
  return true;
}

export function subscribeProfile(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function apply(models: { main?: string; aux?: string; baseUrl?: string }) {
  const main = models.main?.trim() || OPENAI_PROFILE.main;
  const aux = models.aux?.trim() || OPENAI_PROFILE.aux;
  const baseUrl = normalizeBaseUrl(models.baseUrl ?? profile.baseUrl) ?? OPENAI_PROFILE.baseUrl;
  if (main === profile.main && aux === profile.aux && baseUrl === profile.baseUrl) return;
  profile = { ...OPENAI_PROFILE, main, aux, baseUrl };
  listeners.forEach((l) => l());
}
