import type { Price } from './trace';

/**
 * Standard prices, dollars per million tokens, from
 * developers.openai.com/api/docs/pricing on 2026-12-03 (short context).
 * Writing the cache costs more and is not counted, so an estimate may be low.
 */
export const PRICES: Record<string, Price> = {
  'gpt-6.2-sol': { input: 2, cached: 0.1, output: 10 },
  'gpt-6.1-terra': { input: 1, cached: 0.05, output: 5 },
};
