/**
 * The app's trial render and her view (docs/design_her_view.md §4.2, §4.3),
 * over the shared engine, the room history and the record store.
 */
import { blockPt } from '../blocks/grid';
import { WARM_CABIN_SHADER } from '../blocks/packs/warmCabinShader';
import { skyAt } from '../blocks/shaderBuffers';
import { skyClock } from '../blocks/skyClock';
import { TALLEST_SAFE, coveredBlocks } from '../shell/chromeGeometry';
import { WORLD } from '../shell/config';
import { pageUsesSky } from '../template/skyBindings';
import { deviceStore } from '../data/sqlite';
import { roomHistory } from '../shell/roomHistory';
import { logic } from '../shell/engine';
import { packageFromDocument } from '../history/packages';
import { measurer } from './measure';
import { RenderCache } from './renderCache';
import { createTrialRender, variantFor, type Render, type TrialRequest, type Variant } from './trialRender';
import { createHerView } from './herView';
import { createLook } from './look';
import type { Row } from '../protocol/persistence';
import { presence } from '../agent/tools/presence';
import type { Params } from '../protocol';
import type { RoomDocument } from '../history/types';
import type { LabelContext } from './measure';
import { findingLine, type Finding } from '../checker/findings';
import { hashObject } from '../history/objects';

/** How long a render waits for the measure host (the app may be returning from the background). */
const MEASURE_WAIT_MS = 5000;

export const trialRender = createTrialRender({
  expand: r => logic.expand(r),
  measurer: () => measurer(MEASURE_WAIT_MS),
  readArt: hash => { try { return roomHistory.readArt(hash); } catch { return undefined; } },
});
export const renderCache = new RenderCache();

/** The trial request the screen's own page would make: its chrome and its sky. */
export function trialRequest(ctx: LabelContext, r: { room: string; page: string; params: Params; document: RoomDocument; variant: Variant; hour?: number; tallest?: true }): TrialRequest {
  const { room, page, params, document, variant } = r;
  const onBase = WORLD.dock.includes(room) && document.pages[0]?.name === page;
  const safe = r.tallest ? { top: Math.max(ctx.safe.top, TALLEST_SAFE.top), bottom: Math.max(ctx.safe.bottom, TALLEST_SAFE.bottom) } : ctx.safe;
  const chrome = document.blocks ? coveredBlocks(safe.top, safe.bottom, onBase, 0, blockPt(variant.density)) : undefined;
  const tree = document.pages.find(p => p.name === page)?.tree;
  const hour = r.hour ?? skyClock.read();
  const sky = document.blocks && tree && pageUsesSky(tree) ? { hour, daylight: skyAt(WARM_CABIN_SHADER, hour).daylight } : undefined;
  return { room, document, variant, instance: { page, params, ...(chrome && { chrome }) }, ...(sky && { sky }) };
}

/** The warnings of the last passing checks, by room and document: a draft's check must not hide the head's. */
const lastChecks = new Map<string, Finding[]>();
const LAST_CHECKS = 8;
export function rememberWarnings(room: string, document: RoomDocument, warnings: Finding[]) {
  const key = room + hashObject(document);
  lastChecks.delete(key);
  lastChecks.set(key, warnings);
  if (lastChecks.size > LAST_CHECKS) lastChecks.delete(lastChecks.keys().next().value!);
}

/** The head's page in the `current` variant, through the cache. */
export async function renderHead(r: { room: string; page: string; version: number; document: Parameters<typeof packageFromDocument>[1]; draft?: true }): Promise<Render> {
  const ctx = (await measurer(MEASURE_WAIT_MS)).context();
  const variant = variantFor('current', ctx);
  const here = presence.here();
  const params = here?.room === r.room && here.page === r.page ? here.params : {};
  const request = trialRequest(ctx, { room: r.room, page: r.page, params, document: r.document, variant });
  // A draft shares its base's version, so it stays out of the cache.
  if (r.draft) return trialRender.render(request);
  return renderCache.through({ room: r.room, version: r.version, instance: request.instance, sky: request.sky, variant },
    () => deviceStore.revisionKey(r.room),
    () => trialRender.render(request));
}

export const herView = createHerView({
  head: room => roomHistory.head(room),
  history: room => roomHistory.history(room),
  provenance: (room, node) => roomHistory.provenance(room, node),
  pins: room => roomHistory.pins(room),
  render: renderHead,
  body: room => presence.body(room),
  warnings: (room, document) => (lastChecks.get(room + hashObject(document)) ?? []).map(findingLine),
  records: (room, document, type) => {
    const found = deviceStore.query(packageFromDocument(room, document), { type, limit: 5 });
    return found && 'items' in found && Array.isArray(found.items) ? found as { total: number; items: Row[] } : { total: 0, items: [] };
  },
});

export const look = createLook({
  head: room => roomHistory.head(room),
  context: async () => (await measurer(MEASURE_WAIT_MS)).context(),
  hour: () => skyClock.read(),
  async steps(r, acts) {
    const ctx = (await measurer(MEASURE_WAIT_MS)).context();
    const here = presence.here();
    const params = here?.room === r.room && here.page === r.page ? here.params : {};
    return trialRender.steps(trialRequest(ctx, { ...r, params, variant: variantFor('current', ctx) }), acts);
  },
  // The drawing code needs Skia, which a page without blocks never loads.
  draw: async r => (await import('../render/blocks/pagePicture')).drawPicture(r),
});

// Development only: lets the measure-parity acceptance read trial renders in the browser.
if (__DEV__) Object.assign(globalThis, { __herView: { herView, look, renderHead, trialRender, renderCache, roomHistory } });
