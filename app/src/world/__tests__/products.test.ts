import { forgetLumps, lump, lumpsSeen, product, productsRun, sameJson, tallies } from '../products';

it('runs only for a changed input, and passes an equal result on as the old one', () => {
  const layout = product('t-layout', (text: string) => ({ w: text.length }), sameJson);
  const picture = product('t-picture', (box: { w: number }) => 'picture of ' + box.w);
  const show = (text: string) => picture(layout(text));
  expect(show('one')).toBe('picture of 3');
  const before = productsRun();
  show('one');
  expect(productsRun()).toBe(before);
  // Another word of the same width is laid out, and nothing is drawn for it.
  show('two');
  expect(tallies().get('t-layout')).toMatchObject({ ran: 2, reused: 1 });
  expect(tallies().get('t-picture')).toMatchObject({ ran: 1, reused: 2 });
  expect(show('three')).toBe('picture of 5');
});

it('keeps as many results as it is told to, the last used ones', () => {
  const made: number[] = [];
  const light = product('t-light', (hour: number) => { made.push(hour); return { hour }; }, undefined, 2);
  const ten = light(10);
  light(11);
  expect(light(10)).toBe(ten);
  light(12);
  expect(light(10)).toBe(ten);
  light(11);
  expect(made).toEqual([10, 11, 12, 11]);
});

it('notes how long a piece of work held the thread, also one that fails', () => {
  let now = 0;
  const clock = jest.spyOn(performance, 'now').mockImplementation(() => now);
  forgetLumps();
  lump('t', () => { now += 3; });
  expect(() => lump('t', () => { now += 9; throw new Error('no'); })).toThrow('no');
  expect(lumpsSeen().get('t')).toEqual({ count: 2, longest: 9, over: 1 });
  clock.mockRestore();
});
