/** The app's one engine host: rooms on screen and her trial renders share it (design_isolated_engine §4.3). */
import { createEngine } from '../engine/host/layer';
import { platform } from '../engine/platform';
import { deviceStore } from '../data/sqlite';
import { ROOM_PACKAGES } from './config';
import { SCRIPTS_ON } from '../agent/tools/scriptSwitch';
import { herBlueprint, isHerScript, roomSource } from './roomHistory';
import { musicFeed } from '../music/music';

const engine = createEngine(platform, ROOM_PACKAGES, { enabled: () => true, resolve: herBlueprint }, deviceStore, roomSource, undefined, musicFeed);

export const logic: typeof engine = {
  open: (room, props) => engine.open(room, props),
  async expand(r) {
    if (!SCRIPTS_ON && isHerScript(r.pkg.id, r.pkg.script)) return { ok: false, reason: 'error', detail: 'Her scripts are off on this device' };
    return engine.expand(r);
  },
  async prepare(r) {
    if (!SCRIPTS_ON && isHerScript(r.pkg.id, r.pkg.script)) return { ok: false, reason: 'error', detail: 'Her scripts are off on this device' };
    return engine.prepare(r);
  },
  idle: () => engine.idle!(),
  concerns: (room, types) => engine.concerns!(room, types),
  settle: (script) => (SCRIPTS_ON ? engine.settle(script) : Promise.resolve({ ok: false as const, detail: 'Her scripts are off on this device' })),
};
