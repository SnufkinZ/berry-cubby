import type { ShaderScene } from '../../../blocks/shaderBuffers';
import { WARM_CABIN_SHADER as pack } from '../../../blocks/packs/warmCabinShader';
import { cropHalo, makeViewerHaloFields, type ViewerHaloImage } from '../viewerHaloField';

const width = 48, height = 38;

const scene = (kind: 'lamp' | 'window' | 'paper', tone = 190): ShaderScene => {
  const buffers = Array.from({ length: 4 }, () => new Uint8Array(width * height * 4));
  const [albedo, , optics, backing] = buffers;
  const emitterOwners: Record<number, string> = {};
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = 4 * (y * width + x);
    albedo.set([tone, tone, tone, 255], i);
    optics.set([1, 255, 0, 255], i);
    if (kind === 'lamp' && x >= 14 && x <= 30 && y === 18) {
      emitterOwners[i / 4] = 'renamable';
      optics[i] = 109;
      albedo.set([255, 194, 82, 255], i);
    }
    if (kind === 'window' && x >= 8 && x <= 24 && y >= 10 && y <= 27) {
      optics.set([91, 43, 0, 255], i); // transmissive mid glass above scenic backing
      backing.set([180, 140, 120, 255], i);
    }
    if (kind === 'window' && x > 24) {
      optics[i] = 2; // opaque near silhouette
      albedo.set([22, 34, 42, 255], i);
    }
  }
  return {
    w: width, h: height, rebuilt: 1, tiles: [{ x: 0, y: 0, w: width, h: height, buffers, bottom: [], emitterOwners }],
    lights: kind === 'lamp' ? [{ id: 'renamable', x: 22.5, y: 18.5, localX: 8.5, localY: 0.5,
      z: 1, radius: 5, colour: [1, .76, .32], box: { x0: 22.5, y0: 18.5, x1: 22.5, y1: 18.5 } }] : [],
  };
};
const field = { width, height, active: false, pixels: new Uint8Array(width * height * 4) };
const at = (im: ViewerHaloImage, x: number, y: number, k = 0) =>
  x < im.x || y < im.y || x >= im.x + im.width || y >= im.y + im.height
    ? 0 : im.pixels[4 * ((y - im.y) * im.width + x - im.x) + k];
const paperPack = { ...pack, pageWindow: { ...pack.pageWindow, enabled: true } };

it('wraps a window softly over an opaque foreground edge, without a disc or a night source', () => {
  const build = makeViewerHaloFields(18, pack);
  const room = scene('window');
  const image = build(room, field).field!;
  const row = Array.from({ length: 23 }, (_, i) => at(image, 24+i, 18));
  expect(row[0]).toBeGreaterThan(row[4]);
  expect(row[4]).toBeGreaterThan(row[10]);
  expect(row[10]).toBeGreaterThan(0);
  expect(row).toEqual([...row].sort((a, b) => b - a));
  expect(at(image, 27, 18, 0)).toBeGreaterThan(at(image, 27, 18, 2));
  expect(makeViewerHaloFields(0, pack)(room, field).field).toBeNull();
});

it('retains the emitting strip shape and source colour, and increases its amplitude and radius at night', () => {
  const room = scene('lamp');
  const noon = makeViewerHaloFields(12, pack)(room, field);
  const night = makeViewerHaloFields(0, pack)(room, field);
  expect(night.field).toBeNull();
  const [dim] = noon.lamps, [strong] = night.lamps;
  expect(strong.lampId).toBe('renamable');
  expect(strong.width).toBeGreaterThan(dim.width);
  expect(at(strong, 22, 18)).toBeGreaterThan(3 * at(dim, 22, 18));
  expect(at(strong, 33, 18)).toBeGreaterThan(at(strong, 22, 29));
  expect(at(strong, 22, 24, 0)).toBeGreaterThan(at(strong, 22, 24, 1));
  expect(at(strong, 22, 24, 1)).toBeGreaterThan(at(strong, 22, 24, 2));
});

it('collects reflected page sunlight without an authored window, and reuses equivalent animation frames', () => {
  const build = makeViewerHaloFields(9, paperPack);
  const paper = scene('paper', 244);
  const trial = build(paper, field);
  expect(trial.field!.pixels.some((v, i) => i % 4 === 0 && v > 2)).toBe(true);
  expect(build(scene('paper', 245), field)).toBe(trial);
  expect(build(scene('paper', 12), field).field).toBeNull();
  expect(makeViewerHaloFields(9, pack)(paper, field).field).toBeNull();
});

it('anchors a visible diffuser to the emitting piece even when another light is closer', () => {
  const room = scene('lamp');
  const emitter = room.lights[0];
  room.lights = [{ ...emitter, id: 'closer' }, { ...emitter, x: 7 }];
  const build = makeViewerHaloFields(0, pack);
  expect(build(room, field).lamps.map(l => l.lampId)).toEqual(['renamable']);
  room.lights = [];
  expect(build(room, field).lamps.map(l => l.lampId)).toEqual(['renamable']);
  const covered = scene('lamp');
  covered.tiles[0].buffers[2].fill(0);
  covered.tiles[0].emitterOwners = {};
  expect(build(covered, field).lamps).toHaveLength(0);
});

it('crops transparent area without changing a linearly filtered edge in any channel', () => {
  // Touch the right page boundary, leave an interior hole and keep a one-code blue edge.
  const original = { x: 2, y: 1, width: 14, height: 10, pixels: new Uint8Array(14 * 10 * 4) };
  for (let i = 3; i < original.pixels.length; i += 4) original.pixels[i] = 255;
  original.pixels.set([27, 10, 3, 255], 4 * (4 * 14 + 9));
  original.pixels.set([0, 0, 1, 255], 4 * (6 * 14 + 13));
  const cropped = cropHalo(original)!;
  expect([cropped.x, cropped.y, cropped.width, cropped.height]).toEqual([10, 4, 6, 5]);

  function draw(image: ViewerHaloImage) {
    const result: number[] = [];
    for (let y = 0; y < 12; y += 0.25) for (let x = 0; x < 17; x += 0.25) {
      const u = x - image.x, v = y - image.y;
      if (u < 0 || v < 0 || u >= image.width || v >= image.height) {
        result.push(0, 0, 0, 0);
        continue;
      }
      const left = Math.floor(u - 0.5), top = Math.floor(v - 0.5);
      const fx = u - 0.5 - left, fy = v - 0.5 - top;
      const rgba = [0, 0, 0, 0];
      for (let j = 0; j <= 1; j++) for (let i = 0; i <= 1; i++) {
        const tx = Math.min(image.width - 1, Math.max(0, left + i));
        const ty = Math.min(image.height - 1, Math.max(0, top + j));
        const k = 4 * (ty * image.width + tx);
        const weight = (i ? fx : 1 - fx) * (j ? fy : 1 - fy);
        for (let c = 0; c < 3; c++) rgba[c] += image.pixels[k + c] * weight;
        // Match the premultiplied alpha used at upload.
        rgba[3] += Math.max(image.pixels[k], image.pixels[k + 1], image.pixels[k + 2]) * weight;
      }
      result.push(...rgba);
    }
    return result;
  }
  expect(draw(cropped)).toEqual(draw(original));
  expect(cropHalo({ ...original, pixels: new Uint8Array(original.pixels.length) })).toBeNull();
});
