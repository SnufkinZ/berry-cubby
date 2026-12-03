/** OpenAI's moderation endpoint, for the crisis floor (design_agent §5.8). */
import type { Clock } from '../foundation/clock';
import type { ModelProfile } from '../model/client';
import { readAll, type Transport } from '../model/transport';

/** Whether the text is flagged for self-harm; null when the check could not be made. */
export type Moderate = (text: string) => Promise<boolean | null>;

const TRIES = 3;

export function openAiModeration(o: { profile: () => ModelProfile; getKey: () => Promise<string | null>; transport: Transport; clock: Clock }): Moderate {
  return async (text) => {
    const { adapter, baseUrl } = o.profile();
    if (adapter !== 'openai-responses') return null;
    const key = await o.getKey();
    if (!key) return null;
    for (let i = 0; i < TRIES; i++) {
      if (i) await o.clock.sleep(1000 * 2 ** i);
      try {
        const res = await o.transport.post(
          `${baseUrl.replace(/\/+$/, '')}/moderations`,
          { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
          JSON.stringify({ model: 'omni-moderation-latest', input: text }),
          new AbortController().signal,
        );
        const body = await readAll(res.body, 65_536);
        if (res.status >= 200 && res.status < 300) {
          const { results } = JSON.parse(body) as { results: { categories: Record<string, boolean> }[] };
          return results.some((r) => Object.entries(r.categories).some(([name, on]) => on && name.startsWith('self-harm')));
        }
        if (res.status !== 429 && res.status < 500) return null;
      } catch {
        // Tried again; the rules stand meanwhile. The error may hold the key, so it is not logged.
      }
    }
    return null;
  };
}
