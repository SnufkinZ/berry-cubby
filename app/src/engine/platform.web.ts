import { limits } from './limits';
import type { EngineCore } from './types';

type Pending = { resolve: (value: any) => void; reject: (reason: Error) => void; timer: ReturnType<typeof setTimeout> };
const pending = new Map<number, Pending>();
const listeners = new Set<() => void>();
let worker: Worker | undefined;
let ready = false;
let next = 1;
function lost(current: Worker, wasReady: boolean) {
  if (current !== worker) return;
  worker = undefined;
  current.terminate();
  for (const p of pending.values()) {
    clearTimeout(p.timer);
    p.reject(new Error('engine worker lost'));
  }
  pending.clear();
  if (wasReady) for (const notify of listeners) notify();
}
function request<T>(data: object): Promise<T> {
  return new Promise((resolve, reject) => {
    if (!worker) {
      const base = process.env.EXPO_BASE_URL ?? '';
      const current = new Worker(`${base}/engine/worker.mjs`, { type: 'module', name: 'room-engine' });
      worker = current;
      ready = false;
      current.onerror = () => lost(current, ready);
      current.onmessageerror = () => lost(current, ready);
      current.onmessage = ({ data: reply }) => {
        if (worker !== current) return;
        if (reply.ready) { ready = true; return; }
        if (reply.startupError || reply.fatal) { lost(current, ready); return; }
        const job = pending.get(reply.request);
        pending.delete(reply.request);
        if (job) clearTimeout(job.timer);
        if (reply.error) job?.reject(new Error(reply.error));
        else job?.resolve(reply.value);
      };
    }
    const id = next++;
    // A dedicated Worker can exit silently. No later room can pass a lost request
    // until the host detects this. Leave startup and browser scheduling ample time.
    const owner = worker;
    const timer = setTimeout(() => lost(owner, ready), ready ? 5000 : 30000);
    pending.set(id, { resolve, reject, timer });
    try { worker.postMessage({ ...data, request: id }); }
    catch (e) { clearTimeout(timer); pending.delete(id); reject(e); }
  });
}
export const platform: EngineCore = {
  create: l => request({ op: 'create', limits: l }),
  run: (id, turn) => request({ op: 'run', id, turn, limits }),
  destroy: id => { if (worker) void request({ op: 'destroy', id }).catch(() => {}); },
  onLoss: notify => { listeners.add(notify); return () => { listeners.delete(notify); }; },
};
