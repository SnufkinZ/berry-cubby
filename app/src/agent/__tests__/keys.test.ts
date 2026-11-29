import { createKeyStore, keyHint, memoryBackend } from '../keys';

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
