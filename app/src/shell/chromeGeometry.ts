import { space } from '../design/tokens';
import type { ChromeInsets } from '../protocol';

export const DOCK_HEIGHT = 64;
export const DOCK_GAP = space.m;
export const CHROME_BUTTON = 44;

/** The tallest safe areas a phone has, in points: the checker measures the bands with these (navigation §5.10). */
export const TALLEST_SAFE = { top: 62, bottom: 34 };

export function coveredBlocks(top: number, bottom: number, onBase: boolean, titleHeight: number, block: number): ChromeInsets {
  return {
    top: Math.ceil((top + Math.max(titleHeight, CHROME_BUTTON) + space.s) / block),
    bottom: Math.ceil((bottom + (onBase ? DOCK_GAP + DOCK_HEIGHT : 0)) / block),
  };
}

/** The centre of each equal share of the tablist, measured from its physical left edge. */
export function dockCentre(width: number, count: number, index: number, rtl: boolean) {
  const fromStart = space.s + (width - 2 * space.s) * (index + 0.5) / count;
  return rtl ? width - fromStart : fromStart;
}
