/** Skia's web build in Jest: the pictures are really drawn, on the CPU. Load what draws only after `startSkia`. */
export async function startSkia() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- the package has no types for this
  (globalThis as { CanvasKit?: unknown }).CanvasKit = await require('canvaskit-wasm')();
}
/** For `jest.mock('@shopify/react-native-skia', …)`: every name is looked up when it is used. */
export function realSkia() {
  let loaded: Record<string, unknown> | undefined;
  const load = () => {
    if (!loaded) {
      const at = '@shopify/react-native-skia/lib/commonjs/skia/';
      const { JsiSkApi } = jest.requireActual(at + 'web/JsiSkia');
      loaded = { ...jest.requireActual(at + 'types'), Skia: JsiSkApi((globalThis as { CanvasKit?: unknown }).CanvasKit) };
      const { Skia } = loaded as { Skia: { PictureRecorder(): { beginRecording(): unknown; finishRecordingAsPicture(): unknown } } };
      loaded.createPicture = (draw: (canvas: unknown) => void) => {
        const recorder = Skia.PictureRecorder();
        draw(recorder.beginRecording());
        return recorder.finishRecordingAsPicture();
      };
    }
    return loaded;
  };
  return new Proxy({}, { get: (_t, key) => (key === '__esModule' ? true : key === 'then' ? undefined : load()[String(key)]) });
}
