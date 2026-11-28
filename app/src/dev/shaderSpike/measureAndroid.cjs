/* From app/: node src/dev/shaderSpike/measureAndroid.cjs SERIAL NAME
 * Start the development client on /dev first. Reuses the currently open emulator. */
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const [serial, name] = process.argv.slice(2);
if (!serial || !/^[a-z0-9-]+$/.test(name || '')) throw Error('Supply the device serial and output label');
const sdk = process.env.ANDROID_HOME || path.join(require('node:os').homedir(), 'AppData/Local/Android/Sdk');
const exe = path.join(sdk, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb');
const out = path.resolve('../local_notes/pixel_test/shader-spike');
const adb = (...args) => execFileSync(exe, ['-s', serial, ...args], { windowsHide: true, maxBuffer: 32e6 });
const shell = (...args) => adb('shell', ...args).toString();
const sleep = ms => new Promise(r => setTimeout(r, ms));
function nodes() {
  let ok = false;
  for (let attempt = 0; attempt < 4 && !ok; attempt++)
    ok = shell('uiautomator', 'dump', '/sdcard/window_shader.xml').includes('dumped to');
  if (!ok) throw Error('Android did not return a fresh accessibility tree');
  return [...shell('cat', '/sdcard/window_shader.xml').matchAll(/<node\s+([^>]+)>/g)].map(m =>
    Object.fromEntries([...m[1].matchAll(/([\w-]+)="([^"]*)"/g)].map(([, key, value]) => [key, value])));
}
const bounds = n => n.bounds.match(/\d+/g).map(Number);
function tap(n, fx = 0.5, fy = 0.5) {
  if (!n) throw Error('Control missing');
  const [x, y, r, b] = bounds(n); shell('input', 'tap', String(Math.round(x + (r - x) * fx)), String(Math.round(y + (b - y) * fy)));
}
const desc = (arr, s) => arr.find(n => n['content-desc'] === s);
const capture = file => fs.writeFileSync(path.join(out, name + '-' + file + '.png'), adb('exec-out', 'screencap', '-p'));
(async () => {
  let ui = nodes();
  if (!ui.some(n => n['resource-id'] === 'spike-scene')) { tap(desc(ui, 'Shader')); await sleep(1200); ui = nodes() }
  const scene = ui.find(n => n['resource-id'] === 'spike-scene');
  if (!scene) throw Error('No scene: ' + ui.map(n => n.text || n['content-desc']).filter(Boolean).join(' / '));
  const latest = n => desc(ui, n);
  if (process.argv.includes('--drag-check')) {
    const { PNG } = require('pngjs');
    const [left, top, right, bottom] = bounds(scene);
    const point = (x, y) => [Math.round(left + (x + 0.5) * (right - left) / 106),
      Math.round(top + (y + 0.5) * (bottom - top) / 96)];
    const from = point(52,12), to = point(72,48);
    const sample = () => {
      const image = PNG.sync.read(adb('exec-out','screencap','-p'));
      const i = 4 * (to[1] * image.width + to[0]);
      return Array.from(image.data.subarray(i, i + 3));
    };
    const checks = [];
    for (const mode of ['Continuous', 'Per block', 'Per block, stepped']) {
      tap(latest(mode));
      await sleep(600);
      shell('input', 'tap', ...from.map(String));
      await sleep(300);
      const before = sample();
      shell('input', 'swipe', ...from.map(String), ...to.map(String), '700');
      await sleep(450);
      let after = sample();
      for (let i = 0; i < 4 && after[0] + after[1] < before[0] + before[1] + 20; i++) { await sleep(250); after = sample(); }
      if (after[0] + after[1] < before[0] + before[1] + 20) throw Error('Unverified drag in ' + mode + ': ' + JSON.stringify({from,to,before,after}));
      checks.push({ mode, before, after });
      shell('input', 'swipe', ...to.map(String), ...from.map(String), '350');
      await sleep(450);
    }
    fs.writeFileSync(path.join(out, name + '.json'), JSON.stringify(checks, null, 2));
    console.log('Verified three device swipes on ' + serial);
    return;
  }
  // Recover widget coordinates from the device's accessibility tree on each run.
  const all = shell('dumpsys', 'SurfaceFlinger', '--list');
  const layers = [...all.matchAll(/\{([^{}\r\n]+ SurfaceView\[com\.anonymous\.berrycubby[^\]]+\]\(BLAST\)#\d+)/g)].map(m => m[1]).reverse();
  const times = layer => shell('dumpsys', 'SurfaceFlinger', '--latency', "'" + layer + "'").trim().split(/\r?\n/).slice(1)
    .map(line => Number(line.trim().split(/\s+/)[1])).filter(t => t > 0 && t < 9e18); const layer = layers.find(l => times(l).length);
  if (!layer) throw Error('No presented activity layer: ' + layers);
  const data = {
    serial, avd: adb('emu', 'avd', 'name').toString().split(/\r?\n/)[0].trim(), layer, scene: bounds(scene),
    gpu: shell('dumpsys', 'SurfaceFlinger').split(/\r?\n/).find(s => s.startsWith('GLES:')), scenes: []
  };
  const repeat = process.argv.includes('--reverse');
  const lightModes = process.argv.includes('--light-modes');
  if (!repeat && !lightModes) capture('evening');
  const modes = lightModes ? ['Continuous', 'Per block', 'Per block, stepped'] : ['All', 'Shadows', 'Water', 'Shafts', 'Bloom', 'Half resolution'];
  for (const mode of repeat ? modes.reverse() : modes) {
    const node = latest(mode);
    if (mode !== 'All') tap(node);
    await sleep(1100);
    if (lightModes) {
      const active = desc(nodes(), mode);
      if (!active || active.selected !== 'true') throw Error('Light mode not selected: ' + mode);
      if (!repeat) capture(['continuous', 'block', 'stepped'][modes.indexOf(mode)]);
      await sleep(1200);
    }
    const start = Math.max(...times(layer)), ts = new Set();
    for (let i = 0; i < 5; i++) { await sleep(1000); for (const t of times(layer)) if (t > start) ts.add(t) }
    const sorted = [...ts].sort((a, b) => a - b);
    if (sorted.length < 2) throw Error('No fresh presents on ' + layer);
    const fps = (sorted.length - 1) * 1e9 / (sorted.at(-1) - sorted[0]);
    data.scenes.push({ mode, fps, frames: sorted.length, spanMs: (sorted.at(-1) - sorted[0]) / 1e6 }); console.log(mode, fps);
    if (!lightModes && mode !== 'All') tap(node);
  }
  if (repeat || lightModes) { fs.writeFileSync(path.join(out, name + '.json'), JSON.stringify(data, null, 2)); return; }
  const slider = ui.find(n => n['content-desc'] === 'Time of day');
  tap(slider, 0.995); await sleep(500); capture('night');
  const [x, y, r, b] = bounds(scene);
  const px = block => String(Math.round(x + (r - x) * block / 106));
  const py = block => String(Math.round(y + (b - y) * block / 96));
  tap(latest('Time next drag')); await sleep(450);
  shell('input', 'swipe', px(52), py(12), px(67), py(46), '350'); await sleep(500); capture('moved');
  tap(slider, 0.67); await sleep(400);
  tap(latest('Measure lamp move')); await sleep(6000);
  const log = adb('logcat', '-d', '-t', '6000', 'ReactNativeJS:I', '*:S').toString();
  const drags = [...log.matchAll(/SPIKE_DRAG (\{[^\n]+?\})/g)]; if (drags.length) data.drag = JSON.parse(drags.at(-1)[1]);
  const probes = [...log.matchAll(/SPIKE_PROBE (\[[^\n]+?\])(?:['"]|\s|$)/g)];
  if (probes.length) data.probe = JSON.parse(probes.at(-1)[1]);
  data.probeStatus = nodes().map(n => n.text).filter(t => /verified pixel|snapshot|readback|Error/i.test(t));
  fs.writeFileSync(path.join(out, name + '.json'), JSON.stringify(data, null, 2));
  console.log('probe', data.probeStatus, data.probe?.length);
})().catch(e => { console.error(e); process.exitCode = 1 });
