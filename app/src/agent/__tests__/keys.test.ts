import { createKeyStore, keyHint, memoryBackend, tabBackend } from '../keys';

describe('key store', () => {
  it('saves, trims, reads and clears per profile, notifying listeners', async () => {
    const store = createKeyStore(memoryBackend(), false);
    const seen: number[] = [];
    store.subscribe(() => seen.push(seen.length));
    await store.set('openai', '  sk-test-abcdef123456  ');
    expect(await store.get('openai')).toBe('sk-test-abcdef123456');
    expect(await store.get('other')).toBeNull();
    await store.clear('openai');
    expect(await store.get('openai')).toBeNull();
    expect(seen).toHaveLength(2);
  });

  it('refuses an empty key', async () => {
    await expect(createKeyStore(memoryBackend(), false).set('openai', '   ')).rejects.toThrow();
  });

  it('hints only the last four characters of a real key', () => {
    expect(keyHint('sk-test-abcdef123456')).toBe('3456');
    expect(keyHint('short')).toBe('');
  });
});

it('the tab keeps the key over a reload, and removing it leaves nothing', async () => {
  const kept = new Map<string, string>();
  const storage = {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  };
  await createKeyStore(tabBackend(storage), false).set('openai', 'sk-one');
  const reloaded = createKeyStore(tabBackend(storage), false);
  expect(await reloaded.get('openai')).toBe('sk-one');
  await reloaded.clear('openai');
  expect(await reloaded.get('openai')).toBeNull();
  expect(kept.size).toBe(0);
});

it('a tab without storage keeps the key in memory', async () => {
  const fail = () => { throw new Error('blocked'); };
  const store = createKeyStore(tabBackend({ getItem: fail, setItem: fail, removeItem: fail }), false);
  await store.set('openai', 'sk-one');
  expect(await store.get('openai')).toBe('sk-one');
});
