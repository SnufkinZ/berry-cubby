import { Worker } from 'node:worker_threads';
import { resolve } from 'node:path';
import { limits } from '../limits';
import type { EngineCore } from '../types';

export function wasmCore() {
  const worker = new Worker(resolve(__dirname, '../../../scripts/engine-test-worker.mjs'));
  const pending = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>();
  let seq = 0;
  worker.on('message', reply => {
    const p = pending.get(reply.seq);
    pending.delete(reply.seq);
    if (reply.error) p?.reject(new Error(reply.error)); else p?.resolve(reply.result);
  });
  worker.on('error', err => { pending.forEach(p => p.reject(err)); pending.clear(); });
  function call<T>(request: object): Promise<T> {
    return new Promise((yes, reject) => {
      const id = ++seq;
      pending.set(id, { resolve: v => yes(v as T), reject });
      worker.postMessage({ ...request, seq: id });
    });
  }
  const core: EngineCore = {
    create: l => call({ op: 'create', limits: l }),
    run: (id, turn) => call({ op: 'run', limits, id, turn }),
    destroy: id => { void call({ op: 'destroy', id }); },
  };
  return { core, close: () => worker.terminate() };
}
