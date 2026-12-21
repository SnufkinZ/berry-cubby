/** The app's checker, over the room history and the app's trial render. */
import { logic } from '../shell/engine';
import { roomHistory } from '../shell/roomHistory';
import { rememberWarnings, trialRender, trialRequest } from '../view/app';
import { measurer } from '../view/measure';
import { variantFor } from '../view/trialRender';
import { createCodeTrial } from './codeTrial';
import { createChecker, type CheckRequest, type CheckResult } from './checker';
import { Platform } from 'react-native';

import { blockPt } from '../blocks/grid';
import { WARM_CABIN_SHADER } from '../blocks/packs/warmCabinShader';
import { DEMO } from '../profile/profile';
import type { Render } from '../view/trialRender';
import type { LitContrast } from './layer3';

const MEASURE_WAIT_MS = DEMO ? 60_000 : 5000;

/** The demo's checks gave a result when it was recorded; a slower device must give the same one, not a timeout. */
const DEMO_CHECK_TIMEOUT_MS = 120_000;

/**
 * Her text under the room's light, computed offscreen as the page draws it
 * (block world §7.1). The lighting code needs Skia, which on the web loads
 * with the first block page; until then there is nothing to report.
 */
async function lit(render: Render): Promise<LitContrast[]> {
  if (Platform.OS === 'web' && (globalThis as { CanvasKit?: unknown }).CanvasKit === undefined) return [];
  const { canLight } = await import('../render/blocks/shaderPicture');
  if (!canLight) return [];
  const { checkShaderContrast } = await import('../render/blocks/checkShaderContrast');
  const { pieces, texts } = render.scene(Math.max(1, ...render.boxes.map(b => b.y + b.h)));
  const page = { pieces, texts, w: render.boxes[0].w, h: Math.max(1, ...render.boxes.map(b => b.y + b.h)) };
  return checkShaderContrast(page, render.pack, WARM_CABIN_SHADER, 'authored', blockPt(render.variant.density), render.variant.textScale);
}

/** A phone lays out and lights the pages several times slower than a computer. */
const PHONE_CHECK_TIMEOUT_MS = 60_000;

const checker = createChecker({
  ...(DEMO ? { timeoutMs: DEMO_CHECK_TIMEOUT_MS } : Platform.OS !== 'web' && { timeoutMs: PHONE_CHECK_TIMEOUT_MS }),
  head: room => roomHistory.head(room),
  pins: room => roomHistory.pins(room),
  provenance: (room, node) => roomHistory.provenance(room, node),
  pack: async () => (await measurer(MEASURE_WAIT_MS)).context().pack,
  tryCode: createCodeTrial(r => logic.expand(r), async r => {
    const ctx = (await measurer(MEASURE_WAIT_MS)).context();
    const { instance, sky } = trialRequest(ctx, { ...r, variant: variantFor('current', ctx) });
    return { instance, ...(sky && { sky }) };
  }),
  lit,
  async render({ variant, ...r }) {
    const ctx = (await measurer(MEASURE_WAIT_MS)).context();
    return trialRender.render(trialRequest(ctx, { ...r, variant: variantFor(variant, ctx), tallest: true }));
  },
});

export async function checkChange(r: CheckRequest): Promise<CheckResult> {
  const result = await checker.check(r);
  if (result.ok && result.document) rememberWarnings(r.room, result.document, [...result.warnings, ...result.advice]);
  return result;
}
