import { WARM_CABIN } from '../../../blocks/packs/warmCabin';
import { plateLook, revealLook, type TextBox } from '../../../blocks/hit';
import { backgroundsOf } from '../backgroundsOf';
import { sampleLook } from '../persistentLooks';
import { snapshotFrame } from '../lightingSnapshot';
import type { LightingFrame } from '../shaderPicture';

jest.mock('../backgroundsOf', () => ({ backgroundsOf: jest.fn() }));
jest.mock('../lightingSnapshot', () => ({ snapshotFrame: jest.fn() }));

it('samples the clipped text in bounded raster tiles and releases its temporary picture on cancellation', () => {
  const picture = { dispose: jest.fn() };
  jest.mocked(snapshotFrame).mockReturnValue(picture as unknown as ReturnType<typeof snapshotFrame>);
  const reader = jest.mocked(backgroundsOf).mockReturnValue(new Set(['#FFFFFF']));
  const box: TextBox = { node: 'note', x: 0, y: 0, w: 100, h: 100, clip: { x: 2, y: 3, w: 30, h: 40 },
    order: 0, colour: '#000000' };
  const frames = [{ regions: [], resting: null }] as unknown as LightingFrame[];
  const masks = [new Set([305])];
  const job = () => sampleLook(box, masks, frames, WARM_CABIN, 4, 100, 100, 2);
  const cancelled = job();
  expect(reader).not.toHaveBeenCalled();
  cancelled.next();
  expect(reader).toHaveBeenCalledWith({ x: 2, y: 3, w: 8, h: 8 }, picture, 4, 100, 100, masks[0], 2, 'raster');
  cancelled.return(plateLook(WARM_CABIN));
  expect(picture.dispose).toHaveBeenCalledTimes(1);
  const finished = job();
  let step = finished.next();
  while (!step.done) step = finished.next();
  expect(step.value).toEqual(revealLook(WARM_CABIN, ['#FFFFFF']));
  expect(picture.dispose).toHaveBeenCalledTimes(2);
});
