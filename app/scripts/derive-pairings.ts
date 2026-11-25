/**
 * Prints every text pairing that passes the pack gate, as a TEXT_ON table.
 *   node scripts/derive-pairings.ts > pairs.tmp && mv pairs.tmp src/blocks/packs/warmCabinText.ts
 * (Through a temp file: the pack imports the table being replaced.)
 * The printed table is pack data: review it before committing.
 */
import { derivePairings } from '../src/blocks/gate.ts';
import { WARM_CABIN } from '../src/blocks/packs/warmCabin.ts';

const table = derivePairings(WARM_CABIN);
const lines = Object.entries(table).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)},`);
console.log(
  [
    '// Text pairings for Warm Cabin v0, derived by scripts/derive-pairings.ts from the pack gate.',
    '// A type id is the default for its colours; a full BlockRef overrides it.',
    'export const TEXT_ON: Record<string, string[]> = {',
    ...lines,
    '};',
  ].join('\n'),
);
