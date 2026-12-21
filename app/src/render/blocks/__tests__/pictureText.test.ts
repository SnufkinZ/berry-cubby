import type { SkImage } from '@shopify/react-native-skia';

import { finishPicture } from '../pictureText';

/** Skia as it is on a phone: its ParagraphBuilder has no dispose(), though the type has one. */
jest.mock('@shopify/react-native-skia', () => {
  const canvas = { drawColor() {}, drawImage() {}, save() {}, restore() {}, clipRect() {}, drawRect() {}, drawImageRectOptions() {} };
  const paint = () => ({ setColor() {}, setStyle() {}, setStrokeWidth() {}, setStrokeJoin() {}, dispose() {} });
  const paragraph = { layout() {}, paint() {}, getHeight: () => 10, dispose() {} };
  return {
    ClipOp: {}, FilterMode: {}, MipmapMode: {}, PaintStyle: {}, StrokeJoin: {}, TextAlign: {}, ImageFormat: {},
    Skia: {
      Color: (c: string) => c,
      Paint: paint,
      XYWHRect: () => ({}),
      Surface: { Make: () => ({ getCanvas: () => canvas, flush() {}, makeImageSnapshot: () => ({ encodeToBase64: () => 'AAAA', dispose() {} }), dispose() {} }) },
      ParagraphBuilder: { Make: () => ({ pushStyle() {}, addText() {}, build: () => paragraph }) },
    },
  };
});

it('draws a picture with text on a phone', async () => {
  const box = { x: 0, y: 0, w: 10, h: 10 };
  const text = { text: '你好', box, clip: box, photo: false, covered: [box], colour: '#000', outline: '#fff', scale: 1, size: 16, weight: 'bold', align: 'left' as const };
  expect(await finishPicture({} as SkImage, [text], 10, 10)).toBe('data:image/jpeg;base64,AAAA');
});
