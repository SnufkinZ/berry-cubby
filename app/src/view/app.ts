/**
 * The app's trial render and her view (docs/design_her_view.md §4.2, §4.3),
 * over the shared engine, the room history and the record store.
 */
import { blockPt } from '../blocks/grid';
import { WARM_CABIN_SHADER } from '../blocks/packs/warmCabinShader';
import { skyAt } from '../blocks/shaderBuffers';
import { skyClock } from '../blocks/skyClock';
import { coveredBlocks } from '../shell/chromeGeometry';
import { WORLD } from '../shell/config';
import { pageUsesSky } from '../template/skyBindings';
import { deviceStore } from '../data/sqlite';
import { roomHistory } from '../shell/roomHistory';
import { logic } from '../shell/engine';
import { packageFromDocument } from '../history/packages';
import { measurer } from './measure';
import { RenderCache } from './renderCache';
import { createTrialRender, variantFor, type Render } from './trialRender';
import { createHerView } from './herView';
import type { Row } from '../protocol/persistence';

/** How long a render waits for the measure host (the app may be returning from the background). */
const MEASURE_WAIT_MS = 5000;

export const trialRender = createTrialRender({
  expand: r => logic.expand(r),
  measurer: () => measurer(MEASURE_WAIT_MS),
  readArt: hash => { try { return roomHistory.readArt(hash); } catch { return undefined; } },
});
export const renderCache = new RenderCache();

/** The head's page in the `current` variant, through the cache. */
export async function renderHead(r: { room: string; page: string; version: number; document: Parameters<typeof packageFromDocument>[1] }): Promise<Render> {
  const ctx = (await measurer(MEASURE_WAIT_MS)).context();
  const variant = variantFor('current', ctx);
  const onBase = WORLD.dock.includes(r.room) && r.document.pages[0]?.name === r.page;
  const chrome = r.document.blocks ? coveredBlocks(ctx.safe.top, ctx.safe.bottom, onBase, 0, blockPt(ctx.density)) : undefined;
  const instance = { page: r.page, params: {}, ...(chrome && { chrome }) };
  const tree = r.document.pages.find(p => p.name === r.page)?.tree;
  const hour = skyClock.read();
  const sky = r.document.blocks && tree && pageUsesSky(tree) ? { hour, daylight: skyAt(WARM_CABIN_SHADER, hour).daylight } : undefined;
  return renderCache.through({ room: r.room, version: r.version, instance, sky, variant },
    () => deviceStore.revisionKey(r.room),
    () => trialRender.render({ room: r.room, instance, document: r.document, variant, sky }));
}

export const herView = createHerView({
  head: room => roomHistory.head(room),
  history: room => roomHistory.history(room),
  provenance: (room, node) => roomHistory.provenance(room, node),
  pins: room => roomHistory.pins(room),
  render: renderHead,
  records: (room, document, type) => {
    const found = deviceStore.query(packageFromDocument(room, document), { type, limit: 5 });
    return found && 'items' in found && Array.isArray(found.items) ? found as { total: number; items: Row[] } : { total: 0, items: [] };
  },
});

// Development only: lets the measure-parity acceptance read trial renders in the browser.
if (__DEV__) Object.assign(globalThis, { __herView: { herView, renderHead, trialRender, renderCache, roomHistory } });
