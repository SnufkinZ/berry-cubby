import { act, renderHook } from '@testing-library/react-native';
import { WARM_CABIN } from '../../../blocks/packs/warmCabin';
import { sampleLook, type Background } from '../persistentLooks';
import { usePersistentLooks } from '../usePersistentLooks';
import type { TextBox } from '../../../blocks/hit';

jest.mock('../persistentLooks', () => ({ sampleLook: jest.fn() }));

it('defers bounded sampling, reuses a background and holds the last look throughout a light change', async () => {
  jest.useFakeTimers();
  const raf = jest.spyOn(global, 'requestAnimationFrame').mockImplementation(cb =>
    Number(setTimeout(() => cb(performance.now()), 16)));
  const cancel = jest.spyOn(global, 'cancelAnimationFrame').mockImplementation(id => clearTimeout(id));
  try {
    const day: Background = [];
    const dusk: Background = [];
    const late: Background = [];
    const boxes: TextBox[] = [{ node: 'note', colour: '#000000', order: 0, x: 0, y: 0, w: 8, h: 10 }];
    const groups = [{ indices: [0], masks: [[]] }];
    const sample = jest.mocked(sampleLook);
    let chunks = 0;
    sample.mockImplementation(function* (_box, _masks, bg) {
      for (let i = 0; i < 10; i++) { chunks++; yield; }
      return { outline: bg === day ? '#000000' : '#FFFFFF' };
    });
    type Props = { bg: Background; changing: boolean; start: number };
    const { result, rerender, unmount } = await renderHook(({ bg, changing, start }: Props) =>
      usePersistentLooks({ boxes, groups, background: bg, pack: WARM_CABIN, B: 3, w: 10, h: 10, scale: 1,
        start, end: 10, enabled: true, changing }),
      { initialProps: { bg: day, changing: false, start: 0 } as Props });
    expect(sample).not.toHaveBeenCalled();
    expect(result.current('note')).toBeUndefined();
    await act(() => { jest.advanceTimersByTime(25); });
    expect(chunks).toBeGreaterThan(0);
    expect(chunks).toBeLessThan(10);
    await act(() => { jest.advanceTimersByTime(300); });
    expect(result.current('note')).toEqual({ outline: '#000000' });
    await rerender({ bg: day, changing: false, start: 10 });
    await rerender({ bg: day, changing: false, start: 0 });
    await act(() => { jest.advanceTimersByTime(300); });
    expect(sample).toHaveBeenCalledTimes(1);

    await rerender({ bg: dusk, changing: true, start: 0 });
    await act(() => { jest.advanceTimersByTime(100); });
    expect(sample).toHaveBeenCalledTimes(1);
    expect(result.current('note')).toEqual({ outline: '#000000' });
    await rerender({ bg: dusk, changing: false, start: 0 });
    expect(result.current('note')).toEqual({ outline: '#000000' });
    await act(() => { jest.advanceTimersByTime(300); });
    expect(result.current('note')).toEqual({ outline: '#FFFFFF' });
    await rerender({ bg: late, changing: false, start: 0 });
    expect(result.current('note')).toBeUndefined();
    await unmount();
    await act(() => { jest.advanceTimersByTime(300); });
    expect(sample).toHaveBeenCalledTimes(2);
  } finally {
    raf.mockRestore();
    cancel.mockRestore();
    jest.useRealTimers();
  }
});
