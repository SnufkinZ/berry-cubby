import { ManualClock } from '../../foundation/clock';
import { seededRandom } from '../../foundation/random';
import { memoryFiles } from '../../log/files';
import { SessionLog } from '../../log/sessionLog';
import { CHARACTERS } from '../../prompts';
import { AgentMind } from '../../runner/agentMind';
import { createModelClient, PROFILES } from '../client';
import { fetchTransport } from '../transport';

const TEXT = '🉑 ok 👩‍👩‍👧 ❤️ (๑•̀ㅂ•́)و';

it('carries emoji whole both ways and through a restart, even when the network cuts every character apart', async () => {
  const chunks = [{ choices: [{ delta: { content: TEXT } }] }, { choices: [{ delta: {}, finish_reason: 'stop' }] }];
  const bytes = new TextEncoder().encode(chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n');
  let sent = '';
  const transport = fetchTransport(async (_url, init) => {
    sent = init.body;
    let i = 0;
    const read = async () => (i < bytes.length ? { done: false, value: bytes.slice(i, ++i) } : { done: true });
    return { status: 200, headers: new Headers(), text: async () => '', body: { getReader: () => ({ read, releaseLock() {} }) } as unknown as ReadableStream<Uint8Array> };
  });
  const clock = new ManualClock();
  const files = memoryFiles();
  const profile = { ...PROFILES.find((p) => p.id === 'deepseek')!, main: 'm', aux: 'm' };
  const open = () => new AgentMind({
    client: createModelClient(profile, { getKey: async () => 'k', transport, clock }),
    profile, character: CHARACTERS[0], log: new SessionLog(files, 'agent/juni', clock), clock, random: seededRandom(1), hasKey: async () => true,
  });
  const mind = open();
  const done = new Promise<void>((resolve) => mind.subscribe((e) => { if (e.kind === 'turn-end') resolve(); }));
  mind.perceive({ kind: 'message', id: 'u1', text: TEXT, at: new Date(clock.now()).toISOString(), context: { room: 'today', page: 'main' } });
  await done;
  expect(sent).toContain(TEXT);
  expect((await open().messages()).map((m) => ('text' in m ? m.text : ''))).toEqual([TEXT, TEXT]);
});
