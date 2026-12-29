import { art1, tile } from '../../blocks/build';
import type { PatchOp } from '../../blocks/overlay';
import { WARM_CABIN } from '../../blocks/packs/warmCabin';
import type { Art, Sheet } from '../../blocks/types';
import { DataStore } from '../../data/store';
import { testDatabase } from '../../data/__tests__/nodeSqlite';
import { createEngine } from '../../engine/host/layer';
import { wasmCore } from '../../engine/__tests__/wasmCore';
import { RoomHistory } from '../../history/RoomHistory';
import { openBlueprint, packageFromDocument } from '../../history/packages';
import type { Actor, Provenance, RoomDocument } from '../../history/types';
import { rooms } from '../../rooms/generated';
import { arrangeRoom } from '../../shell/arrangeRoom';
import { TALLEST_SAFE, coveredBlocks } from '../../shell/chromeGeometry';
import { buildBlueprint, compileRoom } from '../../template/compile';
import { fakeMeasurer } from '../../view/__tests__/fakeMeasurer';
import { createTrialRender, variantFor, type Render } from '../../view/trialRender';
import { createChecker } from '../checker';
import { createCodeTrial } from '../codeTrial';
import { herScript } from '../../template/script';
import { classify } from '../classify';
import { findingLine, findingLines, type Finding } from '../findings';
import { checkLayout, litFindings, type LitContrast } from '../layer3';
import { checkIcon, checkScores, nearestBlocks } from '../layer2';

const wasm = wasmCore();
afterAll(() => wasm.close());

function world(template: string, { script = '', timeoutMs, measure = true, lit }: { script?: string; timeoutMs?: number; measure?: boolean; lit?: (r: Render) => Promise<LitContrast[]> } = {}) {
  const db = testDatabase();
  const store = new DataStore(() => db.connection);
  const history = new RoomHistory(store);
  const engine = createEngine(wasm.core, {}, undefined, store);
  const m = fakeMeasurer();
  const measurer = async () => {
    if (!measure) throw new Error('no host');
    return m;
  };
  const trial = createTrialRender({ expand: r => engine.expand(r), measurer });
  const room = 'board';
  openBlueprint(history, buildBlueprint(compileRoom(`<template blocks>${template}</template><script setup>${script}</script>`, room)), true);
  let renders = 0;
  const acts: (string | undefined)[] = [];
  const checker = createChecker({
    head: r => history.head(r), pins: r => history.pins(r), provenance: (r, n) => history.provenance(r, n),
    pack: async () => (await measurer()).context().pack,
    render: ({ variant, page, params, document, room: id }) => {
      renders++;
      return trial.render({ room: id, document, instance: { page, params }, variant: variantFor(variant, m.context()) });
    },
    tryCode: createCodeTrial(r => { acts.push(r.acts?.[0]?.node); return engine.expand(r); }, async r => ({ instance: { page: r.page, params: r.params } })),
    ...(timeoutMs !== undefined && { timeoutMs }),
    ...(lit && { lit }),
  });
  const check = (ops: PatchOp[], actor: Actor = 'her', base = history.head(room).version, id = 'p') =>
    checker.check({ room, base, patch: { id, ops }, actor, herRoom: false });
  const render = (variant: 'current' | 'narrow' = 'current') =>
    trial.render({ room, document: history.head(room).document, instance: { page: 'main', params: {} }, variant: variantFor(variant, m.context()) });
  return { history, checker, check, render, room, store, acts, renders: () => renders };
}
const codes = (r: { errors: Finding[]; warnings: Finding[] }) => [...r.errors, ...r.warnings].map(f => f.code);
const art = (over: Partial<Sheet> = {}, rest: Partial<Art> = {}): Art => ({ grain: 'block', base: [{ w: 2, h: 1, legend: { a: 'wool:cream' }, rows: ['aa'], ...over }], ...rest });
const put = (a: Art): PatchOp[] => [{ op: 'art.put', name: 'u.p.1', art: a }];
const FLOW = '<stack id="root"><text-frame id="t">Hello</text-frame><button id="b" @click="go">Go</button></stack>';
const GO = 'function go(){}';

describe('layer 1', () => {
  it('refuses a stale base, a bad operation and, for her only, a pinned node', async () => {
    const w = world('<canvas id="c"><stack id="a" x="0" y="0" w="6" h="5" /></canvas>');
    const move: PatchOp[] = [{ op: 'move', node: 'a', at: { cell: { x: 9, y: 7, w: 6, h: 5 } } }];
    expect(codes(await w.check(move, 'her', 7))).toEqual(['stale']);
    expect(codes(await w.check([{ op: 'remove', node: 'nope' }]))).toEqual(['missing-target']);
    expect(codes(await w.check([{ op: 'move', node: 'a', at: { last: true } }]))).toEqual(['bad-place']);
    expect(w.renders()).toBe(0);
    w.history.pin({ room: w.room, node: 'a', pinned: true });
    const hers = await w.check(move, 'her');
    expect(hers.ok).toBe(false);
    expect(hers.errors.map(findingLine)).toEqual(['✗ [1] a: the user pinned it. Leave it as it is, or ask the user.']);
    expect((await w.check(move, 'user')).ok).toBe(true);
    expect(w.history.head(w.room).version).toBe(1);
  });
});

describe('layer 2', () => {
  it.each<[string, PatchOp[], string]>([
    ['unknown-block', put(art({ legend: { a: 'wool:teal' } })), '✗ [2] art "u.p.1": sheet 1 row 1: wool has no colour "teal". Nearest: wool:robin, wool:mint, wool:pine.'],
    ['bad-sheet', put(art({ rows: ['a'] })), '✗ [2] art "u.p.1": sheet 1 is not a 2×1 rectangle. Give it 1 rows of 2 characters.'],
    ['bad-sheet', put(art({ rows: ['az'] })), '✗ [2] art "u.p.1": sheet 1 row 1: "z" is not in the legend. Add "z" to the legend or use ".".'],
    ['grain', put(art({}, { grain: 'half' })), '✗ [2] art "u.p.1": its grain is "half". Use grain "block".'],
    ['variant-missing', put(art({}, { states: { pressed: { replace: true } } })), '✗ [2] art "u.p.1": state pressed replaces the art with nothing. Draw that state.'],
    ['variant-missing', put(art({}, { steps: { at: [0, 1], sheets: [[], []] } })), '✗ [2] art "u.p.1": step 0 has no sheets. Draw that step.'],
    ['depth', put({ grain: 'block', base: Array.from({ length: 17 }, () => art().base[0]) }), '✗ [2] art "u.p.1": 17 sheets cover one cell. Use at most 16.'],
    ['unknown-prop', [{ op: 'set', node: 't', props: { shiny: true } }], '✗ [2] t: text-frame has no prop "shiny".'],
    ['bad-value', [{ op: 'set', node: 't', props: { size: 'huge' } }], '✗ [2] t: size: expected one of display, title, body, caption.'],
    ['bad-value', [{ op: 'set', node: 'root', props: { skin: 'nope' } }], '✗ [2] root: skin names art "nope", which this room does not have. Available: none.'],
    ['unknown-type', [{ op: 'add', parent: 'root', at: { last: true }, node: { type: 'sofa', id: 'u.p.1' } }], '✗ [2] u.p.1: "sofa" is not a component.'],
    ['one-me', [1, 2].map((n): PatchOp => ({ op: 'add', parent: 'root', at: { last: true }, node: { type: 'me', id: `u.p.${n}` } })), '✗ [2] u.p.2: page main has 2 me nodes. Keep one.'],
  ])('%s is an error', async (code, ops, line) => {
    const w = world(FLOW, { script: GO });
    const r = await w.check(ops);
    expect(r.ok).toBe(false);
    expect(codes(r)).toContain(code);
    expect(r.errors.map(findingLine).some(l => l.startsWith(line))).toBe(true);
    expect(w.renders()).toBe(0);
  });

  it('warns about data steps that look alike and text not recommended on its skin, without blocking', async () => {
    const w = world(FLOW, { script: GO });
    const steps = await w.check(put(art({}, { steps: { at: [0, 1], sheets: [art().base, art({ rows: ['a.'] }).base] } })));
    expect(steps.ok).toBe(true);
    expect(steps.warnings.map(findingLine)).toEqual(['⚠ [2] art "u.p.1": steps 0 and 1 differ by 1 blocks. Change at least 12.']);
    const dark = Object.entries(WARM_CABIN.textOn).find(([k, v]) => k.includes(':') && !v.includes(WARM_CABIN.page.text))![0];
    const skin = art1(tile(3, 3, dark));
    skin.base[0].stretch = { kind: 'nine', left: 1, right: 1, top: 1, bottom: 1 };
    const r = await w.check([...put(skin), { op: 'set', node: 'root', props: { skin: 'u.p.1' } }]);
    expect(r.warnings.map(f => f.code)).toContain('pairing');
  });

  it('warns about a light set past its range, and draws it clamped', async () => {
    const w = world('<canvas id="c"><stack id="a" x="0" y="0" w="6" h="5" /></canvas>');
    const r = await w.check([{ op: 'set', node: 'a', props: { light: 'spot', 'light-reach': 200, 'light-cone': 60 } }]);
    expect(r.ok).toBe(true);
    expect(r.warnings.filter(f => f.code === 'light-range').map(findingLine)).toEqual([
      '⚠ [2] a: light-reach 200 is past what a light may set, so it is drawn as 96. Set it to 96 to say what is drawn.',
    ]);
  });

  it('suggests the same nearest blocks every time', () => {
    expect(nearestBlocks(WARM_CABIN, 'wol:berry')[0]).toBe('wool:berry');
    expect(nearestBlocks(WARM_CABIN, 'wool:teal')).toEqual(nearestBlocks(WARM_CABIN, 'wool:teal'));
  });

  it('reads every score the change puts, and names its line', () => {
    const room = (scores: Record<string, string>): RoomDocument => ({ blocks: true, pages: [], arts: {}, script: '', scores });
    expect(checkScores(room({}), room({ rain: 'C D E F |' }))).toEqual([]);
    const found = checkScores(room({ rain: 'C D |' }), room({ rain: 'C D |', storm: 'T:x\nV:1 name=kazoo\nC & |' }));
    expect(found.map((f) => [f.code, f.severity, f.score, f.line])).toEqual([
      ['unknown-instrument', 'error', 'storm', 2],
      ['score-syntax', 'error', 'storm', 3],
    ]);
    expect(findingLine(found[1])).toBe('✗ [2] score "storm" line 3: voice 1: unknown symbol "&".');
  });

  it('warns about an icon of many blocks only when the change sets it or redraws it', () => {
    const room = (icon: Art | undefined, title = 'Garden'): RoomDocument =>
      ({ blocks: true, pages: [], arts: icon ? { 'u.p.1': icon } : {}, script: '', title, ...(icon && { icon: 'u.p.1' }) });
    const one = art({ legend: { a: 'wool:cocoa' }, rows: ['aa'] });
    const two = art({ legend: { a: 'wool:cocoa', b: 'wool:mint' }, rows: ['ab'] });
    expect(checkIcon(room(undefined), room(one))).toEqual([]);
    const [found, ...rest] = checkIcon(room(undefined), room(two));
    expect(rest).toEqual([]);
    expect(found).toMatchObject({ layer: 2, code: 'icon-colours', severity: 'warning', art: 'u.p.1' });
    expect(found.message).toContain('wool:cocoa, wool:mint');
    expect(checkIcon(room(two), room(two, 'Garden 2'))).toEqual([]);
    expect(checkIcon(room(one), room(two))).toHaveLength(1);
  });
});

describe('layer 3', () => {
  const ART = '<art name="block"><sheet legend="a=planks:oak">' + Array.from({ length: 16 }, () => 'a'.repeat(16)).join('\n') + '</sheet></art>';
  const touch: PatchOp[] = [{ op: 'set', node: 'root', props: { 'prefer-not-to-move': true } }];
  const board = (inner: string) => `${ART}<canvas id="root">${inner}</canvas>`;

  it.each<[string, string, string, string]>([
    ['skin-fit', `${ART}<stack id="root"><stack id="s" skin="block"><text-frame id="t">A long line of text that is wider than the skin</text-frame></stack></stack>`, 'error', '✗ [3] s: its skin is 16×16'],
    ['control-covered', board('<button id="b" x="0" y="0" w="20" h="16" @click="go">Go</button><stack id="a" art="block" x="2" y="0" w="16" h="16" />'), 'error', '✗ [3] b at'],
    ['control-covered', board('<button id="b" x="0" y="0" w="20" h="16" @click="go">Go</button><tap-area id="a" x="2" y="0" w="16" h="16" @tap="go" />'), 'error', '✗ [3] b: tap area a overlaps its tap box. Move a away or behind b.'],
    ['me-covered', board('<me id="m" x="0" y="0" w="21" h="21" /><tap-area id="a" x="10" y="10" w="16" h="16" @tap="go" />'), 'error', '✗ [3] a: this tap area overlaps m. Move it away from m.'],
    ['containment', board('<stack id="s" x="0" y="0" w="4" h="4"><button id="b" @click="go">Go</button></stack>'), 'error', '✗ [3] b: its'],
    ['text-covered', board('<text-frame id="t" x="0" y="0" w="20" h="8">Hello</text-frame><stack id="a" art="block" x="0" y="0" w="16" h="16" />'), 'warning', '⚠ [3] t at'],
    ['contrast', board('<text-frame id="t" x="0" y="0" w="20" h="8" colour="' + Object.keys(WARM_CABIN.text).find(k => k === 'paper') + '">Hello</text-frame>'), 'warning', '⚠ [3] t: paper text is'],
  ])('%s', async (code, template, severity, line) => {
    const w = world(template, { script: GO });
    const r = await w.check(touch);
    const found = [...r.errors, ...r.warnings].filter(f => f.code === code);
    expect(found.map(f => f.severity)).toContain(severity);
    expect(found.map(findingLine).some(l => l.startsWith(line))).toBe(true);
    expect(found.every(f => f.fix)).toBe(true);
    expect(r.ok).toBe(severity === 'warning');
  });

  it('warns when the canvas is too narrow, in the variant where it happens', async () => {
    const w = world('<canvas id="root"><stack id="a" x="0" y="0" w="10" h="5" /></canvas>');
    const r = await w.check([{ op: 'move', node: 'a', at: { cell: { x: 115, y: 0, w: 10, h: 5 } } }], 'user');
    expect(r.ok).toBe(true);
    expect(r.warnings.map(f => [f.code, f.variant])).toEqual([['canvas-width', 'narrow']]);
    expect(r.checked).toEqual(['current', 'narrow']);
  });

  it('reports boxes too small for their text or a finger', async () => {
    const w = world(FLOW, { script: GO });
    for (const variant of ['current', 'narrow'] as const) {
      const r = await w.render(variant);
      const squeezed: Render = { ...r, boxes: r.boxes.map(b => b.id !== 'b' ? b : { ...b, w: 5, h: 5, content: { ...b.content, w: 2, h: 5 } }) };
      const lines = checkLayout(squeezed, variant, 'main').map(findingLine);
      expect(lines.some(l => l.startsWith(`✗ [3] b (${variant}): the label "Go" overflows its frame by`))).toBe(true);
      expect(lines.some(l => l.startsWith(`✗ [3] b (${variant}): its tap box is 5×5 blocks.`))).toBe(true);
    }
  });

  it('warns about text and controls under the bars, at most three a page', async () => {
    const r = await world(FLOW, { script: GO }).render('current');
    const lines = (chrome: Render['chrome'], screenRows?: number) =>
      checkLayout({ ...r, ...(chrome && { chrome }), ...(screenRows && { screenRows }) }, 'current', 'main').filter(f => f.code === 'under-chrome');
    expect(lines(undefined)).toEqual([]);
    expect(lines({ top: 0, bottom: 0 }, 400)).toEqual([]);
    const top = lines({ top: 400, bottom: 0 });
    expect(top.map(f => [f.node, f.severity])).toEqual([['t', 'warning'], ['b', 'warning']]);
    expect(top[0].fix).toMatch(/"clear":"chrome"/);
    const foot = lines({ top: 0, bottom: r.boxes[0].h }, r.boxes[0].h);
    expect(foot.map(f => f.node)).toEqual(['t', 'b']);
    expect(foot[0].message).toMatch(/bottom bar/);
    // A page longer than the window scrolls past the bottom bar.
    expect(lines({ top: 0, bottom: 5 }, 1)).toEqual([]);
    const many = await world(`<stack id="root">${[1, 2, 3, 4, 5].map(i => `<text-frame id="t${i}">Line</text-frame>`).join('')}</stack>`).render('current');
    expect(checkLayout({ ...many, chrome: { top: 400, bottom: 0 } }, 'current', 'main').filter(f => f.code === 'under-chrome')).toHaveLength(3);
  });

  it('reports a page that cannot be rendered, measured or finished in time', async () => {
    const broken = world('<stack id="root"><text-frame id="t">{{ boom() }}</text-frame></stack>', { script: 'function boom(){ throw new Error("nope") }' });
    expect(codes(await broken.check(touch))).toEqual(['render-failed']);
    const unmeasured = world(FLOW, { script: GO, measure: false });
    expect(codes(await unmeasured.check(touch))).toEqual(['unverified']);
    const slow = world(FLOW, { script: GO, timeoutMs: 0 });
    expect(codes(await slow.check(touch))).toEqual(['timeout']);
  });
});

it('finds nothing wrong with the bundled rooms', async () => {
  for (const id of ['today', 'me'] as const) {
    const db = testDatabase(), store = new DataStore(() => db.connection), history = new RoomHistory(store);
    openBlueprint(history, rooms[id], id !== 'me');
    const engine = createEngine(wasm.core, {}, undefined, store), m = fakeMeasurer();
    const trial = createTrialRender({ expand: r => engine.expand(r), measurer: async () => m });
    const { document } = history.head(id);
    for (const p of document.pages)
      for (const v of ['current', 'narrow'] as const)
        expect(checkLayout(await trial.render({ room: id, document, instance: { page: p.name, params: {}, chrome: coveredBlocks(TALLEST_SAFE.top, TALLEST_SAFE.bottom, true, 0, 3) }, variant: variantFor(v, m.context()) }), v, p.name).map(findingLine)).toEqual([]);
    expect(packageFromDocument(id, document).blocks).toBe(true);
  }
});

it('finds nothing wrong with Today when goals hang on the wall and the list is long', async () => {
  const db = testDatabase(), store = new DataStore(() => db.connection), history = new RoomHistory(store);
  openBlueprint(history, rooms.today, true);
  const add = (type: 'task' | 'goal', title: string) => expect(store.act({ key: type + title, write: { op: 'create', type, owner: 'user', fields: { title, done: false } } }).ok).toBe(true);
  for (let i = 0; i < 25; i++) add('task', 'Tidy up the notes from the weekly meeting before Friday ' + i);
  for (const title of ['Learn to play the guitar', 'Run three times a week', 'Read three books']) add('goal', title);
  const engine = createEngine(wasm.core, {}, undefined, store), m = fakeMeasurer();
  const trial = createTrialRender({ expand: r => engine.expand(r), measurer: async () => m });
  const seen = await trial.render({ room: 'today', document: history.head('today').document, instance: { page: 'main', params: {}, chrome: coveredBlocks(TALLEST_SAFE.top, TALLEST_SAFE.bottom, true, 0, 3) }, variant: variantFor('current', m.context()) });
  expect([...seen.labels.values()].map(l => l.text)).toEqual(expect.arrayContaining(['Read three books', 'rooms.today.more']));
  expect(checkLayout(seen, 'current', 'main').map(findingLine)).toEqual([]);
});

it('lists errors first, and counts what does not fit in 20 lines', () => {
  const f = (severity: Finding['severity'], node: string): Finding => ({ layer: 3, code: 'contrast', severity, node, message: 'm.' });
  const lines = findingLines([f('error', 'e')], Array.from({ length: 24 }, (_, i) => f('warning', 'w' + i)));
  expect(lines).toHaveLength(21);
  expect(lines[0]).toBe('✗ [3] e: m.');
  expect(lines[20]).toBe('… 5 more');
});

it('lists advice after the warnings, in at most 5 lines of its own', () => {
  const f = (severity: Finding['severity'], node: string): Finding => ({ layer: 3, code: 'contrast', severity, node, message: 'm.' });
  const lines = findingLines([], Array.from({ length: 21 }, (_, i) => f('warning', 'w' + i)), Array.from({ length: 7 }, (_, i) => f('advice', 'a' + i)));
  expect(lines).toHaveLength(27);
  expect(lines[20]).toBe('… 1 more');
  expect(lines[21]).toBe('· [3] a0: m.');
  expect(lines[26]).toBe('… 2 more advice');
});

describe('text under the room\'s light', () => {
  const dark: LitContrast = { node: 't', exposure: 'darkest', hour: 20.5, ratio: 1.94, minimum: 4.5, colour: 'ink' };
  const bright: LitContrast = { node: 't', exposure: 'brightest', hour: 13, ratio: 3.2, minimum: 4.5, colour: 'ink' };

  it('advises light at night, and warns at the brightest light unless daylight already named the text', () => {
    expect(litFindings([dark, bright], 'current', 'main', new Set()).map(findingLine)).toEqual([
      '· [3] t (current): at night (20:30) its ink text is 1.9:1, below 4.5. Light it: a light near it, a longer light-reach or larger light-core, or an area light across its row. Or give it an outline, set its lit, or use another text colour.',
      "⚠ [3] t (current): ink text is 3.2:1 under the room's brightest light (13:00), below 4.5. Give it an outline, or a text colour that stands apart from what is beneath it.",
    ]);
    expect(litFindings([bright], 'current', 'main', new Set(['t']))).toEqual([]);
  });

  it('commits with advice, measures the current variant only, and goes on when the light cannot be computed', async () => {
    const seen: number[] = [];
    const w = world(FLOW, { script: GO, lit: async r => (seen.push(r.boxes[0].w), [dark]) });
    const advised = await w.check([{ op: 'set', node: 't', props: { size: 'title' } }]);
    expect(advised.ok).toBe(true);
    expect(advised.advice.map(f => f.node)).toEqual(['t']);
    expect(advised.warnings).toEqual([]);
    expect(seen).toHaveLength(1);
    const failing = world(FLOW, { script: GO, lit: async () => { throw new Error('no light'); } });
    const plain = await failing.check([{ op: 'set', node: 't', props: { size: 'title' } }]);
    expect(plain.ok).toBe(true);
    expect(plain.advice).toEqual([]);
  });
});

describe('size classifier', () => {
  const doc = (ids: string[], hidden: string[] = []): RoomDocument => ({
    script: '', blocks: true, arts: {},
    pages: [{ name: 'main', tree: { type: 'stack', id: 'root', children: ids.map(id => ({ type: 'stack', id, ...(hidden.includes(id) && { props: { hidden: true } }) })) } }],
  });
  const by = (users: string[]) => (id: string): Provenance => users.includes(id) ? { created: { actor: 'user', version: 2, time: '' } } : { created: 'blueprint' };
  const seven = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
  const withPage = (d: RoomDocument, ids: string[]): RoomDocument =>
    ({ ...d, pages: [...d.pages, { name: 'detail', tree: { type: 'page', id: 'detail-root', children: ids.map(id => ({ type: 'stack', id })) } }] });
  it.each<[string, RoomDocument, RoomDocument, boolean, string[], string]>([
    ['anything in her room', doc(seven), doc([]), true, ['a'], 'small'],
    ['removing the user\'s node', doc(seven), doc(seven.slice(1)), false, ['a'], 'major'],
    ['hiding the user\'s node', doc(seven), doc(seven, ['a']), false, ['a'], 'major'],
    ['removing another node', doc(seven), doc(seven.slice(1)), false, [], 'small'],
    ['exactly half the page', doc(seven), doc(seven.slice(4)), false, [], 'small'],
    ['more than half the page', doc(seven), doc(seven.slice(5)), false, [], 'major'],
    ['more than half, but fewer than 3 nodes', doc(['a', 'b']), doc([]), false, [], 'small'],
    ['an undo that brings a page back', doc([]), doc(['a', 'b', 'c']), false, [], 'major'],
    ['a page she adds, however full', doc(seven), withPage(doc(seven), ['x', 'y', 'z']), false, [], 'small'],
    ['removing a page with what is on it', withPage(doc(seven), ['x', 'y', 'z']), doc(seven), false, [], 'major'],
  ])('%s', (_, before, after, herRoom, users, size) => {
    const r = classify({ before, after, herRoom, provenance: by(users) });
    expect(r.size).toBe(size);
    expect(r.reasons.length > 0).toBe(size === 'major');
  });
});

describe('arrange mode', () => {
  const template = '<canvas id="root"><button id="b" x="0" y="0" w="20" h="16" @click="go">Go</button><tap-area id="a" x="40" y="0" w="16" h="16" @tap="go" /></canvas>';
  const cell = (x: number): PatchOp => ({ op: 'move', node: 'a', at: { cell: { x, y: 0, w: 16, h: 16 } } });
  it('refuses an illegal drop with its finding, and commits a legal one exactly once', async () => {
    const w = world(template, { script: GO });
    const failed = jest.fn(), refused = jest.fn();
    const page = arrangeRoom({ history: w.history, check: r => w.checker.check(r), room: w.room, page: 'main', params: {}, instance: 'p', failed, refused });
    await page.move(1, cell(4));
    expect(w.history.head(w.room).version).toBe(1);
    expect(refused).toHaveBeenLastCalledWith(expect.objectContaining({ code: 'control-covered', node: 'b' }));
    await page.move(1, cell(60));
    expect(refused).toHaveBeenLastCalledWith();
    expect(w.history.head(w.room).version).toBe(2);
    expect(w.history.history(w.room).filter(e => e.kind === 'change')).toHaveLength(1);
    await page.move(1, cell(70));
    expect(failed).toHaveBeenLastCalledWith('stale');
    expect(w.history.head(w.room).version).toBe(2);
  });
});

it('draws nothing of a hidden node, and draws it again when it is shown', async () => {
  const w = world('<stack id="root"><text-frame id="t">Hello</text-frame><stack id="s"><text-frame id="in">Deep</text-frame></stack></stack>');
  const shown = async () => [...(await w.render()).nodes.keys()].filter(id => ['t', 's', 'in'].includes(id));
  const hide = (hidden: boolean, base: number) =>
    w.history.change({ room: w.room, base, actor: 'user', size: 'small', patch: { id: w.history.requestId(), ops: [{ op: 'hide', node: 's', hidden }] } });
  hide(true, 1);
  expect(await shown()).toEqual(['t']);
  hide(false, 2);
  expect((await shown()).sort()).toEqual(['in', 's', 't']);
});

describe('code trial', () => {
  const PAGE = '<stack id="root"><text-frame id="t">{{ n }}</text-frame><button id="b" @click="go">Go</button></stack>';
  const START = "const n = useState('n', 0)\nfunction go() { n.value++ }";
  const code = (written: string, data?: RoomDocument['data']): PatchOp[] => [{ op: 'script', ...herScript(written, data) }];
  const tried = async (written: string, template = PAGE) => {
    const w = world(template, { script: START });
    return { w, r: await w.check(code(written)) };
  };

  it('passes code that works, and writes nothing while trying it', async () => {
    const { w, r } = await tried("const n = useState('n', 0)\nfunction go() { n.value++; db.insert('note', { body: 'x' }) }");
    expect(r.errors).toEqual([]);
    expect(w.acts).toContain('trial/b');
    expect(w.store.query({ id: 'x', hash: '', data: { read: ['note'], write: [] } }, { type: 'note' })).toMatchObject({ total: 0 });
  });

  it.each([
    ['a crash when the page opens', "const n = computed(() => undefined.x)\nfunction go() {}", 'code-failed', /line 1/],
    ['a crash in setup', "const n = 1\nmissing()\nfunction go() {}", 'code-failed', /line 2/],
    ['a crash on tap', "const n = useState('n', 0)\nfunction go() {\n  n.value.a.b = 1\n}", 'control-failed', /line 3/],
    ['an endless loop', "const n = useState('n', 0)\nfunction go() { for (;;) n.value++ }", 'control-failed', /timeout/],
    ['a field that does not exist', "const n = useState('n', 0)\nfunction go() { db.insert('note', { body: 'x', nope: 'x' }) }", 'control-failed', /nope/],
    ['a record that does not exist', "const n = useState('n', 0)\nfunction go() { db.update('note', 'none', { body: 'x' }) }", 'control-failed', /Record does not exist/],
    ['a type the app cannot see', "const n = useState('n', 0)\nfunction go() { db.insert('no' + 'te', { body: 'x' }) }", 'control-failed', /cannot write note/],
    ['state that grows too large', "const n = useState('n', 0)\nfunction go() { n.value = 'x'.repeat(70000) }", 'control-failed', /size limit/],
  ])('finds %s', async (_what, written, finding, message) => {
    const { w, r } = await tried(written);
    expect(codes(r)).toEqual([finding]);
    expect(r.ok).toBe(false);
    expect(r.errors[0].message).toMatch(message);
    expect(w.renders()).toBe(0);
  });

  it('only warns about a control that failed before', async () => {
    const w = world(PAGE, { script: "const n = useState('n', 0)\nfunction go() { missing() }" });
    const r = await w.check(code("const n = useState('n', 1)\nfunction go() { missing() }"));
    expect([r.ok, codes(r)]).toEqual([true, ['control-failed']]);
  });

  it('tries different controls before copies, at most 40, and says how many it left', async () => {
    const list = '<stack id="root"><stack v-for="i in items" :key="i" id="row"><button id="b" @click="go">Go</button></stack><button id="last" @click="go">Go</button></stack>';
    const items = `const items = Array.from({ length: 45 }, (_, i) => i)\n${START}`;
    const w = world(list, { script: items });
    const r = await w.check(code(items + '\nconst more = 1'));
    expect(r.errors.filter(f => f.code === 'control-failed')).toEqual([]);
    expect(w.acts.filter(Boolean)).toHaveLength(40);
    expect(w.acts.filter(Boolean).slice(0, 2)).toEqual(['trial/b#0', 'trial/last']);
    expect(r.warnings.find(f => f.code === 'untried')?.message).toMatch(/^6 controls/);
  });

  it('is not run for a change of the picture', async () => {
    const w = world(PAGE, { script: START });
    await w.check([{ op: 'text', node: 't', text: ['Hi'] }]);
    expect(w.acts).toEqual([]);
  });
});
