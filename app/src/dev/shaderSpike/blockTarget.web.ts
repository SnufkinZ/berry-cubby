import type { SkSurface } from '@shopify/react-native-skia';
import { JsiSkSurface } from '@shopify/react-native-skia/lib/module/skia/web/JsiSkSurface';

// Each offscreen CanvasKit target owns a GL context. Release the registry handle
// and context with the surface when the Shader tab closes or Stage B takes over.
export function makeBlockTarget(width: number, height: number): SkSurface {
  const canvas = typeof OffscreenCanvas === 'undefined' ? document.createElement('canvas') : new OffscreenCanvas(width, height);
  canvas.width = width;
  canvas.height = height;
  const handle = CanvasKit.GetWebGLContext(canvas);
  if (!handle) throw new Error('Could not create the block-light WebGL context');
  const context = CanvasKit.MakeWebGLContext(handle);
  const release = () => {
    context?.releaseResourcesAndAbandonContext();
    context?.delete();
    canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
    CanvasKit.deleteContext(handle);
    CanvasKit.MakeWebGLContext(handle);
  };
  const target = context && CanvasKit.MakeRenderTarget(context, width, height);
  if (!target) {
    release();
    throw new Error('Could not allocate the block-light render target');
  }
  class BlockSurface extends JsiSkSurface {
    [Symbol.dispose]() {
      this.ref.delete();
      release();
    }
  }
  return new BlockSurface(CanvasKit, target);
}
