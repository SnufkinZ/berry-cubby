import { sheet } from '../build.ts';
import type { Art, BlockRef, ControlKind, Sheet } from '../types.ts';

function panel(face: BlockRef, edge: BlockRef, ringOnly = false): Sheet {
  const s = sheet(9, 9, (x, y) => {
    if (!x || !y || x === 8 || y === 8) return edge;
    return ringOnly ? null : face;
  });
  return { ...s, stretch: { kind: 'nine', top: 2, right: 3, bottom: 2, left: 3 } };
}

function skin(face: BlockRef, edge: BlockRef): Art {
  return {
    grain: 'block',
    base: [panel(face, edge)],
    states: {
      pressed: { offset: { x: 0, y: 1 } },
      focus: { sheets: [panel(face, 'paint:ink', true)] },
      disabled: { sheets: [panel('stone:chalk', 'planks:ash')], replace: true },
      checked: { sheets: [panel('grass:mint', 'planks:pine')], replace: true },
      selected: { sheets: [panel('stone:jade', edge)], replace: true },
    },
  };
}

const indicators = {
  checkbox: {
    off: ['rrrrrr', 'r....r', 'r....r', 'r....r', 'r....r', 'rrrrrr'],
    on:  ['rrrrrr', 'r..iir', 'ri.i.r', 'r.i..r', 'r....r', 'rrrrrr'],
  },
  switch: {
    off: ['.iiiiiii.', 'iccciiiii', 'iccciiiii', 'iccciiiii', '.iiiiiii.'],
    on:  ['.iiiiiii.', 'iiiiiccci', 'iiiiiccci', 'iiiiiccci', '.iiiiiii.'],
  },
};
const indicatorBlocks: Record<string, BlockRef | undefined> = {
  r: 'planks:ash',
  i: 'paint:ink',
  c: 'paint:cream',
};

/** Higher than a line of a list gets: its middle part is cut to size and never repeats, so there is one indicator, beside the first line of the words. */
const TALLEST = 96;

function toggle(kind: 'checkbox' | 'switch', face: BlockRef, edge: BlockRef): Art {
  const checkbox = kind === 'checkbox';
  const left = checkbox ? 9 : 12;
  const width = left + 4;
  const mark = (checked: boolean, borderOnly = false, border = edge): Sheet => {
    const glyph = indicators[kind][checked ? 'on' : 'off'];
    const s = sheet(width, TALLEST, (x, y) => {
      if (x === 0 || y === 0 || x === width - 1 || y === TALLEST - 1) return border;
      if (borderOnly) return null;
      return indicatorBlocks[glyph[y - 5]?.[x - 2]] ?? face;
    });
    return { ...s, stretch: { kind: 'nine', left, right: 2, top: 1, bottom: 1 } };
  };
  return {
    grain: 'block',
    base: [mark(false)],
    states: {
      checked: { sheets: [mark(true)], replace: true },
      selected: { sheets: [mark(false, true, 'stone:jade')] },
      disabled: { sheets: [mark(false, true, 'planks:ash')] },
      pressed: { offset: { x: 0, y: 1 } },
      focus: { sheets: [mark(false, true, 'paint:ink')] },
    },
  };
}

export const cabinSkins: Record<ControlKind, Art> = {
  button: skin('planks:oak', 'planks:pine'),
  checkbox: toggle('checkbox', 'paint:cream', 'planks:oak'),
  switch: toggle('switch', 'stone:chalk', 'planks:pine'),
  input: skin('paint:cream', 'planks:ash'),
  portal: skin('stone:rose', 'planks:oak'),
};
