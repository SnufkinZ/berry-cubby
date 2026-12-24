/**
 * Pictures that outlive the app (docs/ui/design_world_engine.md §5.3): what a place was drawn as is
 * kept on the device under exactly what it was made of. It is only looked up once the live room
 * has said what is there now, so nothing outdated can come from here; it saves the drawing.
 */
import { ImageFormat, Skia, type SkPicture } from '@shopify/react-native-skia';

import { castOf, type Cast } from './cast';
import { files } from './shelfFiles';
import { breathe } from './painter';
import { lump } from './products';
import type { Look } from './words';

/** The files of all places together; the oldest go first. */
const MOST = 16;
/** A picture may be shown first in the light of another step of the day, this many steps away. */
const NEAR_STEPS = 9;
const VERSION = 1;

/** What a picture was made of, without the light. */
export interface Kind { room: string; what: string; saving: boolean; steps: number }
export interface Found { cast: Cast; looks: Record<string, Look>; wall: string | null; exact: boolean; steps: number }
interface Head { at: Cast['at']; px: number; strips: { y: number; rows: number; bytes: number }[]; looks: Record<string, Look>; wall: string | null }

/** 53 bits of a text (cyrb53). */
export function digest(text: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
const stem = ({ room, what, saving }: Kind) => `${VERSION}-${room.replace(/[^\w]/g, '_')}-${digest(what)}-${saving ? 'f' : 'l'}-`;
const nameOf = (kind: Kind) => `${stem(kind)}${kind.steps}`;

/** The picture of exactly this, in this light or, failing that, in a light close to it. */
export async function find(kind: Kind): Promise<Found | null> {
  try {
    const start = stem(kind);
    const near = files.names().filter((n) => n.startsWith(start)).map((name) => ({ name, steps: Number(name.slice(start.length)) }))
      .filter(({ steps }) => Math.abs(steps - kind.steps) <= NEAR_STEPS).sort((a, b) => Math.abs(a.steps - kind.steps) - Math.abs(b.steps - kind.steps))[0];
    if (!near) return null;
    const bytes = await files.read(near.name);
    const long = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0);
    const head = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + long))) as Head;
    const cast: Cast = { at: head.at, px: head.px, strips: [] };
    let from = 4 + long;
    for (const { y, rows, bytes: size } of head.strips) {
      const image = lump('unpack', () => {
        const data = Skia.Data.fromBytes(bytes.slice(from, from + size)), packed = Skia.Image.MakeImageFromEncoded(data);
        // Unpacked here, not where it is first shown.
        const plain = packed?.makeNonTextureImage() ?? null;
        packed?.dispose();
        data.dispose();
        return plain;
      });
      if (!image) throw new Error('A strip could not be read');
      cast.strips.push({ y, rows, image });
      from += size;
      await breathe();
    }
    return { cast, looks: head.looks, wall: head.wall, exact: near.steps === kind.steps, steps: near.steps };
  } catch {
    // A picture that cannot be read is drawn again.
    return null;
  }
}

/** Keeps it, a strip at a time, unless it is there already. */
export async function keep(kind: Kind, picture: SkPicture, size: { w: number; h: number; B: number; px: number }, looks: Record<string, Look>, wall: string | null, stopped: () => boolean): Promise<void> {
  // Without room or memory for it the next opening draws it.
  try { await put(nameOf(kind), picture, size, looks, wall, stopped); } catch { /* Nothing was kept. */ }
}
async function put(name: string, picture: SkPicture, size: { w: number; h: number; B: number; px: number }, looks: Record<string, Look>, wall: string | null, stopped: () => boolean) {
  if (!files.there || files.names().includes(name)) return;
  const at = { x: 0, y: 0, w: size.w, h: size.h }, cast = await castOf(picture, at, size.B, size.px, stopped);
  if (!cast) return;
  const packed: Uint8Array[] = [];
  try {
    for (const { image } of cast.strips) {
      packed.push(lump('pack', () => image.encodeToBytes(ImageFormat.PNG)));
      await breathe();
      if (stopped()) return;
    }
  } finally {
    cast.strips.forEach(({ image }) => image.dispose());
  }
  const head: Head = { at, px: size.px, strips: cast.strips.map(({ y, rows }, i) => ({ y, rows, bytes: packed[i].length })), looks, wall };
  const first = new TextEncoder().encode(JSON.stringify(head)), all = new Uint8Array(4 + first.length + packed.reduce((sum, p) => sum + p.length, 0));
  new DataView(all.buffer).setUint32(0, first.length);
  all.set(first, 4);
  let to = 4 + first.length;
  for (const p of packed) {
    all.set(p, to);
    to += p.length;
  }
  await files.write(name, all);
  files.trim(MOST);
}
