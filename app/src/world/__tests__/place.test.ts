/**
 * The still picture is the same picture (docs/ui/design_world_engine.md §7.4): drawn
 * for real, with and without light, step by step and from scratch, pressed and at rest.
 */
import type { RenderNode } from '../../protocol';
import { arts, around, engine, lit, looksReady, madeOf, make, measurer, page, pixels, startEngine } from './fixture';

jest.mock('@shopify/react-native-skia', () => jest.requireActual('./skia').realSkia());
jest.mock('react-native-reanimated', () => ({ useDerivedValue: jest.fn(), useSharedValue: jest.fn(), useAnimatedReaction: jest.fn() }));
jest.setTimeout(60000);
beforeAll(startEngine);

it.each([false, true])('shows a pressed control exactly as the whole page drawn with it pressed (power saving: %s)', async (saving) => {
  const place = make();
  await place.show(page(), { ...around, saving });
  await looksReady(place);
  const { w, h, B } = place.shown!;
  const resting = pixels(place);
  expect(place.looks.get('hard')?.picture).toBeTruthy();
  const { sceneFor } = jest.requireActual('../../render/blocks/pageScene');
  const { makePainter } = jest.requireActual('../painter');
  for (const [id, look] of place.looks) {
    if (!look.picture) continue;
    // The whole page once more, by a painter that has kept nothing.
    const { nodes, boxes } = place.shown!;
    const links = jest.requireActual('../../render/blocks/follow').motionLinks('main', nodes).links;
    const scene = sceneFor(boxes, nodes, engine.pack.CALM_CABIN, (hash: string) => arts.get(hash), () => undefined, id, undefined, h, w, false, links);
    const whole = makePainter(engine.pack.CALM_CABIN, engine.pack.CALM_CABIN_SHADER, B, 3)
      .draw({ pieces: scene.pieces.filter((p: { kind?: string }) => p.kind !== 'me'), w, h, hour: around.hour, saving });
    const wanted = Buffer.from(engine.readCells(whole.picture, w, h, B)!);
    const laid = Buffer.from(resting), pressed = Buffer.from(engine.readCells(look.picture, w, h, B)!);
    const { area } = look;
    for (let y = area.y; y < area.y + area.h; y++) pressed.copy(laid, 4 * (y * w + area.x), 4 * (y * w + area.x), 4 * (y * w + area.x + area.w));
    expect([id, laid.equals(wanted)]).toEqual([id, true]);
    expect([id, laid.equals(resting)]).toEqual([id, false]);
    // It is a part of the page, not the page.
    expect(area.w * area.h).toBeLessThan(0.6 * w * h);
  }
  // The label and the can go with the button; the vine that lies over it stays.
  expect(place.shown!.words.find((t) => t.node === 'hard')?.movedBy).toEqual(['hard']);
  expect(place.shown!.words.find((t) => t.node === 'title')?.movedBy).toEqual([]);
});

it('runs nothing for a tree that says the same, and little for a word', async () => {
  const place = make();
  await place.show(page(), around);
  await looksReady(place);
  const { picture } = place.shown!;
  const before = engine.products.productsRun(), looks = new Map(place.looks);
  await place.show(page(), around);
  expect(engine.products.productsRun()).toBe(before);
  const drawn = () => ['tiles', 'light', 'sunlight', 'layout'].map((n) => engine.products.tallies().get(n)?.ran);
  const runs = drawn();
  await place.show(page((n) => n.set('title', { ...n.get('title')!, text: ['Two'] })), around);
  expect(place.shown!.words[0].text).toBe('Two');
  // A word costs a layout and no picture.
  expect(drawn()[3]).toBe(runs[3]! + 1);
  expect(drawn().slice(0, 3)).toEqual(runs.slice(0, 3));
  expect(place.shown!.picture).toBe(picture);
  for (const [id, look] of looks) expect(place.looks.get(id)).toBe(look);
});

it('drops a pressed picture whose surroundings changed and makes it again', async () => {
  const place = make();
  await place.show(page(), { ...around, hour: 21 });
  await looksReady(place);
  const old = place.looks.get('task');
  await place.show(page((n) => n.set('task', { ...n.get('task')!, props: { label: 'Call home', checked: true } })), { ...around, hour: 21 });
  expect(place.looks.get('task')).not.toBe(old);
  await looksReady(place);
  expect(place.looks.get('task')?.picture).toBeTruthy();
});

it('gives way to a newer tree, which is the one that is shown', async () => {
  const place = make();
  const first = place.show(page(), around);
  const second = place.show(page((n) => n.set('title', { ...n.get('title')!, text: ['Later'] })), around);
  expect(await Promise.all([first, second])).toEqual([false, true]);
  expect(place.shown!.words[0].text).toBe('Later');
});

/** The light is slow on a computer without a graphics card, so one control is enough where any will do. */
const few = (n: Map<string, RenderNode>) => n.set('body', { ...n.get('body')!, children: ['title', 'hardness'] });

it('changes to a new light at once: picture, text and pressed looks together', async () => {
  const place = make();
  await place.show(page(few), around);
  await looksReady(place);
  const before = { shown: place.shown, looks: [...place.looks.values()] };
  const seen: { picture: boolean; looks: number }[] = [];
  place.subscribe(() => seen.push({ picture: place.shown !== before.shown, looks: [...place.looks.values()].filter((l) => !before.looks.includes(l)).length }));
  place.surround({ hour: 18 });
  await lit(place, 18);
  await new Promise((r) => setTimeout(r, 20));
  // Told once, with everything new: no moment without a pressed look.
  expect(seen).toEqual([{ picture: true, looks: before.looks.length }]);
  const scratch = make();
  await scratch.show(page(few), { ...around, hour: 18 });
  await looksReady(scratch);
  expect(madeOf(place)).toBe(madeOf(scratch));
  expect(place.shown!.words).toEqual(scratch.shown!.words);
  expect(pixels(place).equals(pixels(scratch))).toBe(true);
});

it('shows a tap in the light that is there while the next is being made', async () => {
  const place = make();
  await place.show(page(few), around);
  await looksReady(place);
  const picture = place.shown!.picture, looks = [...place.looks.values()];
  const runs = () => engine.products.tallies().get('light')!.ran;
  place.surround({ hour: 18 });
  await new Promise((r) => setTimeout(r, 0));
  await place.show(page((n) => few(n).set('title', { ...n.get('title')!, text: ['Two'] })), { ...around, hour: 18 });
  expect(place.shown!.words[0].text).toBe('Two');
  expect(place.lit).toBe(around.hour);
  // The old picture and every pressed look are still right, and still there.
  expect(place.shown!.picture).toBe(picture);
  expect([...place.looks.values()]).toEqual(looks);
  await lit(place, 18);
  expect(place.shown!.words[0].text).toBe('Two');
  expect(place.looks.size).toBe(looks.length);
  const ran = runs();
  // It was lit once for the new hour, and is not lit again for a word.
  await place.show(page(few), { ...around, hour: 18 });
  expect(runs()).toBe(ran);
});

it('is on show for whoever asked, also when power saving is switched while it is made', async () => {
  const place = make();
  const shown = place.show(page(few), around);
  place.surround({ saving: true });
  expect(await shown).toBe(true);
  expect(place.drawn!.scene).toBeUndefined();
});

it('makes everything once more without a moment of nothing', async () => {
  const place = make();
  await place.show(page(few), around);
  await looksReady(place);
  const old = pixels(place), wanted = place.looks.size;
  const again = place.again();
  expect(place.shown).toBeTruthy();
  await again;
  expect(place.looks.size).toBe(wanted);
  expect(pixels(place).equals(old)).toBe(true);
});

it('lays itself out again when the size of the text changed while nobody looked, and only then', async () => {
  const place = make(false);
  await place.show(page(few), { ...around, saving: true });
  const { shown } = place, context = (await measurer()).context();
  await place.refresh();
  expect(place.shown).toBe(shown);
  const { fontScale } = context;
  Object.assign(context, { fontScale: 1.3 });
  try {
    await place.refresh();
    for (let i = 0; i < 1000 && place.shown === shown; i++) await new Promise((r) => setTimeout(r, 2));
    expect(place.shown).not.toBe(shown);
  } finally {
    Object.assign(context, { fontScale });
  }
});
