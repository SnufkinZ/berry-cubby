/**
 * The wall while its score plays (docs/design_music.md §4.4): which page
 * each wall of a room shows, and where its light stands, from the player's
 * clock.
 */
import { useCallback, useEffect, useState } from 'react';
import type { Art } from '../blocks/types';
import { musicPosition, musicState, useMusic } from './music';
import { wallLayoutByHash, wallLayoutsIn, wallLightX, wallPageArt, wallPageAt, type Wall, type WallLayout } from './wallArt';

const NONE: ReadonlyMap<string, number> = new Map();
const sounding = (l: WallLayout) => {
  const m = musicState();
  return (m.status === 'playing' || m.status === 'paused') && m.room === l.room && m.name === l.score && m.text === l.text;
};

/** The art a room's playing walls show now, by the hash of their first page; undefined for the first page. */
export function useWallPages(room: string): (hash: string) => Art | undefined {
  const music = useMusic();
  const active = music.room === room && (music.status === 'playing' || music.status === 'paused');
  const [pages, setPages] = useState(NONE);
  useEffect(() => {
    if (!active) return;
    let frame = 0;
    const tick = () => {
      const now = musicPosition();
      const next = new Map<string, number>();
      for (const [hash, l] of wallLayoutsIn(room)) if (sounding(l)) next.set(hash, wallPageAt(l, now));
      setPages((old) => (old.size === next.size && [...next].every(([h, p]) => old.get(h) === p) ? old : next));
      if (musicState().status === 'playing') frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [active, room, music.status, music.name, music.text]);
  const shown = active ? pages : NONE;
  return useCallback((hash: string) => {
    const page = shown.get(hash);
    const l = page ? wallLayoutByHash(hash) : undefined;
    return l && page ? wallPageArt(l, page) : undefined;
  }, [shown]);
}

/** Where a wall's light stands now, in blocks from its left edge, or null when its score is not sounding. */
export const wallLight = (wall: Wall): number | null => (sounding(wall.layout) && musicState().status === 'playing' ? wallLightX(wall.layout, musicPosition()) : null);
