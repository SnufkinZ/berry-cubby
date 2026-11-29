/**
 * The key-leak scan (design_agent §7, plan_agent W1): drive the client
 * through success, retries and every failure path with a known test key,
 * and check that no record and no error message holds the key or a
 * fragment of it.
 */
import { ManualClock } from '../../foundation/clock';
import { createModelClient, OPENAI_PROFILE } from '../client';
import { redact } from '../redact';
import { toJsonl, type ModelRecord } from '../replay';
import { request } from './fixtures/canonical';
import { collectUntilError, errorBody, fakeTransport, fixture } from './helpers';

const KEY = 'sk-proj-LeakCanary0123456789abcdefXYZ';
const FRAGMENTS = [KEY, KEY.slice(0, 16), KEY.slice(-12), 'LeakCanary'];

describe('key-leak scan', () => {
  it('keeps the key out of records and errors on every path', async () => {
    const records: ModelRecord[] = [];
    const messages: string[] = [];
    const responses = [
      { status: 200, chunks: [fixture('openai-responses', 'text.sse')] },
      errorBody(401, 'invalid_api_key', `Incorrect API key provided: ${KEY}. You can find your API key at …`),
      errorBody(400, 'invalid_value', `Echo: Bearer ${KEY}`),
      new TypeError(`fetch failed (authorization: Bearer ${KEY})`),
      new TypeError(`fetch failed (authorization: Bearer ${KEY})`),
      new TypeError(`fetch failed (authorization: Bearer ${KEY})`),
      new TypeError(`fetch failed (authorization: Bearer ${KEY})`),
      new TypeError(`fetch failed (authorization: Bearer ${KEY})`),
      { status: 200, chunks: [`data: ${JSON.stringify({ type: 'response.failed', response: { error: { code: 'server_error', message: `key ${KEY}` } } })}\n\n`] },
    ];
    const client = createModelClient(OPENAI_PROFILE, {
      getKey: async () => KEY,
      transport: fakeTransport(responses),
      clock: new ManualClock(),
      record: (r) => records.push(r),
      onRetry: (_attempt, _delay, error) => messages.push(error.message),
    });
    for (let i = 0; i < 5; i++) {
      const { error } = await collectUntilError(client.stream(request, new AbortController().signal));
      if (error instanceof Error) messages.push(error.message, String(error.stack ?? ''));
    }
    expect(records).toHaveLength(5);
    const scanned = toJsonl(records) + '\n' + messages.join('\n');
    for (const fragment of FRAGMENTS) expect(scanned).not.toContain(fragment);
  });

  it('redacts masked and foreign key shapes', () => {
    expect(redact('Incorrect API key provided: sk-proj-****abcd.')).toBe('Incorrect API key provided: [key].');
    expect(redact('k=AIzaSyA1234567890abcdefghijklmn')).toBe('k=[key]');
    expect(redact('plain text with no key')).toBe('plain text with no key');
  });
});
