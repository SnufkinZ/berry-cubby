/**
 * The pictures the user sent her (design_agent §4.14): one file each, in her
 * directory, so the archive carries them with her other files. The log and
 * the history name a picture by its id; its bytes are read when needed.
 */
import type { Files } from '../log/files';

/** A picture as a message names it. */
export interface PictureRef {
  id: string;
  /** Pixels, as the model gets it. */
  w: number;
  h: number;
}

/** What a picture's file holds, as data URLs. */
export interface PictureData {
  w: number;
  h: number;
  /** As the user sees it. */
  url: string;
  /** A picture that moves, held still for the model. */
  still?: string;
}

export const MAX_PICTURES = 4;
/** Pictures kept in memory, for the chat. */
const CACHED = 24;
const ID = /^p_[A-Za-z0-9]+$/;

export class PictureStore {
  private readonly cache = new Map<string, Promise<PictureData | null>>();
  /** e.g. `agent/juni/pictures`. */
  constructor(private readonly files: Files, private readonly dir: string) {}

  async add(id: string, data: PictureData): Promise<PictureRef> {
    if (!ID.test(id)) throw new Error('Not a picture id');
    await this.files.write(`${this.dir}/${id}`, JSON.stringify(data));
    this.keep(id, Promise.resolve(data));
    return { id, w: data.w, h: data.h };
  }

  read(id: string): Promise<PictureData | null> {
    if (!ID.test(id)) return Promise.resolve(null);
    const found = this.cache.get(id) ?? this.files.read(`${this.dir}/${id}`).then((text) => (text ? (JSON.parse(text) as PictureData) : null)).catch(() => null);
    this.keep(id, found);
    return found;
  }

  async remove(ids: string[]): Promise<void> {
    for (const id of ids) {
      if (!ID.test(id)) continue;
      this.cache.delete(id);
      await this.files.remove(`${this.dir}/${id}`);
    }
  }

  private keep(id: string, data: Promise<PictureData | null>) {
    this.cache.delete(id);
    this.cache.set(id, data);
    if (this.cache.size > CACHED) this.cache.delete(this.cache.keys().next().value!);
  }
}
