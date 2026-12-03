/**
 * The render cache (docs/design_her_view.md §4.2): keyed by room, version,
 * page instance, state revision and variant. A committed state or data turn
 * changes the revision, so a ticked task is never read from an old render.
 */
import type { SkyReading } from '../blocks/skyClock';
import type { TrialInstance } from '../engine/host/layer';
import type { Render, Variant } from './trialRender';

const LIMIT = 16;

export interface CacheKey {
  room: string;
  version: number;
  instance: TrialInstance;
  sky?: SkyReading;
  revision: string;
  variant: Variant;
}

const keyOf = (k: CacheKey) => JSON.stringify([k.room, k.version, k.instance.page,
  Object.entries(k.instance.params).sort(([a], [b]) => a.localeCompare(b)), k.revision, k.instance.chrome, k.sky,
  [k.variant.column, k.variant.textScale, k.variant.language, k.variant.pack, k.variant.density]]);

export class RenderCache {
  private entries = new Map<string, Render>();

  get(k: CacheKey): Render | undefined {
    const key = keyOf(k);
    const hit = this.entries.get(key);
    if (hit) {
      this.entries.delete(key);
      this.entries.set(key, hit);
    }
    return hit;
  }

  /** Stores under the revision the render was expanded at, which may be newer than the one looked up. */
  put(k: Omit<CacheKey, 'revision'>, render: Render) {
    this.entries.set(keyOf({ ...k, revision: render.revision }), render);
    while (this.entries.size > LIMIT) this.entries.delete(this.entries.keys().next().value!);
  }

  /** Renders through the cache. `revision` reads the room's current state revision. */
  async through(k: Omit<CacheKey, 'revision'>, revision: () => string, render: () => Promise<Render>): Promise<Render> {
    const hit = this.get({ ...k, revision: revision() });
    if (hit) return hit;
    const fresh = await render();
    this.put(k, fresh);
    return fresh;
  }

  clear() {
    this.entries.clear();
  }
}
