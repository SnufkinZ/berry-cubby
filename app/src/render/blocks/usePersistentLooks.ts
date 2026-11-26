import { useEffect, useMemo, useState } from 'react';
import { plateLook, type RevealLook, type TextBox } from '../../blocks/hit';
import type { StylePack } from '../../blocks/types';
import { sampleLook, type Background, type CoverGroup } from './persistentLooks';

type Results = ReadonlyMap<string, RevealLook>;

interface Request {
  boxes: TextBox[];
  groups: CoverGroup[];
  background: Background;
  backgroundKey?: object;
  pack: StylePack;
  B: number;
  w: number;
  h: number;
  scale: number;
  start: number;
  end: number;
  enabled: boolean;
  changing: boolean;
  selected?: ReadonlySet<string>;
}

type CacheEntry = { masks: number[][]; look: RevealLook };

export function usePersistentLooks({ boxes, groups, background, backgroundKey = background, pack,
  B, w, h, scale, start, end, enabled, changing, selected }: Request) {
  const inputs = useMemo(() => ({ boxes, groups, backgroundKey, pack, B, w, h, scale }),
    [boxes, groups, backgroundKey, pack, B, w, h, scale]);
  const [batch, publish] = useState<{ inputs: typeof inputs; looks: Results }>();
  // A settled replacement can arrive after a transition ends. Retain the old
  // look for each node until its replacement is ready, including that last frame.
  const [hold, setHold] = useState<{ changing: boolean; looks?: Results; pack?: StylePack; resume?: typeof inputs }>({ changing: false });
  if (hold.changing !== changing) {
    setHold(changing ? { changing, looks: batch?.looks, pack: batch?.inputs.pack }
      : { ...hold, changing, resume: inputs });
  }
  const [cache] = useState(() => new WeakMap<StylePack, WeakMap<object, Map<string, CacheEntry>>>());
  useEffect(() => {
    if (!enabled || changing) return;
    let byScene = cache.get(pack);
    if (!byScene) cache.set(pack, byScene = new WeakMap());
    let cacheEntries = byScene.get(backgroundKey);
    if (!cacheEntries) byScene.set(backgroundKey, cacheEntries = new Map());
    const entries = cacheEntries;
    const ready = new Map<string, RevealLook>();
    let dirty = false;
    function* work() {
      for (const group of groups) {
        let hidden: Set<number>[] | undefined;
        for (const i of group.indices) {
          const box = boxes[i];
          if (box.photo || box.y >= end || box.y + box.h <= start) continue;
          if (selected && !selected.has(box.node + '|' + box.x + '|' + box.y)) continue;
          const key = JSON.stringify([box.node, box.x, box.y, box.w, box.h, box.clip, B, w, h, scale]);
          const cached = entries.get(key);
          let look = cached?.masks === group.masks ? cached.look : undefined;
          if (!look) {
            try {
              hidden ??= group.masks.map(mask => new Set(mask));
              look = yield* sampleLook(box, hidden, background, pack, B, w, h, scale);
            } catch {
              look = plateLook(pack);
            }
            if (entries.size >= 256) entries.delete(entries.keys().next().value!);
            entries.set(key, { masks: group.masks, look });
          }
          ready.set(box.node, look);
          dirty = true;
          yield;
        }
      }
    }
    const job = work();
    let raf: number;
    let timer: ReturnType<typeof setTimeout>;
    function schedule() {
      raf = requestAnimationFrame(() => { timer = setTimeout(run, 0); });
    }
    function run() {
      const until = performance.now() + 4;
      let done = false;
      for (let i = 0; i < 4 && performance.now() < until && !done; i++) done = !!job.next().done;
      if (dirty) {
        const completed = new Map(ready);
        publish(old => ({ inputs, looks: old?.inputs === inputs ? new Map([...old.looks, ...completed]) : completed }));
        dirty = false;
      }
      if (!done) schedule();
    }
    schedule();
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      job.return(undefined);
    };
  }, [inputs, boxes, groups, background, pack, B, w, h, scale, start, end, enabled, changing, selected, cache, backgroundKey]);
  return (id: string) => (batch?.inputs === inputs ? batch.looks.get(id) : undefined) ??
    ((changing || hold.resume === inputs) && hold.pack === pack ? hold.looks?.get(id) : undefined);
}
