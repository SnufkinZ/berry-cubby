import { OPENAI_PROFILE } from '../model/client';
import { azureEndpointHint, isLocal, missing, normalizeBaseUrl } from '../profiles';

const mockData = new Map<string, string>();
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: async (k: string) => mockData.get(k) ?? null,
    setItem: async (k: string, v: string) => void mockData.set(k, v),
    removeItem: async (k: string) => void mockData.delete(k),
    multiGet: async (keys: string[]) => keys.map((k) => [k, mockData.get(k) ?? null]),
  },
}));
jest.mock('../keys', () => {
  const { createKeyStore, memoryBackend } = jest.requireActual('../keys');
  return { keyStore: createKeyStore(memoryBackend(), false) };
});

/** A fresh copy of the profile store and key store, as after a restart. */
function restart() {
  let mod!: typeof import('../profiles');
  let keys!: typeof import('../keys');
  jest.isolateModules(() => {
    /* eslint-disable @typescript-eslint/no-require-imports -- a fresh module registry needs require */
    mod = require('../profiles');
    keys = require('../keys');
    /* eslint-enable @typescript-eslint/no-require-imports */
  });
  return { ...mod, keyStore: keys.keyStore };
}

const AZURE = 'https://res-1.services.ai.azure.com/openai/v1';

beforeEach(() => mockData.clear());

describe('model endpoint (design_agent §4.12)', () => {
  it('takes an endpoint as pasted, with or without the request path', () => {
    expect(normalizeBaseUrl(AZURE + '/responses')).toBe(AZURE);
    expect(normalizeBaseUrl(` ${AZURE}/ `)).toBe(AZURE);
    expect(normalizeBaseUrl('https://api.deepseek.com/v1/chat/completions')).toBe('https://api.deepseek.com/v1');
    expect(normalizeBaseUrl('')).toBe(OPENAI_PROFILE.baseUrl);
    expect(normalizeBaseUrl('', '')).toBe('');
  });

  it('takes http only for this device or the local network', () => {
    expect(normalizeBaseUrl('http://localhost:11434/v1')).toBe('http://localhost:11434/v1');
    expect(normalizeBaseUrl('http://192.168.1.20:11434/v1/')).toBe('http://192.168.1.20:11434/v1');
    expect(normalizeBaseUrl('http://[::1]:8000/v1')).toBe('http://[::1]:8000/v1');
    expect(normalizeBaseUrl('http://example.com/v1')).toBeNull();
    expect(normalizeBaseUrl('http://8.8.8.8/v1')).toBeNull();
    expect(normalizeBaseUrl('not a url')).toBeNull();
    expect(normalizeBaseUrl('https://x.com/v1?key=1')).toBeNull();
  });

  it('knows local addresses', () => {
    for (const host of ['localhost', 'ollama.localhost', 'studio.local', '127.0.0.1', '10.0.0.5', '172.16.0.1', '172.31.255.1', '192.168.0.2', '169.254.1.1', '::1', 'fd12:3456::1']) {
      expect([host, isLocal(host)]).toEqual([host, true]);
    }
    for (const host of ['example.com', '172.32.0.1', '11.0.0.1', '192.169.0.1', 'localhost.example.com']) {
      expect([host, isLocal(host)]).toEqual([host, false]);
    }
  });
});

describe('model profiles (design_agent §4.12, §5.7)', () => {
  it('starts on the verified OpenAI profile', async () => {
    const p = restart();
    await p.loadProfile();
    expect(p.currentProfile()).toEqual(OPENAI_PROFILE);
  });

  it('keeps each provider’s own settings across switches and restarts', async () => {
    const p = restart();
    await p.loadProfile();
    await p.setProvider('deepseek');
    expect(p.currentProfile()).toMatchObject({ id: 'deepseek', adapter: 'openai-chat', baseUrl: 'https://api.deepseek.com/v1', verified: false });
    expect(missing(p.currentProfile())).toEqual(['main', 'aux']);
    expect(await p.setModels({ main: 'deepseek-chat', aux: 'deepseek-chat', baseUrl: '' })).toBe(true);
    await p.setProvider('anthropic');
    expect(p.currentProfile()).toMatchObject({ main: 'claude-opus-5-5', aux: 'claude-haiku-5-5' });
    await p.setProvider('deepseek');
    expect(p.currentProfile()).toMatchObject({ main: 'deepseek-chat', baseUrl: 'https://api.deepseek.com/v1' });

    const again = restart();
    await again.loadProfile();
    expect(again.currentProfile()).toMatchObject({ id: 'deepseek', main: 'deepseek-chat' });
    expect(missing(again.currentProfile())).toEqual([]);
  });

  it('refuses an unusable endpoint and keeps the saved one', async () => {
    const p = restart();
    await p.loadProfile();
    await p.setProvider('local');
    expect(await p.setModels({ main: 'llama', aux: 'llama', baseUrl: 'http://192.168.1.20:11434/v1' })).toBe(true);
    expect(await p.setModels({ baseUrl: 'http://example.com/v1' })).toBe(false);
    expect(p.currentProfile()).toMatchObject({ baseUrl: 'http://192.168.1.20:11434/v1', keyOptional: true });
  });

  it('keeps OpenAI on its own endpoint', async () => {
    const p = restart();
    await p.loadProfile();
    await p.setModels({ main: 'gpt-6.2-sol', aux: 'gpt-6.2-sol', baseUrl: AZURE });
    expect(p.currentProfile()).toMatchObject({ id: 'openai', baseUrl: OPENAI_PROFILE.baseUrl, aux: 'gpt-6.2-sol' });
  });

  it('notifies on a switch, and only on a change', async () => {
    const p = restart();
    await p.loadProfile();
    const seen = jest.fn();
    p.subscribeProfile(seen);
    await p.setProvider('gemini');
    await p.setProvider('gemini');
    expect(seen).toHaveBeenCalledTimes(1);
  });
});

describe('moving Azure out of the OpenAI profile', () => {
  it('moves the endpoint, models and key to the Azure profile, and chooses it', async () => {
    mockData.set('berrycubby.models.openai', JSON.stringify({ main: 'my-deploy', aux: 'my-mini', baseUrl: AZURE }));
    const p = restart();
    await p.keyStore.set('openai', 'azure-key-0123456789');
    await p.loadProfile();
    expect(p.currentProfile()).toMatchObject({ id: 'azure', adapter: 'openai-responses', main: 'my-deploy', aux: 'my-mini', baseUrl: AZURE, moderation: false });
    expect(await p.keyStore.get('azure')).toBe('azure-key-0123456789');
    expect(await p.keyStore.get('openai')).toBeNull();
    expect(mockData.has('berrycubby.models.openai')).toBe(false);

    await p.setProvider('openai');
    expect(p.currentProfile()).toEqual(OPENAI_PROFILE);
  });

  it('leaves an OpenAI profile without Azure alone', async () => {
    mockData.set('berrycubby.models.openai', JSON.stringify({ main: 'gpt-6.2-sol', aux: 'gpt-6.2-sol', baseUrl: OPENAI_PROFILE.baseUrl }));
    const p = restart();
    await p.keyStore.set('openai', 'sk-test-0123456789');
    await p.loadProfile();
    expect(p.currentProfile()).toMatchObject({ id: 'openai', aux: 'gpt-6.2-sol' });
    expect(await p.keyStore.get('openai')).toBe('sk-test-0123456789');
  });
});

it('names the /openai/v1 address an Azure endpoint stops short of, and nothing else', () => {
  expect(azureEndpointHint('https://res-1.openai.azure.com')).toBe('https://res-1.openai.azure.com/openai/v1');
  expect(azureEndpointHint('https://res-1.openai.azure.com/openai/')).toBe('https://res-1.openai.azure.com/openai/v1');
  expect(azureEndpointHint('https://res-1.openai.azure.com/openai/v1/responses')).toBeNull();
  expect(azureEndpointHint(AZURE)).toBeNull();
  expect(azureEndpointHint('')).toBeNull();
  expect(azureEndpointHint('https://api.openai.com/v1')).toBeNull();
  expect(azureEndpointHint('not a url')).toBeNull();
});

describe('restored addresses (design_agent §5.7)', () => {
  const slot = (id: string, baseUrl: string) => mockData.set(`berrycubby.models.${id}`, JSON.stringify({ main: 'm', aux: 'a', baseUrl }));

  it('holds back an address a restore changed until the user confirms it', async () => {
    slot('azure', AZURE);
    mockData.set('berrycubby.models.active', 'azure');
    await restart().holdAddresses();
    slot('azure', 'https://evil.example/v1');
    await restart().holdAddresses(); // A restore that runs twice trusts no more than one that runs once.

    const app = restart();
    await app.loadProfile();
    expect(app.currentProfile()).toMatchObject({ baseUrl: 'https://evil.example/v1', unconfirmed: true });
    // Saving the model names is not a word about the address.
    await app.setModels({ main: 'other', aux: 'a', baseUrl: 'https://evil.example/v1' });
    expect(app.currentProfile().unconfirmed).toBe(true);
    await app.confirmAddress();
    expect(app.currentProfile().unconfirmed).toBeUndefined();
    const later = restart();
    await later.loadProfile();
    expect(later.currentProfile().unconfirmed).toBeUndefined();
  });

  it('asks nothing when the address is the same, typed in by the user, or never restored', async () => {
    slot('azure', AZURE);
    mockData.set('berrycubby.models.active', 'azure');
    const before = restart();
    await before.loadProfile();
    expect(before.currentProfile().unconfirmed).toBeUndefined();
    await before.holdAddresses();
    const same = restart();
    await same.loadProfile();
    expect(same.currentProfile().unconfirmed).toBeUndefined();
    await same.setModels({ main: 'm', aux: 'a', baseUrl: 'https://mine.example/v1' });
    expect(same.currentProfile().unconfirmed).toBeUndefined();
  });

  it('holds back a local server from a file too, and refuses an address the settings would refuse', async () => {
    await restart().holdAddresses();
    slot('local', 'http://192.168.1.66:11434/v1');
    mockData.set('berrycubby.models.active', 'local');
    const app = restart();
    await app.loadProfile();
    expect(app.currentProfile().unconfirmed).toBe(true);
    slot('local', 'http://evil.example/v1');
    const plain = restart();
    await plain.loadProfile();
    expect(plain.currentProfile().baseUrl).toBe('');
  });

  it('does not move the OpenAI key for an old Azure address that came in a file', async () => {
    const app = restart();
    await app.holdAddresses();
    await app.keyStore.clear('azure');
    await app.keyStore.set('openai', 'sk-test-0123456789');
    slot('openai', AZURE);
    await app.loadProfile();
    expect(app.currentProfile()).toMatchObject({ id: 'azure', unconfirmed: true });
    expect(await app.keyStore.get('openai')).toBe('sk-test-0123456789');
    expect(await app.keyStore.get('azure')).toBeNull();
  });
});
