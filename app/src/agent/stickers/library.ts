/**
 * The user's own stickers (design_agent §4.16): copies of what they liked in
 * the chat, hers or theirs, to send again. One for every character, and a copy
 * of its own: deleting the message, or her redrawing it, changes nothing here.
 */
import type { Files } from '../log/files';
import type { PictureData } from '../pictures/pictures';
import type { SentSticker } from './book';

export type Keepsake = { kind: 'sticker'; sticker: SentSticker } | { kind: 'picture'; picture: PictureData };
export type Kept = Keepsake & { id: string };

export const LIBRARY = 100;

export class StickerLibrary {
  private all: Promise<Kept[]> | null = null;
  /** Changes run one after another, so none is lost. */
  private work: Promise<unknown> = Promise.resolve();
  private readonly listeners = new Set<() => void>();

  /** `dir`, e.g. `agent/library`: one file each, and `index.json` with their order. */
  constructor(private readonly files: Files, private readonly dir: string, private readonly newId: () => string) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  /** Newest first. */
  list(): Promise<Kept[]> {
    this.all ??= this.load().catch((error) => {
      this.all = null;
      throw error;
    });
    return this.all;
  }

  add(item: Keepsake): Promise<'kept' | 'already' | 'full'> {
    return this.change(async (list) => {
      const same = JSON.stringify(essence(item));
      if (list.some((k) => JSON.stringify(essence(k)) === same)) return 'already';
      if (list.length >= LIBRARY) return 'full';
      const id = this.newId();
      await this.files.write(`${this.dir}/${id}.json`, JSON.stringify(item));
      await this.save([{ ...item, id }, ...list]);
      return 'kept';
    });
  }

  remove(id: string): Promise<void> {
    return this.change(async (list) => {
      await this.save(list.filter((k) => k.id !== id));
      await this.files.remove(`${this.dir}/${id}.json`);
    });
  }

  private change<T>(fn: (list: Kept[]) => Promise<T>): Promise<T> {
    const run = this.work.then(async () => fn(await this.list()));
    this.work = run.catch(() => undefined);
    return run;
  }

  private async load(): Promise<Kept[]> {
    const text = await this.files.read(`${this.dir}/index.json`);
    const ids = text ? (JSON.parse(text) as string[]) : [];
    const read = await Promise.all(ids.map(async (id): Promise<Kept[]> => {
      const file = await this.files.read(`${this.dir}/${id}.json`);
      return file ? [{ ...(JSON.parse(file) as Keepsake), id }] : [];
    }));
    return read.flat();
  }

  private async save(list: Kept[]) {
    await this.files.write(`${this.dir}/index.json`, JSON.stringify(list.map((k) => k.id)));
    this.all = Promise.resolve(list);
    this.listeners.forEach((listener) => listener());
  }
}

/** What makes two the same: a sticker's drawing, a picture's bytes. */
const essence = (k: Keepsake) => (k.kind === 'sticker' ? [k.sticker.by, k.sticker.art] : k.picture.url);
