import { Skia, type SkShader } from '@shopify/react-native-skia';
import type { ShaderScene } from '../../blocks/shaderBuffers';
import type { ShaderPack } from '../../blocks/types';
import { animatedLighting, prepareLighting, type LightingFrame } from './shaderPicture.ts';
import { daylightPicture } from './pageDaylightShader.ts';

/** Caller-owned complete static scene, just below the native text, in canvas points. */
export function snapshotFrame(frame: LightingFrame, clock = 0) {
  const { w, h, B, inputs } = frame.drawing;
  const base = animatedLighting(frame, clock, null);
  const recorder = Skia.PictureRecorder();
  try {
    const canvas = recorder.beginRecording(Skia.XYWHRect(0, 0, w * B, h * B));
    canvas.drawPicture(base);
    if (frame.pageDaylight) {
      const sun = daylightPicture(w, h, B, frame.pageDaylight, inputs[0], 0);
      try { canvas.drawPicture(sun); } finally { sun.dispose(); }
    }
    const halo = frame.viewerHalo;
    if (halo) {
      canvas.scale(B, B);
      for (const layer of [halo.field, ...halo.lamps]) {
        if (!layer) continue;
        canvas.save();
        canvas.translate(layer.x, layer.y);
        canvas.drawPicture(layer.picture);
        canvas.restore();
      }
    }
    return recorder.finishRecordingAsPicture();
  } finally {
    if (base !== frame.resting) base.dispose();
    recorder.dispose();
  }
}

/** The caller owns the input material textures and releases this separately after readback. */
export function lightingSnapshot(scene: ShaderScene, inputs: SkShader[], pack: ShaderPack, hour: number, B: number, physicalBlock: number, clock = 0) {
  const frame = prepareLighting(scene, inputs, pack, hour, B, physicalBlock, undefined, false);
  try {
    const picture = snapshotFrame(frame, clock);
    return { picture, sampleScene: frame.sampleScene, dispose: () => picture.dispose() };
  } finally {
    frame.resting?.dispose();
    frame.windowMask.dispose();
    frame.pageDaylight?.shader.dispose();
    const halo = frame.viewerHalo;
    if (halo) {
      const pictures = new Set([halo.field, ...halo.lamps].map(layer => layer?.picture));
      for (const child of pictures) child?.dispose();
    }
  }
}
