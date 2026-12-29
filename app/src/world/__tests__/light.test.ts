/** The light on her, and the colour of a wall in another light (docs/ui/design_world_engine.md §5.3, §5.6). */
import { bareLight } from '../../blocks/centreLight';
import { WARM_CABIN } from '../../blocks/packs/warmCabin';
import { WARM_CABIN_SHADER } from '../../blocks/packs/warmCabinShader';
import { skyAt } from '../../blocks/shaderBuffers';
import { wallColour } from '../../render/blocks/wallColour';
import { inLight } from '../door';
import { glowAt, onHerself, type Glow } from '../herLight';

jest.mock('@shopify/react-native-skia', () => ({}));
jest.mock('react-native-reanimated', () => ({ useSharedValue: jest.fn() }));
jest.mock('../../profile/storage', () => ({ __esModule: true, default: { getItem: async () => null, setItem: async () => undefined } }));
jest.mock('../painter', () => ({ breathe: async () => undefined }));

const bright = ([r, g, b]: readonly number[]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const { shoulder } = WARM_CABIN_SHADER.grade;

it('never makes her darker than she can be seen, and brighter beside a lamp', () => {
  const at = (hour: number) => onHerself(bareLight(skyAt(WARM_CABIN_SHADER, hour), WARM_CABIN_SHADER), 1, shoulder);
  for (let hour = 0; hour < 24; hour += 0.5) expect(bright(at(hour))).toBeGreaterThan(0.7);
  const night = onHerself([0.36, 0.42, 0.55], 1, shoulder), lamp = onHerself([1.4, 1.1, 0.7], 1, shoulder);
  // At night she keeps her own colour, a little cooler.
  expect(Math.max(...night) / Math.min(...night)).toBeLessThan(1.35);
  expect(night[2]).toBeGreaterThan(night[0]);
  expect(lamp[0]).toBeGreaterThan(night[0]);
  // Her lightest colour does not burn out.
  expect(Math.max(...onHerself([3, 3, 3], 1, shoulder))).toBeLessThanOrEqual(1);
});

it('reads the light between the points it was worked out for, and stays within them at the edges', () => {
  const glow: Glow = { w: 100, h: 200, cols: 2, rows: 2, rgb: [0, 0, 0, 1, 1, 1, 0, 0, 0, 1, 1, 1] };
  expect(glowAt(glow, 50, 100)).toEqual([0.5, 0.5, 0.5]);
  expect(glowAt(glow, -30, 500)).toEqual([0, 0, 0]);
  expect(glowAt(glow, 130, 0)).toEqual([1, 1, 1]);
});

it('does not turn a wall seen by lamplight at night yellow or white in the morning', () => {
  const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)), day = channels(wallColour(WARM_CABIN, 9, WARM_CABIN_SHADER, true));
  // Under a lamp: far warmer and lighter than the plain wall of that hour.
  for (const seen of ['#c8a070', '#8a7a78', '#403848']) {
    const now = channels(inLight(seen, 22, 9));
    expect(Math.max(...now)).toBeLessThanOrEqual(244);
    now.forEach((v, i) => expect(Math.abs(v - day[i])).toBeLessThan(110));
    expect(Math.max(...now) - Math.min(...now)).toBeLessThan(150);
  }
  expect(inLight('#c0a090', 9, 9)).toBe('#c0a090');
});
