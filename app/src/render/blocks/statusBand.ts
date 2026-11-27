import { format, luminance, parse } from '../../blocks/colour';
import { resolveRef } from '../../blocks/catalog';
import { makeSceneBuilder, type Piece } from '../../blocks/playback';
import { skyAt } from '../../blocks/shaderBuffers';
import type { RGB, ShaderPack, StylePack } from '../../blocks/types';

const still = { at: 0, phase: 0, ripple: 0, frames: {} };

/** Sample the painted cells beneath the status bar using their pack colours and current sky. */
export function statusSampler(pieces: readonly Piece[], pack: StylePack, width: number, builder = makeSceneBuilder(pack, true)) {
  const ref = resolveRef(pack.page.backdrop);
  const background = ref && pack.materials[ref.type.id]?.colours[ref.colour]?.base;
  const layers = pieces.filter(piece => !piece.pageBackdrop).map(piece => ({
    piece, raster: () => builder.raster({ ...piece, clip: undefined }, still),
  }));
  return (row: number, rows: number, hour: number, shader: ShaderPack, lit: boolean): 'light' | 'dark' => {
    const sky = skyAt(shader, hour);
    const tint = sky.sky.map((ambient, channel) => lit
      ? Math.min(1.35, ambient * shader.ambient + sky.sunlight[channel] * sky.daylight * 0.45)
      : 1);
    function cellColour(x: number, y: number): RGB {
      for (let i = layers.length - 1; i >= 0; i--) {
        const { piece, raster } = layers[i];
        if (piece.clip && (y < piece.clip.y || y >= piece.clip.y + piece.clip.h ||
          x < piece.clip.x || x >= piece.clip.x + piece.clip.w)) continue;
        const art = raster();
        const dx = x - piece.x - art.offset.x, dy = y - piece.y - art.offset.y;
        if (dx < 0 || dx >= art.w || dy < 0 || dy >= art.h) continue;
        const cell = art.cells[dy * art.w + dx];
        if (cell) return cell.colour;
      }
      return background || '#FFFFFF';
    }
    let total = 0;
    const across = 16, down = 3;
    for (let y = 0; y < down; y++) {
      for (let x = 0; x < across; x++) {
        const colour = cellColour(Math.floor((x + 0.5) * width / across), row + Math.floor((y + 0.5) * rows / down));
        const [r, g, b] = parse(colour);
        total += luminance(format([r * tint[0], g * tint[1], b * tint[2]]));
      }
    }
    // At this luminance, black and white have equal WCAG contrast.
    return total / (across * down) >= 0.179 ? 'dark' : 'light';
  };
}
