import load from './quickjs.mjs';

// Shared by the browser worker and the Node runner. Only opaque monotonic ids leave this owner.
export async function openCore() {
  const mod = await load();
  const create = mod.cwrap('room_create', 'number', ['number','number']);
  const run = mod.cwrap('room_run', 'string', ['number','number','number','number','number','number','number']);
  const free = mod.cwrap('room_destroy', null, ['number']);
  const rooms = new Map();
  const encoder = new TextEncoder();
  let next = 1;
  return function handle({ op, id, turn, limits }) {
    if (op === 'create') {
      const ptr = create(limits.memoryBytes, limits.stackBytes);
      if (!ptr) throw new Error('Could not allocate runtime');
      rooms.set(next, ptr);
      return next++;
    }
    const ptr = rooms.get(id);
    if (op === 'destroy') {
      if (ptr) { rooms.delete(id); free(ptr); }
      return;
    }
    if (op !== 'run' || !ptr) throw new Error('Invalid runtime operation');
    const bytes = encoder.encode(turn);
    const input = mod._malloc(bytes.length + 1);
    if (!input) throw new Error('Could not allocate transfer buffer');
    try {
      mod.HEAPU8.set(bytes, input);
      mod.HEAPU8[input + bytes.length] = 0;
      return run(ptr, input, bytes.length, limits.loadMs, limits.messageMs, limits.effectsBytes, limits.checkpointBytes);
    } finally { mod._room_release_result(ptr); mod._free(input); }
  };
}
