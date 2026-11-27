import { AlphaType, BlendMode, ColorType, FilterMode, MipmapMode, Skia, TileMode, type SkShader } from '@shopify/react-native-skia';
import type { ShaderPack } from '../../blocks/types';
import { leafOffsets, pageDaylightField } from './pageDaylightField.ts';

const daylightSource = `
uniform shader field, material;
uniform float blockSize;
uniform float3 sun;
uniform float strength, shade;
uniform float4 wind;

half4 main(float2 pos) {
  float2 p = pos / blockSize;
  float3 leaf = field.eval(p).rgb;
  float a = field.eval(p + wind.xy).g;
  float b = field.eval(p + wind.zw).b;
  float energy = leaf.r * strength * (1. - shade * (a + b - a*b));
  half4 surface = material.eval(floor(p) + .5);
  float alpha = energy * surface.a;
  // Broad sunlight brightens the receiving material; its pigment still determines the reflected colour.
  return half4(alpha * sun * (.13 + .87 * surface.rgb), alpha);
}`;

let program: ReturnType<typeof Skia.RuntimeEffect.Make> | undefined;
function daylightShader() {
  program ??= Skia.RuntimeEffect.Make(daylightSource);
  if (!program) throw new Error('Could not compile projected page daylight');
  return program;
}


export function makeDaylightTexture(w: number, h: number, hour: number, pack: ShaderPack) {
  const field = pageDaylightField(w, h, hour, pack);
  if (!field) return;
  const bytes = Skia.Data.fromBytes(field.pixels);
  const image = Skia.Image.MakeImage({
    width: w, height: h, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Opaque,
  }, bytes, w * 4);
  bytes.dispose();
  if (!image) throw new Error('Could not allocate the projected daylight mask');
  const shader = image.makeShaderOptions(TileMode.Clamp, TileMode.Clamp, FilterMode.Linear, MipmapMode.None);
  image.dispose();
  return { shader, sunlight: field.sunlight, strength: field.strength,
    shade: pack.pageWindow.leaves ? pack.pageWindow.leafShade : 0, effect: daylightShader() };
}

export type DaylightTexture = NonNullable<ReturnType<typeof makeDaylightTexture>>;

export function daylightPicture(w: number, h: number, B: number, daylight: DaylightTexture, material: SkShader, seconds: number) {
  'worklet';
  const wind = leafOffsets(seconds, 0.24);
  const light = daylight.effect.makeShaderWithChildren([B, ...daylight.sunlight, daylight.strength, daylight.shade, ...wind], [daylight.shader, material]);
  const paint = Skia.Paint();
  paint.setShader(light);
  paint.setBlendMode(BlendMode.Screen);
  const recorder = Skia.PictureRecorder();
  const bounds = Skia.XYWHRect(0, 0, w * B, h * B);
  recorder.beginRecording(bounds).drawRect(bounds, paint);
  const next = recorder.finishRecordingAsPicture();
  recorder.dispose();
  paint.dispose();
  light.dispose();
  return next;
}
