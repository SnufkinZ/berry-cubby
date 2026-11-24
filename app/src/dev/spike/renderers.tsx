import { AlphaType, Canvas, ColorType, Fill, FilterMode, Image as SkiaImage, Skia, useCanvasRef, type SkImage } from '@shopify/react-native-skia';
import { memo, useEffect } from 'react';
import { Image, PixelRatio, View } from 'react-native';
import { pngUri } from './png';
import { HEIGHT, palette, WIDTH, type Piece } from './workload';

export type Renderer = 'skia' | 'native';
export type Bitmap = Piece & ({ renderer: 'skia'; image: SkImage } | { renderer: 'native'; uri: string });
export const cellPx = Math.round(3 * PixelRatio.get());
export const cell = cellPx / PixelRatio.get();
export const canvasWidth = WIDTH * cell;
export const canvasHeight = HEIGHT * cell;
const sampling = { filter: FilterMode.Nearest };

export function bitmap(renderer: Renderer, piece: Piece): Bitmap {
  if (renderer === 'native') return { ...piece, renderer, uri: pngUri(piece) };
  const rgba = new Uint8Array(piece.cells.length * 4);
  for (let i = 0; i < piece.cells.length; i++) {
    const color = palette[piece.cells[i]];
    rgba[i * 4] = color >>> 24;
    rgba[i * 4 + 1] = color >>> 16;
    rgba[i * 4 + 2] = color >>> 8;
    rgba[i * 4 + 3] = color;
  }
  const info = { width: piece.w, height: piece.h, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Unpremul };
  const image = Skia.Image.MakeImage(info, Skia.Data.fromBytes(rgba), piece.w * 4);
  if (!image) throw new Error('Could not make Skia image');
  return { ...piece, renderer, image };
}

const SkiaPiece = memo(function SkiaPiece({ art }: { art: Bitmap & { renderer: 'skia' } }) {
  return <SkiaImage image={art.image} x={art.x * cell} y={art.y * cell} width={art.w * cell} height={art.h * cell} fit="fill" sampling={sampling} />;
});

const NativePiece = memo(function NativePiece({ art }: { art: Bitmap & { renderer: 'native' } }) {
  return <Image fadeDuration={0} resizeMode="stretch" resizeMethod="none" source={{ uri: art.uri }}
    style={{ position: 'absolute', left: art.x * cell, top: art.y * cell, width: art.w * cell, height: art.h * cell }} />;
});

const board = { width: canvasWidth, height: canvasHeight, backgroundColor: '#f6f0dc' };

function SkiaBoard({ pieces }: { pieces: Bitmap[] }) {
  const canvas = useCanvasRef();
  useEffect(() => {
    // On Android the backing surface can attach after the first picture is ready.
    // Warm the attached surface before starting timed static or scroll work.
    const warmups = [350, 1250].map(delay => setTimeout(() => canvas.current?.redraw(), delay));
    return () => warmups.forEach(clearTimeout);
  }, [canvas]);

  return <Canvas ref={canvas} style={board} colorSpace="srgb" opaque>
    <Fill color={board.backgroundColor} />
    {pieces.map(art => art.renderer === 'skia' && <SkiaPiece key={art.id} art={art} />)}
  </Canvas>;
}

export const Board = memo(function Board({ renderer, pieces }: { renderer: Renderer; pieces: Bitmap[] }) {
  if (renderer === 'native') {
    return <View style={board}>{pieces.map(art => art.renderer === 'native' && <NativePiece key={art.id} art={art} />)}</View>;
  }
  return <SkiaBoard pieces={pieces} />;
});
