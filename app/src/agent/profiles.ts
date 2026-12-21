/**
 * The model profile in use, and each profile's own settings (design_agent
 * §4.12, §5.7): the user picks a provider; each keeps its own key, model
 * ids and base URL, so switching away and back loses nothing. Model ids and
 * endpoints are settings, so a renamed or retired model needs no code change.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

import { keyStore } from './keys';
import { OPENAI_PROFILE, PROFILES, type ModelProfile } from './model/client';

export type ProfileId = (typeof PROFILES)[number]['id'];

type Saved = Partial<Pick<ModelProfile, 'main' | 'aux' | 'baseUrl'>>;

const ACTIVE = 'berrycubby.models.active';
const slot = (id: string) => `berrycubby.models.${id}`;
/**
 * The address each provider's key was given for, once a restore has run: a
 * restored address that differs gets neither the key nor a word of the chat
 * until the user confirms it. It never travels in an archive.
 */
const TRUSTED = 'berrycubby.trustedAddresses';
let trusted: Record<string, string> | null = null;
const listeners = new Set<() => void>();
const saved = new Map<string, Saved>();
let active = OPENAI_PROFILE.id;
let profile: ModelProfile = OPENAI_PROFILE;
let loaded: Promise<void> | null = null;

export function profileDefaults(id: string): ModelProfile {
  return PROFILES.find((p) => p.id === id) ?? OPENAI_PROFILE;
}

export function currentProfile(): ModelProfile {
  return profile;
}

/** What still has to be filled in before the profile can be used. */
export function missing(p: ModelProfile): ('main' | 'aux' | 'baseUrl')[] {
  return (['baseUrl', 'main', 'aux'] as const).filter((field) => !p[field]);
}

export function loadProfile(): Promise<void> {
  loaded ??= (async () => {
    try {
      const [[, chosen], ...rest] = await AsyncStorage.multiGet([ACTIVE, ...PROFILES.map((p) => slot(p.id))]);
      rest.forEach(([key, raw], i) => {
        if (raw) saved.set(PROFILES[i].id, JSON.parse(raw) as Saved);
      });
      if (chosen && PROFILES.some((p) => p.id === chosen)) active = chosen;
      const held = await AsyncStorage.getItem(TRUSTED);
      if (held) trusted = JSON.parse(held) as Record<string, string>;
      await moveAzure(!chosen);
    } catch {
      // Unreadable settings leave the shipped profile in place.
    }
    rebuild();
  })();
  return loaded;
}

/**
 * Azure OpenAI was once the OpenAI profile with its own base URL, sharing
 * the OpenAI key slot. It now has a profile of its own: its endpoint,
 * models and key move there, and the OpenAI profile goes back to OpenAI.
 */
async function moveAzure(noChoiceYet: boolean) {
  const old = saved.get(OPENAI_PROFILE.id);
  if (!old?.baseUrl || !isAzure(old.baseUrl)) return;
  if (!saved.has('azure')) {
    saved.set('azure', { main: old.main, aux: old.aux, baseUrl: old.baseUrl });
    await AsyncStorage.setItem(slot('azure'), JSON.stringify(saved.get('azure')));
    const key = await keyStore.get(OPENAI_PROFILE.id);
    if (key && !trusted && !(await keyStore.get('azure'))) {
      await keyStore.set('azure', key);
      await keyStore.clear(OPENAI_PROFILE.id);
    }
  }
  saved.delete(OPENAI_PROFILE.id);
  await AsyncStorage.removeItem(slot(OPENAI_PROFILE.id));
  if (noChoiceYet) {
    active = 'azure';
    await AsyncStorage.setItem(ACTIVE, active);
  }
}

/** Switches to another provider's profile, with whatever was saved for it. */
export async function setProvider(id: string): Promise<void> {
  if (!PROFILES.some((p) => p.id === id) || id === active) return;
  active = id;
  rebuild();
  await AsyncStorage.setItem(ACTIVE, id).catch(() => undefined);
}

/**
 * Saves the current profile's model ids and endpoint. An empty field falls
 * back to the provider's default; false when the endpoint is not usable.
 */
export async function setModels(models: { main?: string; aux?: string; baseUrl?: string }): Promise<boolean> {
  const defaults = profileDefaults(active);
  const baseUrl = models.baseUrl === undefined ? profile.baseUrl : normalizeBaseUrl(models.baseUrl, defaults.baseUrl);
  if (baseUrl === null) return false;
  const next: Saved = {
    main: models.main?.trim() ?? profile.main,
    aux: models.aux?.trim() ?? profile.aux,
    baseUrl,
  };
  // A new address is the user's own word for it; keeping a restored one is not.
  if (trusted && baseUrl !== profile.baseUrl) await trust(baseUrl);
  saved.set(active, next);
  rebuild();
  await AsyncStorage.setItem(slot(active), JSON.stringify(next)).catch(() => undefined);
  return true;
}

async function trust(address: string) {
  trusted = { ...trusted, [active]: address };
  await AsyncStorage.setItem(TRUSTED, JSON.stringify(trusted)).catch(() => undefined);
}

/** The user agrees to the restored address of the current provider. */
export async function confirmAddress(): Promise<void> {
  await trust(profile.baseUrl);
  rebuild();
}

/** Before a restore replaces the settings: remembers the addresses in use now. Running twice changes nothing. */
export async function holdAddresses(): Promise<void> {
  const [[, held], ...slots] = await AsyncStorage.multiGet([TRUSTED, ...PROFILES.map((p) => slot(p.id))]);
  const next = held ? (JSON.parse(held) as Record<string, string>) : {};
  slots.forEach(([, raw], i) => {
    const { id, baseUrl } = PROFILES[i];
    next[id] ??= addressOf(id, raw ? (JSON.parse(raw) as Saved) : {}, baseUrl);
  });
  await AsyncStorage.setItem(TRUSTED, JSON.stringify(next));
}

/** OpenAI's own endpoint is fixed; Azure has a profile of its own. */
const addressOf = (id: string, own: Saved, fallback: string) =>
  (id !== OPENAI_PROFILE.id && own.baseUrl && normalizeBaseUrl(own.baseUrl, fallback)) || fallback;

export function subscribeProfile(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function rebuild() {
  const defaults = profileDefaults(active);
  const own = saved.get(active) ?? {};
  const baseUrl = addressOf(active, own, defaults.baseUrl);
  const next: ModelProfile = {
    ...defaults, main: own.main || defaults.main, aux: own.aux || defaults.aux, baseUrl,
    ...(trusted && baseUrl && trusted[active] !== baseUrl && { unconfirmed: true as const }),
  };
  if (JSON.stringify(next) === JSON.stringify(profile)) return;
  profile = next;
  listeners.forEach((l) => l());
}

/**
 * A base URL as the user may paste it: with or without the request path
 * (`/responses`, `/chat/completions`, `/messages`), with trailing slashes.
 * Empty means the provider's default. It must be https, except for a server
 * on this device or the local network (Ollama, vLLM, LM Studio). Null when
 * it cannot be used.
 */
export function normalizeBaseUrl(raw: string | undefined, fallback = OPENAI_PROFILE.baseUrl): string | null {
  const text = (raw ?? '').trim();
  if (!text) return fallback;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.search || url.hash) return null;
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLocal(url.hostname))) return null;
  return url.href.replace(/\/+$/, '').replace(/\/(responses|chat\/completions|messages)$/, '').replace(/\/+$/, '');
}

/** This device or the local network: loopback, private and link-local addresses, `.local` and `.localhost` names. */
export function isLocal(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host === '::1') return true;
  if (/^f[cd][0-9a-f]{2}:/.test(host) || host.startsWith('fe80:')) return true;
  const ip = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(host);
  if (!ip) return false;
  const [a, b] = [Number(ip[1]), Number(ip[2])];
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
}

const isAzure = (url: string) => {
  try {
    return new URL(url).hostname.endsWith('.azure.com');
  } catch {
    return false;
  }
};

/**
 * The address an Azure OpenAI endpoint likely meant, when it stops short of
 * `/openai/v1`: there `/responses` answers 404 with no CORS header, which a
 * browser reports as a network failure. Null when it is not Azure or is fine.
 */
export function azureEndpointHint(raw: string): string | null {
  const url = normalizeBaseUrl(raw, '');
  if (!url) return null;
  const { origin, hostname, pathname } = new URL(url);
  if (!hostname.endsWith('.azure.com') || pathname.replace(/\/+$/, '') === '/openai/v1') return null;
  return `${origin}/openai/v1`;
}
