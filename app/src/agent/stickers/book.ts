/**
 * Her sticker book (design_agent §4.15): small pictures she draws in blocks,
 * as she draws in rooms, to send in the chat. A sent sticker is written to
 * the log whole, so redrawing or removing one changes nothing already sent.
 */
import type { Art } from '../../blocks/types';
import type { Files } from '../log/files';

export interface Sticker {
  name: string;
  art: Art;
}
/** One the user sends from their library: who drew it goes with it. */
export interface SentSticker extends Sticker {
  /** The character's id, and her name in English. */
  by: string;
  byName: string;
}
interface Kept extends Sticker {
  /** When she uses it, in her words. */
  feeling: string;
}

export const STICKER_SIDE = 32;
export const STICKER_FRAMES = 12;
export const STICKERS = 60;

export class StickerBook {
  private all: Promise<Kept[]> | null = null;
  constructor(private readonly files: Files, private readonly path: string) {}

  list(): Promise<Kept[]> {
    this.all ??= this.files.read(this.path).then((text) => (text ? (JSON.parse(text) as Kept[]) : [])).catch(() => []);
    return this.all;
  }
  find = async (name: string) => (await this.list()).find((s) => s.name === name);

  /** Puts it in, over one of the same name. */
  async put(sticker: Kept): Promise<void> {
    const list = await this.list();
    const at = list.findIndex((s) => s.name === sticker.name);
    if (at < 0 && list.length >= STICKERS) throw new Error(`Your book is full (${STICKERS}). Remove one first.`);
    await this.save(at < 0 ? [...list, sticker] : list.map((s, i) => (i === at ? sticker : s)));
  }
  async remove(name: string): Promise<boolean> {
    const list = await this.list();
    if (!list.some((s) => s.name === name)) return false;
    await this.save(list.filter((s) => s.name !== name));
    return true;
  }
  /** For what she knows at the start of a conversation; empty without any. */
  async line(): Promise<string> {
    const list = await this.list();
    return list.length ? `Your sticker book (sticker.send): ${list.map((s) => `${s.name} (${s.feeling})`).join('; ')}.` : '';
  }

  private async save(list: Kept[]) {
    await this.files.write(this.path, JSON.stringify(list));
    this.all = Promise.resolve(list);
  }
}
