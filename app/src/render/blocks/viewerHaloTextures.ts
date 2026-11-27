import { AlphaType, BlendMode, ColorType, FilterMode, MipmapMode, Skia, type SkPicture } from '@shopify/react-native-skia';
import type { ShaderScene } from '../../blocks/shaderBuffers';
import type { ShaderPack } from '../../blocks/types';
import { makeViewerHaloFields, type ViewerHaloImage } from './viewerHaloField.ts';
import type { WindowField } from './windowField';

export interface HaloLayer {
  picture: SkPicture;
  x: number;
  y: number;
  anchor?: { id: string; x: number; y: number };
}
export interface HaloFrame { generation: number; field: HaloLayer | null; lamps: HaloLayer[] }

function haloPicture(field: ViewerHaloImage) {
  // For Screen the RGB coefficients are already premultiplied radiance.
  // Preserve that RGB and supply the smallest legal alpha; unlit cells remain transparent.
  const rgba = field.pixels.slice();
  for (let i = 0; i < rgba.length; i += 4) rgba[i + 3] = Math.max(rgba[i], rgba[i + 1], rgba[i + 2]);
  const bytes = Skia.Data.fromBytes(rgba);
  const image = Skia.Image.MakeImage({
    width: field.width, height: field.height, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Premul,
  }, bytes, field.width * 4);
  bytes.dispose();
  if (!image) throw new Error('Could not allocate the viewer halo');
  const paint = Skia.Paint();
  paint.setBlendMode(BlendMode.Screen);
  const rect = Skia.XYWHRect(0, 0, field.width, field.height);
  const recorder = Skia.PictureRecorder();
  recorder.beginRecording(rect).drawImageRectOptions(image, rect, rect, FilterMode.Linear, MipmapMode.None, paint);
  const picture = recorder.finishRecordingAsPicture();
  recorder.dispose();
  paint.dispose();
  image.dispose();
  return picture;
}

let nextGeneration = 0;

export function makeViewerHaloTextures(hour: number, pack: ShaderPack) {
  if (pack.viewerHalo.strength <= 0) return;
  const generation = ++nextGeneration;
  const lookup = makeViewerHaloFields(hour, pack);
  const pictures = new WeakMap<Uint8Array, SkPicture>();
  function layer(field: ViewerHaloImage, scene: ShaderScene): HaloLayer {
    let picture = pictures.get(field.pixels);
    if (!picture) {
      picture = haloPicture(field);
      pictures.set(field.pixels, picture);
    }
    const light = field.lampId && scene.lights.find(l => l.id === field.lampId);
    return {
      picture, x: field.x, y: field.y,
      anchor: light ? { id: light.id, x: light.x - light.localX, y: light.y - light.localY } : undefined,
    };
  }
  return (scene: ShaderScene, windowField: WindowField): HaloFrame => {
    const { field, lamps } = lookup(scene, windowField);
    return { generation, field: field && layer(field, scene), lamps: lamps.map(image => layer(image, scene)) };
  };
}
