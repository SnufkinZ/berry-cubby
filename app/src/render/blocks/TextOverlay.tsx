import { Fragment, useMemo, type ReactNode } from 'react';
import { StyleSheet, Text, View, type TextStyle } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';
import { centreLighting, tinted } from '../../blocks/centreLight';
import { contrast } from '../../blocks/colour';
import { coverCells, revealLook, type TextBox } from '../../blocks/hit';
import { TILE, type makeSceneBuilder, type Playback } from '../../blocks/playback';
import type { ShaderScene, skyAt } from '../../blocks/shaderBuffers';
import type { RGB, ShaderPack, StylePack } from '../../blocks/types';
import type { CanvasPiece, TextFrame } from './BlockCanvas';
import { CoverCanvas, type TileImages } from './CanvasTiles';
import { FrameClip, frameClips, LitGlyphs } from './FrameClip';

/** Pack font names to the families the app loads (design/fonts.ts), for the reveal overlay. */
const LOADED_FAMILY: Record<string, string> = { Fredoka: 'Fredoka_600SemiBold', Nunito: 'Nunito_700Bold' };

export function useTextBoxes(pieces: readonly CanvasPiece[], texts: readonly TextFrame[], pack: StylePack) {
  return useMemo<TextBox[]>(
    () =>
      texts.map((t) => ({
        node: t.node,
        x: t.x,
        y: t.y,
        w: t.w,
        h: t.h,
        order: pieces.findIndex((p) => p.id === t.node),
        colour: pack.text[t.colour] ?? Object.values(pack.text)[0],
      })),
    [texts, pieces, pack],
  );
}

interface TextOverlayProps {
  texts: readonly TextFrame[];
  pieces: readonly CanvasPiece[];
  pack: StylePack;
  boxes: TextBox[];
  builder: ReturnType<typeof makeSceneBuilder>;
  moving: Set<string>;
  pb: Playback;
  tiles: TileImages;
  tick: SharedValue<number>;
  w: number;
  h: number;
  B: number;
  scenes: ShaderScene[];
  sky: ReturnType<typeof skyAt>;
  shaderPack: ShaderPack;
  lighting: boolean;
  revealed: Set<string>;
  sampled: Record<string, ReturnType<typeof revealLook>>;
  children?: ReactNode;
}

export function TextOverlay({
  texts,
  pieces,
  pack,
  boxes,
  builder,
  moving,
  pb,
  tiles,
  tick,
  w,
  h,
  B,
  scenes,
  sky,
  shaderPack,
  lighting,
  revealed,
  sampled,
  children,
}: TextOverlayProps) {
  // Non-overlapping text shares one cover canvas. Interleave additional cover
  // canvases only when overlapping frames need different tree-order masks.
  const groups = useMemo(() => {
    const result: { indices: number[]; masks: number[][] }[] = [];
    if (!boxes.length) return result;
    const sorted = boxes.map((_, i) => i).sort((a, b) => boxes[a].order - boxes[b].order);
    for (const i of sorted) {
      const b = boxes[i];
      let group = result[result.length - 1];
      if (
        !group ||
        group.indices.some((j) => {
          const a = boxes[j];
          return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
        })
      ) {
        group = { indices: [], masks: [] };
        result.push(group);
      }
      group.indices.push(i);
    }
    const framed = pieces.filter((p) => p.art.frames?.sheets.length);
    const geometry = new Map<string, number[][]>();
    for (const step of pb.steps) {
      const key = framed.map((p) => (step.frames[p.id] ?? 0) % p.art.frames!.sheets.length).join(',');
      let masks = geometry.get(key);
      if (!masks) {
        // Cycle and ripple affect colour only. Keep tree indices even while
        // moving pieces are painted separately above the text.
        const hits = pieces.map((p) => ({
          id: p.id,
          kind: p.kind ?? 'art',
          x: p.x,
          y: p.y,
          raster: builder.raster(p, { ...step, phase: 0 }),
        }));
        masks = result.map((group) =>
          group.indices.flatMap((i) => {
            const later = hits.slice(boxes[i].order + 1).filter((p) => !moving.has(p.id));
            return coverCells({ ...boxes[i], order: -1 }, later, w, h);
          }),
        );
        geometry.set(key, masks);
      }
      for (const [i, group] of result.entries()) group.masks.push(masks[i]);
      if (!framed.length) break;
    }
    return result;
  }, [boxes, pieces, builder, moving, pb.steps, w, h]);

  const needsCover = groups.some((g) => g.masks.some((mask) => mask.length > 0));

  const inks = useMemo(
    () =>
      texts.map((t, i) => {
        const base = boxes[i].colour;
        if (!lighting || t.lit === 0) return [base];
        const colours = scenes.map((s) =>
          tinted(
            base,
            centreLighting(s, shaderPack, sky, t.x + t.w / 2, t.y + t.h / 2),
            t.lit ?? 1,
            shaderPack.grade.shoulder,
          ),
        );
        // Fixed glyph colours need neither a tick subscription nor a native animated prop.
        return colours.every((c) => c === colours[0]) ? colours.slice(0, 1) : colours;
      }),
    [texts, boxes, lighting, scenes, shaderPack, sky],
  );
  const clips = useMemo(
    () =>
      lighting
        ? boxes.map((box, i) => {
            const group = groups.find((g) => g.indices.includes(i))!;
            return frameClips(box, group.masks, w);
          })
        : [],
    [lighting, boxes, groups, w],
  );

  const font = (f: TextFrame['font']) => {
    const name = f === 'long' ? pack.fonts.long : pack.fonts.short;
    return LOADED_FAMILY[name] ?? name;
  };
  const beneath = (box: TextBox): RGB[] => {
    const out = new Set<RGB>();
    for (let y = Math.max(0, box.y); y < Math.min(h, box.y + box.h); y++)
      for (let x = Math.max(0, box.x); x < Math.min(w, box.x + box.w); x++) {
        const t = pb.tiles[Math.floor(y / TILE) * Math.ceil(w / TILE) + Math.floor(x / TILE)];
        for (const key of t.keys) {
          const d = pb.data.get(key)!;
          const offset = 4 * ((y - t.ty) * t.w + x - t.tx);
          if (d.bytes[offset + 3]) {
            const value = (d.bytes[offset] << 16) | (d.bytes[offset + 1] << 8) | d.bytes[offset + 2];
            out.add(('#' + value.toString(16).padStart(6, '0')) as RGB);
          }
        }
      }
    return [...out];
  };

  return (
    <>
      {groups.map((group, n) => (
        <Fragment key={n}>
          {group.indices.map((i) => {
            const t = texts[i],
              box = boxes[i];
            const key = `${t.node}|${t.x}|${t.y}`;
            const look = revealed.has(key)
              ? lighting
                ? (sampled[key] ?? {
                    plate: pack.reveal.plate,
                    outline: Object.values(pack.text).reduce((a, b) =>
                      contrast(a, pack.reveal.plate) > contrast(b, pack.reveal.plate) ? a : b,
                    ),
                  })
                : revealLook(pack, beneath(box))
              : null;
            const ink = inks[i]?.[0] ?? box.colour;
            const style: TextStyle = {
              fontFamily: font(t.font),
              fontSize: t.size ?? 16,
              fontWeight: t.weight,
              color: lighting && look ? look.outline : ink,
              textAlign: 'center',
            };
            const variants = clips[i];
            const region = variants?.[0]?.rects[0];
            const clipped =
              lighting &&
              !(
                variants.length === 1 &&
                variants[0].rects.length === 1 &&
                region?.w === t.w &&
                region.h === t.h
              );
            const content = (
              <View
                key={key}
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  left: clipped ? 0 : t.x * B,
                  top: clipped ? 0 : t.y * B,
                  width: t.w * B,
                  height: t.h * B,
                  justifyContent: 'center',
                  overflow: 'hidden',
                  backgroundColor: look?.plate,
                }}
              >
                {look && (
                  <View
                    aria-hidden
                    accessible={false}
                    importantForAccessibility="no-hide-descendants"
                    style={{ ...StyleSheet.absoluteFill, justifyContent: 'center' }}
                  >
                    <Text
                      style={[
                        style,
                        { color: look.outline, textShadowColor: look.outline, textShadowRadius: 8 },
                      ]}
                    >
                      {t.text}
                    </Text>
                  </View>
                )}
                {lighting && !look && inks[i].length > 1 ? (
                  <LitGlyphs colours={inks[i]} tick={tick} style={style} text={t.text} />
                ) : (
                  <Text
                    android_hyphenationFrequency="normal"
                    style={[style, look && { textShadowColor: look.outline, textShadowRadius: 2 }]}
                  >
                    {t.text}
                  </Text>
                )}
              </View>
            );
            if (!clipped) return content;
            return (
              <View
                key={key}
                pointerEvents="none"
                accessible
                accessibilityLabel={t.text}
                style={StyleSheet.absoluteFill}
              >
                <View
                  aria-hidden
                  importantForAccessibility="no-hide-descendants"
                  style={StyleSheet.absoluteFill}
                >
                  {clips[i].map((v, j) => (
                    <FrameClip key={j} B={B} box={t} {...v} tick={tick} animated={clips[i].length > 1}>
                      {content}
                    </FrameClip>
                  ))}
                </View>
              </View>
            );
          })}
          {!lighting && needsCover && n < groups.length - 1 && (
            <CoverCanvas tiles={tiles} tick={tick} masks={group.masks} w={w} h={h} B={B} />
          )}
        </Fragment>
      ))}
      {!lighting && (needsCover || children) && (
        <CoverCanvas
          tiles={tiles}
          tick={tick}
          masks={groups[groups.length - 1]?.masks ?? []}
          w={w}
          h={h}
          B={B}
        >
          {children}
        </CoverCanvas>
      )}
    </>
  );
}
