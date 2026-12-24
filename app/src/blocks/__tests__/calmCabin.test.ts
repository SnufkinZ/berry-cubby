import { checkPack } from '../gate';
import { CALM_CABIN, CALM_CABIN_SHADER } from '../packs/calmCabin';
import { WARM_CABIN } from '../packs/warmCabin';
import { patternOffset, patternOffsets } from '../pattern';
import { bareLight, tinted } from '../centreLight';
import { contrast } from '../colour';
import { skyAt } from '../shaderBuffers';

it('passes the pack gate', () => {
  expect(checkPack(CALM_CABIN)).toEqual([]);
});

it('keeps the dark ink readable on both walls and on paper at any hour', () => {
  const walls = ['birch', 'cherry'].map((c) => CALM_CABIN.materials.planks.colours[c].base);
  for (let hour = 0; hour < 24; hour += 0.5) {
    const light = bareLight(skyAt(CALM_CABIN_SHADER, hour), CALM_CABIN_SHADER);
    for (const face of [...walls, CALM_CABIN.materials.paint.colours.cream.base])
      expect(contrast(CALM_CABIN.text.ink, tinted(face, light, 1, CALM_CABIN_SHADER.grade.shoulder))).toBeGreaterThan(4.5);
  }
});

it('gives whole boards one shade, and leaves other packs as they are', () => {
  const rule = CALM_CABIN.materials.planks.pattern!;
  const seen = new Set<number>();
  for (let y = 0; y < 60; y++) for (let x = 0; x < 130; x++) seen.add(patternOffset(rule, x, y, 1));
  expect([...seen].sort()).toEqual([-1, -2, 0, 1]);
  expect([...seen].every((o) => patternOffsets(rule).includes(o))).toBe(true);
  expect(patternOffsets(WARM_CABIN.materials.planks.pattern)).toEqual([-1, 0, 1]);
});
