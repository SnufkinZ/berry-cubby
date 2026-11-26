import { Skia } from '@shopify/react-native-skia';

export function makeBlockTarget(width: number, height: number) {
  const surface = Skia.Surface.MakeOffscreen(width, height);
  if (!surface) throw new Error('Could not allocate the block-light render target');
  return surface;
}
