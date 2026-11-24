import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

it('patches the reviewed worker once and stops installation on an unreviewed version or source', () => {
  const dir = mkdtempSync(join(tmpdir(),'sqlite-postinstall-'));
  const pkg = join(dir,'node_modules','expo-sqlite');
  const file = join(pkg,'web','WorkerChannel.ts');
  const script = join(dir,'patch-sqlite-web.mjs');
  const run = () => spawnSync(process.execPath,[script],{encoding:'utf8'});
  try {
    mkdirSync(join(pkg,'web'),{recursive:true});
    copyFileSync(join(__dirname,'patch-sqlite-web.mjs'),script);
    writeFileSync(join(pkg,'package.json'),JSON.stringify({version:'58.0.18'}));
    writeFileSync(file,[
      'let messageId = 0;', '  const lockBuffer = new SharedArrayBuffer(4);',
      '  const resultBuffer = new SharedArrayBuffer(1024 * 1024);', '  const resultJson = new TextDecoder()',
    ].join('\r\n'));
    expect(run().status).toBe(0);
    const patched = readFileSync(file,'utf8');
    expect(patched).toContain('idleSyncBuffers = { lockBuffer, resultBuffer }');
    expect(run().status).toBe(0);
    expect(readFileSync(file,'utf8')).toBe(patched);
    writeFileSync(file,'changed upstream');
    expect(run().stderr).toContain('Unexpected expo-sqlite worker source');
    expect(readFileSync(file,'utf8')).toBe('changed upstream');
    writeFileSync(join(pkg,'package.json'),JSON.stringify({version:'58.0.19'}));
    const unsupported = run();
    expect(unsupported.status).toBe(1);
    expect(unsupported.stderr).toContain('Unreviewed expo-sqlite 58.0.19');
    expect(readFileSync(file,'utf8')).toBe('changed upstream');
  } finally { rmSync(dir,{recursive:true,force:true}); }
});
