import AsyncStorage from '@react-native-async-storage/async-storage';

import { OPENAI_PROFILE } from '../model/client';
import { azureEndpointHint, currentProfile, normalizeBaseUrl, setModels } from '../profiles';

jest.mock('@react-native-async-storage/async-storage', () => {
  const data = new Map<string, string>();
  return { __esModule: true, default: { getItem: async (k: string) => data.get(k) ?? null, setItem: async (k: string, v: string) => void data.set(k, v) } };
});

const AZURE = 'https://res-1.services.ai.azure.com/openai/v1';

describe('model endpoint (design_agent §4.12)', () => {
  it('takes an Azure endpoint as pasted, with or without /responses', () => {
    expect(normalizeBaseUrl(AZURE + '/responses')).toBe(AZURE);
    expect(normalizeBaseUrl(` ${AZURE}/ `)).toBe(AZURE);
    expect(normalizeBaseUrl('')).toBe(OPENAI_PROFILE.baseUrl);
  });

  it('refuses what is not a plain https URL', () => {
    expect(normalizeBaseUrl('http://example.com/v1')).toBeNull();
    expect(normalizeBaseUrl('not a url')).toBeNull();
    expect(normalizeBaseUrl('https://x.com/v1?key=1')).toBeNull();
  });

  it('saves the endpoint with the models, and empty goes back to OpenAI', async () => {
    expect(await setModels({ main: 'gpt-6.2-sol', aux: 'gpt-6.2-sol', baseUrl: AZURE + '/responses' })).toBe(true);
    expect(currentProfile()).toMatchObject({ baseUrl: AZURE, aux: 'gpt-6.2-sol' });
    expect(JSON.parse((await AsyncStorage.getItem('berrycubby.models.openai'))!)).toMatchObject({ baseUrl: AZURE });
    expect(await setModels({ baseUrl: 'http://bad' })).toBe(false);
    expect(currentProfile().baseUrl).toBe(AZURE);
    await setModels({ baseUrl: '' });
    expect(currentProfile().baseUrl).toBe(OPENAI_PROFILE.baseUrl);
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
