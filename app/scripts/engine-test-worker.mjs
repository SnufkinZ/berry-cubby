// Node test transport for the same WebAssembly artifact the browser worker loads.
import { parentPort } from 'node:worker_threads';
import { openCore } from '../public/engine/runtime.mjs';
const run = await openCore();
parentPort.on('message', request => {
  try { parentPort.postMessage({ seq: request.seq, result: run(request) }); }
  catch (error) { parentPort.postMessage({ seq: request.seq, error: String(error) }); }
});
