#!/usr/bin/env node
/**
 * Prepares the official instruments' samples (docs/design_music.md §4.3):
 * trims each recording, makes it mono, fades its tail, encodes it, and
 * measures it so that one mf note of every instrument is equally loud.
 *
 *   node scripts/prepare-instruments.mjs <sources>
 *
 * <sources> holds piano/, guitar/, violin/, tongue/ (files named by MIDI
 * note) and drums/ (Karoryfer Big Rusty Drums one-shots, named
 * <drum>_<soft|mid|hard>_<close|over>.flac). Needs ffmpeg on the PATH.
 * Writes assets/instruments/** and src/music/generated/samples.ts.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const from = resolve(process.argv[2] ?? '');
const out = join(app, 'assets', 'instruments');
const tmp = join(tmpdir(), 'berrycubby-instruments');

/** Loudness of an mf note, dB RMS over its first moments. */
const TARGET_DB = -20;
/** Every file is encoded with its peak here; its gain brings it to the target. */
const PEAK_DB = -1;

const PITCHED = {
  piano: { seconds: 3, fade: 0.5, window: [0, 0.4] },
  guitar: { seconds: 3, fade: 0.5, window: [0, 0.4] },
  // A held note outweighs a plucked one; the violin is cut further (§4.3).
  violin: { seconds: 4, fade: 0.4, window: [0.3, 1.2], offset: -8, loop: [1, 3.4] },
  tongue: { seconds: 3, fade: 0.5, window: [0, 0.4] },
};
const DRUMS = {
  36: { name: 'kick', seconds: 1.2 },
  38: { name: 'snare', seconds: 1.2 },
  42: { name: 'hat-closed', seconds: 0.6 },
  45: { name: 'tom-low', seconds: 1.8 },
  46: { name: 'hat-open', seconds: 1.6 },
  47: { name: 'tom-mid', seconds: 1.8 },
  49: { name: 'crash', seconds: 3 },
  50: { name: 'tom-high', seconds: 1.8 },
  51: { name: 'ride', seconds: 2.5 },
};
const LAYERS = ['soft', 'mid', 'hard'];
const DRUM_OFFSET_DB = -4;

const ffmpeg = (...args) => execFileSync('ffmpeg', ['-hide_banner', '-nostats', '-y', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
function stats(file, [a, b] = [0, 1e9]) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-af', `atrim=start=${a}:end=${b},astats=metadata=0:measure_perchannel=none`, '-f', 'null', '-'], { encoding: 'utf8', maxBuffer: 1 << 24 });
  const pick = (name) => Number(new RegExp(name + ':\\s*(-?[\\d.]+)').exec(r.stderr)?.[1] ?? NaN);
  const out = { peak: pick('Peak level dB'), rms: pick('RMS level dB') };
  if (!Number.isFinite(out.peak) || !Number.isFinite(out.rms)) throw new Error(`cannot measure ${file}`);
  return out;
}

/** Trimmed, mono, faded audio at 44.1 kHz, as WAV in the temporary folder. */
function trim(src, name, seconds, fade) {
  const wav = join(tmp, name + '.wav');
  ffmpeg('-i', src, '-af',
    `pan=mono|c0=0.5*c0+0.5*c1,silenceremove=start_periods=1:start_threshold=-60dB,atrim=0:${seconds},afade=t=out:st=${seconds - fade}:d=${fade}`,
    '-ar', '44100', wav);
  return wav;
}
function mixDrum(close, over, name, seconds) {
  const wav = join(tmp, name + '.wav');
  ffmpeg('-i', close, '-i', over, '-filter_complex',
    `[0:a]pan=mono|c0=0.5*c0+0.5*c1[a];[1:a]pan=mono|c0=0.5*c0+0.5*c1,volume=-3dB[b];[a][b]amix=inputs=2:normalize=0,atrim=0:${seconds},afade=t=out:st=${seconds - 0.3}:d=0.3`,
    '-ar', '44100', wav);
  return wav;
}
function encode(wav, gainDb, file) {
  mkdirSync(dirname(file), { recursive: true });
  ffmpeg('-i', wav, '-af', `volume=${gainDb.toFixed(2)}dB`, '-c:a', 'libmp3lame', '-q:a', '6', '-ac', '1', file);
}
const round = (x) => Math.round(x * 100) / 100;
const dbToLinear = (db) => 10 ** (db / 20);

rmSync(tmp, { recursive: true, force: true });
mkdirSync(tmp, { recursive: true });
rmSync(out, { recursive: true, force: true });

const manifest = {};
const requires = [];
for (const [name, spec] of Object.entries(PITCHED)) {
  manifest[name] = { notes: {}, ...(spec.loop && { loop: spec.loop }) };
  for (const f of readdirSync(join(from, name)).filter((f) => /^\d+\.\w+$/.test(f))) {
    const midi = Number(f.split('.')[0]);
    const wav = trim(join(from, name, f), `${name}-${midi}`, spec.seconds, spec.fade);
    const s = stats(wav);
    const scale = PEAK_DB - s.peak;
    const level = stats(wav, spec.window).rms + scale;
    const file = join(out, name, `${midi}.mp3`);
    encode(wav, scale, file);
    manifest[name].notes[midi] = { gain: round(TARGET_DB - level + (spec.offset ?? 0)), peak: round(dbToLinear(PEAK_DB + TARGET_DB - level + (spec.offset ?? 0))) };
    requires.push([`${name}/${midi}`, `../../../assets/instruments/${name}/${midi}.mp3`]);
  }
  console.log(name, Object.keys(manifest[name].notes).length, 'notes');
}

manifest.drums = { notes: {} };
for (const [midi, drum] of Object.entries(DRUMS)) {
  const wavs = Object.fromEntries(LAYERS.map((layer) => [layer, mixDrum(
    join(from, 'drums', `${drum.name}_${layer}_close.flac`), join(from, 'drums', `${drum.name}_${layer}_over.flac`), `drum-${drum.name}-${layer}`, drum.seconds)]));
  // One scale for every layer keeps the soft hit softer than the hard one.
  const scale = PEAK_DB - stats(wavs.hard).peak;
  // A hit's loudness is in its first moments; a kit sits a little under the melody.
  const mid = stats(wavs.mid, [0, 0.1]).rms + scale;
  const gain = TARGET_DB - mid + DRUM_OFFSET_DB;
  const layers = {};
  for (const layer of LAYERS) {
    const file = join(out, 'drums', `${midi}-${layer}.mp3`);
    encode(wavs[layer], scale, file);
    layers[layer] = { gain: round(gain), peak: round(dbToLinear(stats(wavs[layer]).peak + scale + gain)) };
    requires.push([`drums/${midi}-${layer}`, `../../../assets/instruments/drums/${midi}-${layer}.mp3`]);
  }
  manifest.drums.notes[midi] = layers;
  console.log('drum', drum.name);
}

const body = `/** Generated by scripts/prepare-instruments.mjs. Do not edit. Gains in dB, peaks linear (design_music §4.3). */
export const SAMPLE_MANIFEST = ${JSON.stringify(manifest, null, 2)} as const;

/** The sample files, by \`instrument/midi\` (drums: \`drums/midi-layer\`). */
export const SAMPLE_FILES: Record<string, number> = {
${requires.map(([k, p]) => `  '${k}': require('${p}'),`).join('\n')}
};
`;
mkdirSync(join(app, 'src', 'music', 'generated'), { recursive: true });
writeFileSync(join(app, 'src', 'music', 'generated', 'samples.ts'), body);
rmSync(tmp, { recursive: true, force: true });
console.log('done');
