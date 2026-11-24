/** SDK 58.0.18 allocates a 1 MiB SharedArrayBuffer for every synchronous SQL worker
 * call. Busy Chrome sessions exhaust shared backing stores before GC reclaims them.
 * Reuse the response buffer only after its worker acknowledges the previous call.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
const require = createRequire(import.meta.url);
const pkg = require.resolve('expo-sqlite/package.json');
const { version } = JSON.parse(readFileSync(pkg, 'utf8'));
if (version !== '58.0.18') {
  throw new Error('Unreviewed expo-sqlite ' + version + ' (expected 58.0.18). Review web/WorkerChannel.ts and rerun the Chrome --today --bulk acceptance test before updating or removing the patch.');
}
const file = join(dirname(pkg), 'web', 'WorkerChannel.ts');
const source = readFileSync(file, 'utf8');
const declaration = 'let idleSyncBuffers: { lockBuffer: SharedArrayBuffer; resultBuffer: SharedArrayBuffer } | undefined;';
if (!source.includes(declaration)) {
  const edits = [
    ['let messageId = 0;', declaration + '\nlet messageId = 0;'],
    ['const lockBuffer = new SharedArrayBuffer(4);', `const { lockBuffer, resultBuffer } = idleSyncBuffers ?? {
  lockBuffer: new SharedArrayBuffer(4), resultBuffer: new SharedArrayBuffer(1024 * 1024)
};
idleSyncBuffers = undefined;`],
    ['  const resultBuffer = new SharedArrayBuffer(1024 * 1024);\n', ''],
    ['  const resultJson = new TextDecoder()', '  idleSyncBuffers = { lockBuffer, resultBuffer };\n  const resultJson = new TextDecoder()'],
  ];
  let patched = source.replaceAll('\r\n', '\n');
  for (const [before, after] of edits) {
    if (patched.split(before).length !== 2) throw new Error('Unexpected expo-sqlite worker source: ' + before);
    patched = patched.replace(before, after);
  }
  writeFileSync(file, patched);
}
