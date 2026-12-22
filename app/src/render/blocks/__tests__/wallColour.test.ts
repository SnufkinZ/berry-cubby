import { makeShaderBuilder, skyAt } from '../../../blocks/shaderBuffers';
import { bareLight, centreLighting } from '../../../blocks/centreLight';
import { art1, rect } from '../../../blocks/build';
import { WARM_CABIN } from '../../../blocks/packs/warmCabin';
import { WARM_CABIN_SHADER } from '../../../blocks/packs/warmCabinShader';
import { knownSize, rememberSize } from '../labelSizes';
import { wallColour } from '../wallColour';

it.each([0, 9, 12, 18.7])('lights the bare wall as the page itself does at %s', (hour) => {
  const sky = skyAt(WARM_CABIN_SHADER, hour);
  const wall = { id: 'wall', hash: 'wall', art: art1(rect(12, 12, WARM_CABIN.page.backdrop)), x: 0, y: 0 };
  const scene = makeShaderBuilder(WARM_CABIN).build([wall], 12, 12, { at: 0, phase: 0, ripple: 0, frames: {} });
  const drawn = centreLighting(scene, WARM_CABIN_SHADER, sky, 6.5, 6.5);
  bareLight(sky, WARM_CABIN_SHADER).forEach((v, i) => expect(v).toBeCloseTo(drawn[i], 2));
});

it('is dark at night and bright at noon', () => {
  const green = (hour: number) => parseInt(wallColour(WARM_CABIN, hour).slice(3, 5), 16);
  expect(green(0)).toBeLessThan(green(12) - 40);
});

it('remembers text sizes, the oldest going first', () => {
  for (let i = 0; i <= 1000; i++) rememberSize(`k${i}`, { w: i, h: 1 });
  expect(knownSize('k0')).toBeUndefined();
  expect(knownSize('k1000')).toEqual({ w: 1000, h: 1 });
});
