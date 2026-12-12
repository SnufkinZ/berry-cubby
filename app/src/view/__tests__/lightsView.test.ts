import { lightLines } from '../lightsView';

const lamp = (id: string, x: number, y: number) => ({
  id, x, y, raster: { w: 2, h: 1, offset: { x: 0, y: 0 }, cells: [{ light: 6 }, { light: 6 }] },
});
const shelf = { id: 'shelf', x: 0, y: 0, raster: { w: 2, h: 1, offset: { x: 0, y: 0 }, cells: [{ light: 0 }, null] } };

it('lists each light as the shader resolves it, and which only glow past the four', () => {
  const pieces = [shelf, lamp('a', 0, 10), lamp('b', 10, 20), lamp('c', 20, 30), lamp('d', 30, 40), lamp('e', 40, 400)];
  const lines = lightLines(pieces, id => (id === 'b' ? { shape: 'spot', reach: 200, cone: 40 } : undefined), 250);
  expect(lines).toHaveLength(5);
  expect(lines[0]).toBe("light a at 1,11: point, reach 42, core 0, falloff 2, strength 1 (its blocks' own light); lights the page");
  expect(lines[1]).toBe('light b at 11,21: spot aim 90° cone 40° edge 0.3, reach 96, core 0, falloff 2, strength 1; lights the page');
  expect(lines[4]).toMatch(/^light e .*only glows: past the 4 lights a page computes$/);
});
