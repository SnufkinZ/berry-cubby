import { frameCellCommit } from '../frameCellCommit';

afterEach(() => jest.restoreAllMocks());

it('commits the last cell of each display frame, including a coalesced release', () => {
  let run!: (timestamp: number) => void;
  const request = jest.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((callback) => {
    run = callback;
    return 10;
  });
  const cancel = jest.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation(() => {});
  const move = jest.fn();
  const cells = frameCellCommit(move);
  cells.push(1, 3);
  cells.push(3, 3);
  cells.push(5, 4);
  expect(request).toHaveBeenCalledTimes(1);
  expect(move).not.toHaveBeenCalled();
  run(16);
  expect(move.mock.calls).toEqual([[5, 4]]);
  cells.push(6, 4);
  run(32);
  expect(move.mock.calls).toEqual([
    [5, 4],
    [6, 4],
  ]);
  cells.push(7, 4);
  cells.cancel();
  expect(cancel).toHaveBeenCalledWith(10);
});
