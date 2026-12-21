import { ManualClock } from '../../foundation/clock';
import { createModelClient, PROFILES } from '../client';
import { request } from './fixtures/canonical';
import { collectUntilError } from './helpers';

/** Each connection is accepted, says `words`, and is given up as silent 120 s after the request (transport.ts). */
const silent = (clock: ManualClock, words: string[], calls: number[]) => ({
  async post() {
    calls.push(clock.now());
    clock.advance(5000);
    return {
      status: 200,
      headers: new Headers(),
      body: (async function* () {
        yield* words;
        clock.advance(115_000);
        throw new Error('The connection was silent');
      })(),
    };
  },
});

it.each([[[]], [[': accepted\n\n']]])('does not try a provider again that accepted the request and then said nothing (%j)', async (words) => {
  const clock = new ManualClock();
  const from = clock.now();
  const calls: number[] = [];
  const client = createModelClient(PROFILES[0], { getKey: async () => 'k', transport: silent(clock, words, calls), clock });
  const { error } = await collectUntilError(client.stream(request, new AbortController().signal));
  expect(error).toMatchObject({ kind: 'network' });
  expect(calls).toHaveLength(1);
  expect(clock.now() - from).toBe(120_000);
});
