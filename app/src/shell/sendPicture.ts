/** Getting a picture ready to send: small enough to keep and to pay for, and without the photo's data on where it was taken. */
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

import { newPictureId, picturesOf } from '../agent/appMind';
import { MAX_PICTURES, type PictureData, type PictureRef } from '../agent/pictures/pictures';
import { toBase64 } from '../data/archive';
import { cleanGif, cleanWebp } from './movingPicture';
import { letGo, pictureBytes } from './pictureBytes';

/** The longer side, in pixels: the words on a phone's screenshot can still be read. */
const LONG_SIDE = 1568;
/** A moving picture keeps its frames, up to this size; a larger one is held still. */
const MAX_MOVING = 3 * 1024 * 1024;

export type Kind = 'jpeg' | 'gif' | 'webp' | 'webp-moving' | 'other';

/** By its first bytes: names and types from a keyboard are not to be trusted. */
export function kindOf(b: Uint8Array): Kind {
  const text = (at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpeg';
  if (text(0, 4) === 'GIF8') return 'gif';
  if (text(0, 4) === 'RIFF' && text(8, 4) === 'WEBP') return text(12, 4) === 'VP8X' && b[20] & 2 ? 'webp-moving' : 'webp';
  return 'other';
}

/** Drawn anew, which leaves out everything but the picture itself. */
async function redraw(uri: string, kind: Kind): Promise<{ url: string; w: number; h: number }> {
  const image = await ImageManipulator.manipulate(uri, { maxWidth: LONG_SIDE, maxHeight: LONG_SIDE }).renderAsync();
  // What may be see-through, such as a sticker, would turn black as a JPEG.
  const saved = kind === 'jpeg'
    ? await image.saveAsync({ base64: true, compress: 0.75, format: SaveFormat.JPEG })
    // Safari writes no WebP.
    : await image.saveAsync({ base64: true, compress: 0.85, format: SaveFormat.WEBP }).catch(() => image.saveAsync({ base64: true, format: SaveFormat.PNG }));
  letGo(saved.uri);
  if (!saved.base64) throw new Error('The picture came out empty');
  const type = saved.base64.startsWith('iVBOR') ? 'png' : saved.base64.startsWith('/9j/') ? 'jpeg' : 'webp';
  return { url: `data:image/${type};base64,${saved.base64.replace(/^data:[^,]*,/, '')}`, w: saved.width, h: saved.height };
}

/** `uri` is a copy made for us, and gone afterwards. */
export async function preparePicture(uri: string): Promise<PictureData> {
  try {
    return await prepared(uri);
  } finally {
    letGo(uri);
  }
}

async function prepared(uri: string): Promise<PictureData> {
  const bytes = await pictureBytes(uri);
  const kind = kindOf(bytes);
  const { url, w, h } = await redraw(uri, kind);
  const moving = kind === 'gif' ? 'gif' : kind === 'webp-moving' ? 'webp' : null;
  const clean = !moving || bytes.length > MAX_MOVING ? null : moving === 'gif' ? cleanGif(bytes) : cleanWebp(bytes);
  return clean ? { w, h, url: `data:image/${moving};base64,${toBase64(clean)}`, still: url } : { w, h, url };
}

/** From the album or the camera. Empty when the user backs out; null when the camera is not allowed. */
export async function pickPictures(from: 'album' | 'camera', most = MAX_PICTURES): Promise<string[] | null> {
  if (from === 'camera' && !(await ImagePicker.requestCameraPermissionsAsync()).granted) return null;
  const picked = from === 'camera'
    ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], exif: false })
    : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: true, selectionLimit: most, exif: false });
  if (picked.canceled) return [];
  picked.assets.slice(most).forEach((a) => letGo(a.uri));
  return picked.assets.slice(0, most).map((a) => a.uri);
}

/** Keeps what is about to be sent. All of it, or none. */
export async function keepPictures(drafts: PictureData[]): Promise<PictureRef[]> {
  const store = picturesOf();
  const refs = drafts.map((d) => ({ id: newPictureId(), w: d.w, h: d.h }));
  try {
    for (const [i, d] of drafts.entries()) await store.add(refs[i].id, d);
  } catch (error) {
    await store.remove(refs.map((r) => r.id)).catch(() => undefined);
    throw error;
  }
  return refs;
}
