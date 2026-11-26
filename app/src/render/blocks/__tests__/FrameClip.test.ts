import { frameClips } from '../FrameClip';

// Only exercise clip geometry. Native animation hooks are not used by frameClips.
jest.mock('react-native-reanimated', () => ({}));

describe('text cover clips', () => {
  it('keeps a partially covered note static while its neighbour changes', () => {
    const note = { x: 1, y: 1, w: 3, h: 2 };
    // In the eight-cell row, cells 10 and 18 cover the centre column of the note.
    const masks = [
      [10, 18, 12],
      [10, 18, 13],
      [10, 18],
    ];
    expect(frameClips(note, masks, 8)).toEqual([
      {
        ticks: [0, 1, 2],
        rects: [
          { x: 0, y: 0, w: 1, h: 2 },
          { x: 2, y: 0, w: 1, h: 2 },
        ],
      },
    ]);
  });

  it('selects each adjacent note’s visible cells on the same animation tick', () => {
    const left = { x: 1, y: 1, w: 2, h: 1 };
    const right = { x: 4, y: 1, w: 2, h: 1 };
    const masks = [
      [9, 12],
      [10, 13],
      [9, 13],
    ];
    const firstCell = { x: 0, y: 0, w: 1, h: 1 };
    const secondCell = { x: 1, y: 0, w: 1, h: 1 };
    expect(frameClips(left, masks, 8)).toEqual([
      { ticks: [0, 2], rects: [secondCell] },
      { ticks: [1], rects: [firstCell] },
    ]);
    expect(frameClips(right, masks, 8)).toEqual([
      { ticks: [0], rects: [secondCell] },
      { ticks: [1, 2], rects: [firstCell] },
    ]);
  });
});
