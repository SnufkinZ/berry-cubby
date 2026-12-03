import { parseExpr, parseHandler } from '../expr';
import { exprText, handlerText } from '../exprText';

it.each([
  'a', "'it\\'s \"x\"'", 'a.b?.c[0][d]', '(a + b) * c - (d - e)', 'a - (b + c)', '!(a && b) || c', '(a ?? b) || c', 'a ?? (b && c)',
  'a ? b : c ? d : e', '(a ? b : c) ? d : e', '- -a', '-(a + b)', "f(a, 'b', [1, 2])", "{a: 1, 'b-c': d}.a", '`x ${a + 1} \\` \\${y}`', 'a === undefined ? null : true',
  "fmt.date(d)", "'line\\nbreak'", "a['b-c']", '(a == b) == c', 'a == (b == c)',
])('reads back: %s', (src) => {
  const e = parseExpr(src);
  expect(parseExpr(exprText(e))).toEqual(e);
});

it('writes handlers', () => {
  for (const src of ['save', 'save()', 'setDone(task.id, $event)']) expect(handlerText(parseHandler(src))).toBe(src);
});
