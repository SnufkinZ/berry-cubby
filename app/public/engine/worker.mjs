import { openCore } from './runtime.mjs';
const ready = openCore();
ready.then(() => self.postMessage({ ready: true }),
  error => self.postMessage({ startupError: String(error) }));
self.onmessage = async ({ data }) => {
  try {
    const handle = await ready;
    self.postMessage({ request: data.request, value: handle(data) });
  } catch (error) {
    self.postMessage({ request: data.request, error: String(error), fatal: error instanceof WebAssembly.RuntimeError });
  }
};
