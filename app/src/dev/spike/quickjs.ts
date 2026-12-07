import { limits } from '../../engine/limits';
import { platform } from '../../engine/platform';
import type { Rect } from './workload';

// Equivalent spike-only guest protocol over the same bounded native runtime,
// worker, turn entrypoint and UTF-8 bridge used by rooms.
const guest = `((phase, input, write) => {
  if (phase === 'begin') {
    const { w, h, seq } = input;
    const rows = [];
    const colors = 'EFGHIJKLMNOPQRST';
    for (let y = 0; y < h; y++) {
      let row = '';
      for (let x = 0; x < w; x++) {
        row += y < 3 && x < 20 ? 'YZ'[(seq >> (x >> 1)) & 1]
          : colors[(Math.imul(x + seq, 73) ^ Math.imul(y + seq, 193)) & 15];
      }
      rows.push(row);
    }
    globalThis.update = { seq, cells: rows.join('') };
  } else if (phase === 'finish') {
    globalThis.update.emitted = Date.now();
    write(0, JSON.stringify(globalThis.update));
    write(1, '{}');
    return true;
  }
})`;

export type Update = { ok: true; seq: number; emitted: number; cells: string };

export async function openQuickJs(rect: Rect) {
  const handle = await platform.create(limits);
  async function execute(seq: number, initial = false) {
    const input = { w: rect.w, h: rect.h, seq, ...(initial ? { guest } : {}) };
    const result = JSON.parse(await platform.run(handle, JSON.stringify(input))) as Update | { ok: false; detail: string };
    if (!result.ok) throw new Error(result.detail);
    if (result.cells.length !== rect.w * rect.h || result.seq !== seq) throw new Error('Invalid block patch');
    return result;
  }
  try {
    const first = await execute(0, true);
    return { first, execute, close: () => platform.destroy(handle) };
  } catch (error) {
    platform.destroy(handle);
    throw error;
  }
}
