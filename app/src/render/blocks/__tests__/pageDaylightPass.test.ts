import type { ComponentProps } from 'react';
import { WARM_CABIN_SHADER } from '../../../blocks/packs/warmCabinShader';
import type { ShaderScene } from '../../../blocks/shaderBuffers';
import { PageDaylight } from '../PageDaylight';
import { makeDaylightTexture } from '../pageDaylightShader';
import { makeWindowInputs } from '../shaderPicture';

jest.mock('@shopify/react-native-skia', () => ({
  AlphaType: {}, ColorType: {}, TileMode: {}, FilterMode: {}, MipmapMode: {},
  Skia: {
    RuntimeEffect: { Make: () => null },
    Data: { fromBytes: () => ({ dispose() {} }) },
    Image: { MakeImage: () => ({ makeShaderOptions: () => ({}), dispose() {} }) },
  },
}));
jest.mock('react-native-reanimated', () => ({ useDerivedValue: jest.fn() }));
jest.mock('../pageDaylightShader', () => ({ makeDaylightTexture: jest.fn() }));

it('skips daylight preparation and the animated pass when the pack switches it off', () => {
  const scene: ShaderScene = { w: 1, h: 1, tiles: [], lights: [], rebuilt: 0 };
  const frame = makeWindowInputs(WARM_CABIN_SHADER, 12)(scene);
  expect(frame.pageDaylight).toBeUndefined();
  expect(makeDaylightTexture).not.toHaveBeenCalled();
  const props = {
    frames: [frame],
    get clock() { throw new Error('An inactive daylight pass subscribed to the clock'); },
  };
  expect(PageDaylight(props as unknown as ComponentProps<typeof PageDaylight>)).toBeNull();
});
