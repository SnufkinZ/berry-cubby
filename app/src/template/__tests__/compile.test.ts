import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

import { compileRoom, CompileError } from '../compile';
import { parseExpr } from '../expr';

const room = (template: string, script = '') => `<template>\n${template}\n</template>\n<script setup>\n${script}\n</script>\n`;
const compile = (template: string, script = '') => compileRoom(room(template, script), 'test');

describe('expression subset (design_renderer §4.1)', () => {
  it.each(['a = 1', 'a++', 'x => x', 'new Date()', 'a.b()', 'obj.constructor', 'a["__proto__"]', '`${a}`.length && b, c', 'f(...xs)'])(
    'rejects %s',
    (src) => {
      expect(() => parseExpr(src)).toThrow();
    },
  );

  it.each(['a.b.c', 'a?.b', 'a[i] + 1', '!done && n > 0', 'x ? y : z', 't("k", { count: n })', 'fmt.date(d, "time")', '[1, 2]', '`${a} / ${b}`'])(
    'accepts %s',
    (src) => {
      expect(() => parseExpr(src)).not.toThrow();
    },
  );
});

describe('room compiler (design_renderer §4.6)', () => {
  it('turns a template into a tree with stable ids and parsed expressions', () => {
    const c = compile(
      `<stack gap="m"><text id="title" role="title">{{ n }} left</text><button @click="add(1)">Add</button></stack>`,
      `const n = useState('n', 0)\nfunction add(k) { n.value += k }`,
    );
    expect(c.bindings).toEqual(['n', 'add']);
    expect(c.pages[0].tree).toMatchObject({
      type: 'stack',
      id: 'n1',
      props: { gap: 'm' },
      children: [
        { type: 'text', id: 'title', text: [{ e: { t: 'id', n: 'n' } }, ' left'] },
        { type: 'button', on: { click: { f: 'add', args: [{ t: 'lit', v: 1 }] } }, text: ['Add'] },
      ],
    });
  });

  it('converts static values by prop kind and reads canvas cells', () => {
    const c = compile(`<canvas rows="10"><button x="1" y="2" w="10" h="7" disabled>Go</button></canvas>`);
    expect(c.pages[0].tree.props).toEqual({ rows: 10 });
    expect(c.pages[0].tree.children![0]).toMatchObject({ cell: { x: 1, y: 2, w: 10, h: 7 }, props: { disabled: true } });
  });

  it('replaces defineProps with the props passed to setup', () => {
    const c = compile(`<text>{{ props.goal }}</text>`, `const props = defineProps({ goal: Number })`);
    expect(c.setupBody).toBe('const props = __props');
  });

  it.each([
    ['an unknown tag', `<div />`, /not a component/],
    ['an unknown prop', `<card size="l" />`, /no prop "size"/],
    ['an invalid token', `<card color="purple" />`, /expected one of/],
    ['an unknown event', `<text @click="f">x</text>`, /no event "click"/],
    ['v-for without :key', `<list><text v-for="i in items">{{ i }}</text></list>`, /needs :key/],
    ['an unknown name', `<text>{{ missing }}</text>`, /unknown name "missing"/],
    ['an assignment in a handler', `<button @click="n = 1">x</button>`, /not allowed/],
    ['v-else without v-if', `<stack><text v-else>x</text></stack>`, /must follow/],
    ['a missing required prop', `<checkbox />`, /needs "label"/],
    ['a canvas child without a cell', `<canvas><card /></canvas>`, /needs x, y, w and h/],
    ['a cell outside 48 columns', `<canvas><card x="40" y="0" w="10" h="2" /></canvas>`, /fit in 48 columns/],
    ['text next to components', `<stack>hi<text>x</text></stack>`, /inside a <text>/],
  ])('rejects %s', (_, template, message) => {
    expect(() => compile(template, 'const n = 1\nconst items = []\nfunction f() {}')).toThrow(CompileError);
    expect(() => compile(template, 'const n = 1\nconst items = []\nfunction f() {}')).toThrow(message);
  });

  it('keeps the generated room modules equal to their sources', () => {
    const app = resolve(__dirname, '../../..');
    expect(() =>
      execFileSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', 'scripts/compile-rooms.mjs', '--check'], {
        cwd: app,
        stdio: 'pipe',
      }),
    ).not.toThrow();
  });
});
