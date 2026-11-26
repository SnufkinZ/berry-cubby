import { contrastFindings, worstFrameContrast } from '../shaderContrast';

const samples = [
  { hour: 12, light: 0.5, ratio: 8 },
  { hour: 18, light: 0.9, ratio: 3.8 },
  { hour: 0, light: 0.2, ratio: 1.7 },
];

it.each(['official', 'pack', 'authored'] as const)('classifies the actual incident extremes for %s', source => {
  expect(contrastFindings('note', false, source, samples)).toEqual([
    { node: 'note', exposure: 'brightest', severity: source === 'authored' ? 'warning' : 'error',
      hour: 18, ratio: 3.8, minimum: 4.5 },
    { node: 'note', exposure: 'darkest', severity: 'advice', hour: 0, ratio: 1.7, minimum: 4.5 },
  ]);
  expect(contrastFindings('note', true, source, samples).map(f => f.severity)).toEqual(['advice']);
});

it('uses the worst covered background after considering fill and decoration at each location', () => {
  expect(worstFrameContrast(['#ffffff', '#000000'], ['#ffffff'])).toBe(1);
  expect(worstFrameContrast(['#ffffff', '#000000'], ['#ffffff', '#000000'])).toBe(21);
  expect(contrastFindings('note', false, 'official', [{hour: 8, light: 1, ratio: 4.5}])).toEqual([]);
});
