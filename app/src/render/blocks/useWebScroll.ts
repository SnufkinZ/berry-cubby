import { useEffect, type RefObject } from 'react';
import { Platform, type ScrollViewInstance } from 'react-native';

/** Browsers supply touch and wheel scrolling. A desktop mouse can also drag the room. */
export function useWebScroll(view: RefObject<ScrollViewInstance | null>, B: number, onRest: (row: number) => void) {
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const el = view.current;
    if (!(el instanceof HTMLElement)) return;
    const settle = () => {
      const row = Math.round(el.scrollTop / B);
      if (Math.abs(row * B - el.scrollTop) > 0.5) el.scrollTop = row * B;
      onRest(row);
    };
    let start: number | undefined;
    let last = 0;
    let dragging = false;
    const down = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.button !== 0 || !(e.target instanceof Element)) return;
      if (e.target.closest('[data-testid="block-scroll-region"]') !== el || e.target.closest('input,textarea')) return;
      start = e.clientY;
      last = start;
      dragging = false;
    };
    const move = (e: PointerEvent) => {
      if (start === undefined || !(e.buttons & 1)) return;
      if (!dragging && Math.abs(start - e.clientY) < 8) return;
      dragging = true;
      let delta = last - e.clientY;
      last = e.clientY;
      for (let ancestor: HTMLElement | null = el; ancestor && Math.abs(delta) >= 1; ancestor = ancestor.parentElement) {
        if (!/auto|scroll/.test(getComputedStyle(ancestor).overflowY)) continue;
        const before = ancestor.scrollTop;
        ancestor.scrollTop += delta;
        delta -= ancestor.scrollTop - before;
      }
      e.preventDefault();
    };
    const up = () => {
      if (start !== undefined && dragging) settle();
      start = undefined;
      dragging = false;
    };
    let timer: ReturnType<typeof setTimeout>;
    const scrolled = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { if (!dragging || start === undefined) settle(); }, 120);
    };
    el.addEventListener('scroll', scrolled);
    el.addEventListener('pointerdown', down);
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      clearTimeout(timer);
      el.removeEventListener('scroll', scrolled);
      el.removeEventListener('pointerdown', down);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
  }, [view, B, onRest]);
}
