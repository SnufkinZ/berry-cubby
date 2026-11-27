import { format, luminance } from '../../blocks/colour';
import { TILE, type Playback } from '../../blocks/playback';
import { texel, type ShaderScene, type skyAt } from '../../blocks/shaderBuffers';
import type { ShaderPack } from '../../blocks/types';
import type { ScrollLayer } from './scrollLayers';

export type ReadLightness = (x: number, y: number) => number | undefined;

/** Read the first already-composited frame, including transparent materials and exterior sky. */
export function flatLightness(picture: Playback): ReadLightness {
  const columns = Math.ceil(picture.w / TILE);
  return (x, y) => {
    if (x < 0 || x >= picture.w || y < 0 || y >= picture.h) return;
    const tile = picture.tiles[Math.floor(y / TILE) * columns + Math.floor(x / TILE)];
    const bytes = picture.data.get(tile.keys[0])!.bytes;
    const i = 4 * ((y - tile.ty) * tile.w + x - tile.tx);
    if (bytes[i + 3]) return luminance(format([bytes[i], bytes[i + 1], bytes[i + 2]]));
  };
}

/** The shader's material buffers already account for stacking and clipping. Estimate their lit lightness. */
export function shaderLightness(scene: ShaderScene, sky: ReturnType<typeof skyAt>, pack: ShaderPack): ReadLightness {
  const tint = sky.sky.map((ambient, channel) =>
    Math.min(1.35, ambient * pack.ambient + sky.sunlight[channel] * sky.daylight * 0.45));
  return (x, y) => {
    if (x < 0 || x >= scene.w || y < 0 || y >= scene.h) return;
    const { bytes: [albedo], i } = texel(scene, x, y);
    if (albedo[i + 3]) return luminance(format([albedo[i] * tint[0], albedo[i + 1] * tint[1], albedo[i + 2] * tint[2]]));
  };
}

interface BandView {
  row: number;
  rows: number;
  width: number;
  layers: readonly ScrollLayer[];
  offsets: ReadonlyMap<string, number>;
  report: (style: 'light' | 'dark') => void;
}

/** Observe the canvases already drawn under the band, without rebuilding the room on a scroll. */
export function createStatusBand() {
  const surfaces = new Map<string | undefined, { read: ReadLightness; startRow: number }>();
  const liveOffsets = new Map<string, number>();
  let view: BandView | undefined;
  const visibleLayers = new Set<string>();

  function refresh() {
    if (!view || view.width <= 0) return;
    const outer = surfaces.get(undefined);
    if (!outer) return;
    visibleLayers.clear();
    const { row, rows, width, layers, offsets, report } = view;
    function innerLightness(x: number, y: number, children: readonly ScrollLayer[]): number | undefined {
      for (const layer of children) {
        const { id, content: box, scrollHeight } = layer.region;
        if (x < box.x || x >= box.x + box.w || y < box.y || y >= box.y + box.h) continue;
        visibleLayers.add(id);
        const offset = Math.min(Math.max(0, (scrollHeight ?? box.h) - box.h), liveOffsets.get(id) ?? offsets.get(id) ?? 0);
        const localX = x - box.x, localY = y - box.y + offset;
        const inner = surfaces.get(id);
        return innerLightness(localX, localY, layer.layers) ?? inner?.read(localX, localY - inner.startRow);
      }
    }

    let total = 0, count = 0;
    const across = 16, down = 3;
    for (let i = 0; i < down; i++) {
      const y = row + Math.floor((i + 0.5) * rows / down);
      for (let j = 0; j < across; j++) {
        const x = Math.floor((j + 0.5) * width / across);
        const light = innerLightness(x, y, layers) ?? outer.read(x, y);
        if (light === undefined) continue;
        total += light;
        count++;
      }
    }
    // At this luminance, black and white have equal WCAG contrast.
    if (count) report(total / count >= 0.179 ? 'dark' : 'light');
  }

  return {
    setView(next?: BandView) {
      view = next;
      refresh();
    },
    setSurface(id: string | undefined, read?: ReadLightness, startRow = 0) {
      if (read) surfaces.set(id, { read, startRow });
      else surfaces.delete(id);
      if (id === undefined || visibleLayers.has(id)) refresh();
    },
    setOffset(id: string, row: number) {
      if (liveOffsets.get(id) === row) return;
      liveOffsets.set(id, row);
      if (visibleLayers.has(id)) refresh();
    },
  };
}

export type StatusBand = ReturnType<typeof createStatusBand>;
