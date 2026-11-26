import { buildBlueprint, compileRoom, emitModule } from '../compile';

const sheet = '<sheet legend="a=planks:walnut">aaa\na.a\naaa</sheet>';
const room = (defs: string, child = '<stack skin="sign"/>') => compileRoom('<template blocks>' + defs + child + '</template>', 'test');

it('compiles sheets, steps, states, support and frames into deterministic installable objects', () => {
  const art = '<art name="sign" steps="0,1" fps="6" support=""><step at="1">' + sheet + '</step>' +
    sheet + '<state name="pressed" offset="0,1" replace/>' + '<frame>' + sheet + '</frame></art>';
  const compiled = room(art);
  const pkg = buildBlueprint(compiled);
  const ref = pkg.arts!.sign;
  expect(ref).toMatch(/^[0-9a-f]{64}$/);
  expect(pkg.artObjects![ref]).toMatchObject({ base: [{ rows: ['aaa','a.a','aaa'] }], steps: { at: [0,1] },
    states: { pressed: { offset: { x: 0, y: 1 }, replace: true } }, frames: { fps: 6 }, support: [] });
  expect(buildBlueprint(compileRoom(art + '<template blocks><stack skin="sign"/></template>', 'test'))).toEqual(pkg);
  expect(emitModule(compiled,'test.room')).toContain(JSON.stringify(pkg));
});

it('validates the official end-anchored boundary and keeps legacy units', () => {
  const child = (w: number) => '<canvas><stack anchor="end" x="0" y="0" w="' + w + '" h="1"/></canvas>';
  expect(room('',child(106)).pages[0].tree.children![0].cell?.anchor).toBe('end');
  expect(() => room('',child(107))).toThrow(/106/);
  expect(() => compileRoom('<template>' + child(106) + '</template>', 'old')).toThrow();
  expect(buildBlueprint(compileRoom('<template><card/></template>', 'old'))).not.toHaveProperty('blocks');
});

it.each([
  ['invalid reference', '<art name="sign">' + sheet.replace('planks:walnut','planks:unknown') + '</art>'],
  ['row width', '<art name="sign">' + sheet.replace('a.a','a.') + '</art>'],
  ['missing legend', '<art name="sign">' + sheet.replace('a.a','a.b') + '</art>'],
  ['empty nine centre', '<art name="sign">' + sheet.replace('<sheet ', '<sheet stretch="nine 2 1 1 1" ') + '</art>'],
  ['half grain', '<art name="sign" grain="half">' + sheet + '</art>'],
  ['duplicate name', ('<art name="sign">' + sheet + '</art>').repeat(2)],
  ['per-cell depth', '<art name="sign">' + sheet.repeat(17) + '</art>'],
  ['step limit', '<art name="sign" steps="' + Array.from({length:13},(_,i)=>i).join(',') + '">' + sheet + '</art>'],
])('rejects %s', (_, def) => { expect(() => room(def)).toThrow(); });

it('rejects undeclared skin names and legacy components and token props', () => {
  expect(() => room('')).toThrow(/unknown art/);
  for (const child of ['<card/>','<button tone="ghost"/>','<canvas><stack/></canvas>']) {
    expect(() => room('',child)).toThrow();
  }
});
