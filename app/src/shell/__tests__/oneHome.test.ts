import { createOneHome, type Window } from '../oneHome';

/** One browser: a lock with a queue, and tabs that hear each other. */
function browser() {
  type Ask = { work: (lock: unknown) => unknown; signal?: AbortSignal; tab: number };
  let holder: Ask | null = null;
  let queue: Ask[] = [];
  const tabs = new Map<number, { onmessage: ((e: { data: string }) => void) | null }>();
  const reloads: number[] = [];
  const next = () => {
    if (holder || !queue.length) return;
    holder = queue.shift()!;
    holder.work({});
  };
  const close = (tab: number) => {
    tabs.delete(tab);
    queue = queue.filter((a) => a.tab !== tab);
    if (holder?.tab === tab) holder = null;
    next();
  };
  const open = (tab: number): Window => ({
    locks: {
      request: async (_name, options, work) => {
        const ask = { work, signal: options.signal, tab };
        if (options.ifAvailable) {
          if (holder || queue.length) return work(null);
          holder = ask;
          return work({});
        }
        queue.push(ask);
        options.signal?.addEventListener('abort', () => { queue = queue.filter((a) => a !== ask); });
        next();
      },
    },
    channel: () => {
      const c = { onmessage: null as ((e: { data: string }) => void) | null, postMessage: (data: string) => tabs.forEach((other, id) => id !== tab && other.onmessage?.({ data })) };
      tabs.set(tab, c);
      return c;
    },
    reload: () => { reloads.push(tab); close(tab); },
  });
  return { open, close, reloads };
}
const settle = () => new Promise((done) => setTimeout(done, 0));

test('the first tab is her home; the others wait, and take over when it closes', async () => {
  const b = browser();
  const [one, two] = [1, 2].map((n) => createOneHome(b.open(n), async () => {}));
  one.start();
  two.start();
  await settle();
  expect([one.state(), two.state()]).toEqual(['here', 'elsewhere']);
  b.close(1);
  expect(two.state()).toBe('here');
  expect(two.takeCalled()).toBe(false);
});

test('she finishes what she does, then comes to the tab that called, not to one that waited longer', async () => {
  const b = browser();
  let done!: () => void;
  const homes = [
    createOneHome(b.open(1), () => new Promise((resolve) => { done = resolve; })),
    createOneHome(b.open(2), async () => {}),
    createOneHome(b.open(3), async () => {}),
  ];
  for (const h of homes) {
    h.start();
    await settle();
  }
  homes[2].call();
  await settle();
  expect(homes.map((h) => h.state())).toEqual(['here', 'elsewhere', 'coming']);
  done();
  await settle();
  expect(b.reloads).toEqual([1]);
  expect(homes.slice(1).map((h) => h.state())).toEqual(['elsewhere', 'here']);
  expect([homes[2].takeCalled(), homes[2].takeCalled()]).toEqual([true, false]);
});

test('without locks the app runs', () => {
  expect(createOneHome({ reload: () => {} }, async () => {}).state()).toBe('here');
});
