import { FilterMode, MipmapMode, processUniforms, TileMode,
  type SkCanvas, type SkPaint, type SkRuntimeEffect, type SkShader, type SkSurface, type Uniforms } from '@shopify/react-native-skia';

// Render expensive lighting at one texel per world cell. The display canvas can
// belong to another GPU context, so hand it a portable immutable image.
export function drawBlockPass(target: SkSurface, screen: SkCanvas, paint: SkPaint,
  display: SkRuntimeEffect, optics: SkShader, uniforms: Uniforms) {
  target.getCanvas().drawPaint(paint);
  target.flush();
  const snapshot = target.makeImageSnapshot();
  try {
    const image = snapshot.makeNonTextureImage();
    if (!image) throw new Error('Could not transfer the block-light target');
    try {
      const cells = image.makeShaderOptions(TileMode.Clamp, TileMode.Clamp, FilterMode.Nearest, MipmapMode.None);
      try {
        const shader = display.makeShaderWithChildren(processUniforms(display, uniforms), [cells, optics]);
        try {
          paint.setShader(shader);
          screen.drawPaint(paint);
        } finally { shader.dispose(); }
      } finally { cells.dispose(); }
    } finally { image.dispose(); }
  } finally { snapshot.dispose(); }
}
