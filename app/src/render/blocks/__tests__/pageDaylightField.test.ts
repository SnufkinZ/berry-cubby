import { WARM_CABIN_SHADER } from '../../../blocks/packs/warmCabinShader';
import { leafOffsets, pageDaylightField } from '../pageDaylightField';

const pack = { ...WARM_CABIN_SHADER, pageWindow: { ...WARM_CABIN_SHADER.pageWindow, enabled: true, leaves: true } };
const w = 106;
const h = 230;
const at = (hour: number) => pageDaylightField(w, h, hour, pack)!;

function moments(pixels: Uint8Array) {
  let energy = 0, weightedX = 0, weightedY = 0, weightedXY = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const level = pixels[4 * (y * w + x)];
      energy += level;
      weightedX += x * level;
      weightedY += y * level;
      weightedXY += x * y * level;
    }
  }
  const cx = weightedX / energy;
  return { cx, area: energy / 255, covariance: weightedXY / energy - cx * weightedY / energy };
}

test('the window crosses the page, reverses its slant and shortens at noon', () => {
  const sunrise = at(7), noon = at(12), sunset = at(18);
  const morning = moments(sunrise.pixels), midday = moments(noon.pixels), evening = moments(sunset.pixels);
  expect(morning.cx).toBeGreaterThan(midday.cx + 3);
  expect(evening.cx).toBeLessThan(midday.cx - 3);
  expect(morning.covariance).toBeLessThan(0);
  expect(evening.covariance).toBeGreaterThan(0);
  expect(midday.area).toBeLessThan(evening.area * 0.84);
  expect(noon.sunlight[2]).toBeGreaterThan(sunset.sunlight[2]);
  expect(pageDaylightField(w, h, 19.5, pack)).toBeNull();
  expect(pageDaylightField(w, h, 0, pack)).toBeNull();
});

test('the broad noon panes have soft mullions and both foliage layers shadow lit receivers', () => {
  const f = at(12);
  const value = (x: number, y: number) => f.pixels[4 * (y * w + x)];
  expect(value(33, 96)).toBeGreaterThan(200);
  expect(value(53, 96)).toBeLessThan(55);
  expect(value(56, 96)).toBeGreaterThan(value(53, 96));
  expect(value(56, 96)).toBeLessThan(value(60, 96));
  expect(value(33, 118)).toBeLessThan(55);
  const shaded = [0, 0];
  for (let i = 0; i < f.pixels.length; i += 4) {
    if (f.pixels[i] < 140) continue;
    for (let k = 0; k < 2; k++) if (f.pixels[i + 1 + k] > 100) shaded[k]++;
  }
  expect(Math.min(...shaded)).toBeGreaterThan(100);
  const bare = pageDaylightField(w, h, 12, { ...pack, pageWindow: {...pack.pageWindow, leaves:false} })!;
  expect(bare.pixels.every((v, i) => i % 4 === 0 || i % 4 === 3 || v === 0)).toBe(true);
});

test('Warm Cabin omits the daylight field, while enabled foliage sways slowly', () => {
  expect(pageDaylightField(w, h, 12, WARM_CABIN_SHADER)).toBeNull();
  const speed = 0.24;
  expect(leafOffsets(0, speed)).not.toEqual(leafOffsets(3, speed));
  const step = leafOffsets(1 / 60, speed);
  expect(Math.max(...leafOffsets(0, speed).map((v, i) => Math.abs(step[i] - v)))).toBeLessThan(0.008);
});
