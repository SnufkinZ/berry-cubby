/** The app's checker, over the room history and the app's trial render. */
import { roomHistory } from '../shell/roomHistory';
import { rememberWarnings, trialRender, trialRequest } from '../view/app';
import { measurer } from '../view/measure';
import { variantFor } from '../view/trialRender';
import { createChecker, type CheckRequest, type CheckResult } from './checker';

const MEASURE_WAIT_MS = 5000;

const checker = createChecker({
  head: room => roomHistory.head(room),
  pins: room => roomHistory.pins(room),
  provenance: (room, node) => roomHistory.provenance(room, node),
  pack: async () => (await measurer(MEASURE_WAIT_MS)).context().pack,
  async render({ variant, ...r }) {
    const ctx = (await measurer(MEASURE_WAIT_MS)).context();
    return trialRender.render(trialRequest(ctx, { ...r, variant: variantFor(variant, ctx) }));
  },
});

export async function checkChange(r: CheckRequest): Promise<CheckResult> {
  const result = await checker.check(r);
  if (result.ok && result.document) rememberWarnings(r.room, result.document, result.warnings);
  return result;
}
