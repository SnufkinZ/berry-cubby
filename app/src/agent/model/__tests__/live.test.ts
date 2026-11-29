/**
 * The live check for the verified adapter (design_agent §4.3.2, plan_agent
 * W1): the same connection test the settings button runs. Skipped unless
 * BERRYCUBBY_LIVE=1 and OPENAI_API_KEY are set; the key is read from the
 * environment only and never written anywhere.
 *
 * Optional: BERRYCUBBY_MODEL (default gpt-6.2-sol), BERRYCUBBY_RECORD=<file.jsonl>.
 */
import { writeFileSync } from 'node:fs';
import { systemClock } from '../../foundation/clock';
import { createModelClient, OPENAI_PROFILE } from '../client';
import { testConnection } from '../connectionTest';
import { toJsonl, type ModelRecord } from '../replay';
import { fetchTransport } from '../transport';

const live = process.env.BERRYCUBBY_LIVE === '1' && !!process.env.OPENAI_API_KEY;

(live ? describe : describe.skip)('openai-responses live', () => {
  it('streams a tool call, then a text reply after the tool output', async () => {
    const records: ModelRecord[] = [];
    const client = createModelClient(OPENAI_PROFILE, {
      getKey: async () => process.env.OPENAI_API_KEY ?? null,
      transport: fetchTransport(fetch as never),
      clock: systemClock,
      record: (r) => records.push(r),
    });
    const result = await testConnection(client, process.env.BERRYCUBBY_MODEL ?? OPENAI_PROFILE.main, systemClock);
    if (process.env.BERRYCUBBY_RECORD) writeFileSync(process.env.BERRYCUBBY_RECORD, toJsonl(records));
    console.log(JSON.stringify(result));
    expect(result).toMatchObject({ ok: true });
    expect(result.ok && result.reply).toMatch(/9:41/);
    expect(toJsonl(records)).not.toContain(process.env.OPENAI_API_KEY!);
  }, 120_000);
});

if (!live) it('live check skipped (set BERRYCUBBY_LIVE=1 and OPENAI_API_KEY)', () => {});
