import { act, renderHook } from '@testing-library/react-native';
import type { GestureResponderEvent } from 'react-native';
import { art1, tile } from '../../../blocks/build';
import { makeSceneBuilder } from '../../../blocks/playback';
import type { HitPiece, TextBox } from '../../../blocks/hit';
import { WARM_CABIN } from '../../../blocks/packs/warmCabin';
import type { ArrangeGesture } from '../useArrange';
import { useBlockPress } from '../useBlockPress';

jest.mock('@shopify/react-native-skia', () => ({}));
jest.mock('../../layout/RoomFrame', () => ({
  PageScrollEnabled: jest.requireActual('react').createContext(undefined),
}));

it.each([
  { skinned: false, x: 3, lift: false },
  { skinned: true, x: 3, lift: true },
  { skinned: true, x: 18, lift: true },
])('long press with skinned=$skinned at x=$x lifts=$lift', async ({ skinned, x, lift }) => {
  jest.useFakeTimers();
  try {
    const box: TextBox = { node: 'label', x: 0, y: 0, w: 5, h: 2, order: 0, colour: '#111111' };
    const raster = makeSceneBuilder(WARM_CABIN).raster({ id: 'label', hash: 'skin', art: art1(tile(1, 1, 'planks:oak')), x: 0, y: 0 },
      { at: 0, phase: 0, ripple: 0, frames: {} });
    const hits: HitPiece[] = skinned ? [{ id: 'label', kind: 'art', x: 0, y: 0, frameGrip: { w: 7, h: 2 }, raster }] : [];
    const gesture: ArrangeGesture = {
      lift: jest.fn((_point, id, generatedOnly) => id === 'label' && !generatedOnly),
      release: jest.fn(),
      move: jest.fn(),
      cancel: jest.fn(),
    };
    const tap = jest.fn();
    const event = { nativeEvent: { locationX: x, locationY: 0, pageX: x, pageY: 0 } } as GestureResponderEvent;
    const hook = await renderHook(() => useBlockPress(
      3, 1, 10, 10, [box], WARM_CABIN, { current: null }, false, false,
      () => hits, tap, undefined, undefined, undefined, 0, 10, gesture,
    ));
    await act(() => hook.result.current.responder.onResponderGrant(event));
    await act(() => { jest.advanceTimersByTime(499); });
    expect(hook.result.current.revealed.size).toBe(0);
    await act(() => { jest.advanceTimersByTime(1); });
    expect(hook.result.current.revealed).toEqual(new Set(lift ? [] : ['label|0|0']));
    await act(() => hook.result.current.responder.onResponderRelease(event));
    expect(gesture.release).toHaveBeenCalledTimes(lift ? 1 : 0);
    expect(tap).not.toHaveBeenCalled();
    await act(() => { jest.advanceTimersByTime(2000); });
    expect(hook.result.current.revealed.size).toBe(0);
    await hook.unmount();
  } finally {
    jest.useRealTimers();
  }
});
