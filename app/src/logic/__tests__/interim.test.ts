import type { LogicMessage, RenderMessage, RenderNode } from '../../protocol';
import { compileRoom } from '../../template/compile';
import { evaluate, EvalError } from '../evaluate';
import { createInterimLogicLayer, WATCH_DEPTH_LIMIT, type CompiledRoom } from './fixtures/interim';

const settle = () => new Promise((r) => setTimeout(r, 0));

function makeRoom(template: string, script = ''): CompiledRoom {
  const c = compileRoom(`<template>${template}</template><script setup>${script}</script>`, 'r');
  // Tests only: the app itself never builds functions from text.
  const setup = new Function(
    '__api',
    '__props',
    `const { useState, computed, watch, room, t, fmt } = __api;\n${c.setupBody}\nreturn { ${c.bindings.join(', ')} };`,
  );
  return { id: 'r', pages: c.pages, setup: setup as CompiledRoom['setup'] };
}

const P = 'p1/';
const strip = (id: string) => (id.startsWith(P) ? id.slice(P.length) : id);
const stripNode = (n: RenderNode): RenderNode => ({ ...n, id: strip(n.id), ...(n.children ? { children: n.children.map(strip) } : {}) });
const stripKeys = <T,>(o: Record<string, T> | undefined) => (o ? Object.fromEntries(Object.entries(o).map(([k, v]) => [strip(k), v])) : o);

/**
 * Opens the room on its `main` page as instance p1. Node ids in messages are
 * shown and sent without the instance prefix, so the tests read as before
 * pages existed; the prefix itself is tested below.
 */
function open(room: CompiledRoom) {
  const raw = createInterimLogicLayer({ r: room }).open({ id: 'r' });
  const messages: LogicMessage[] = [];
  raw.subscribe((m) => {
    if (m.type === 'snapshot') messages.push({ ...m, roots: Object.fromEntries(Object.entries(m.roots).map(([k, v]) => [k, strip(v)])), nodes: m.nodes.map(stripNode), ...(m.acks ? { acks: stripKeys(m.acks) } : {}) });
    else if (m.type === 'patch')
      messages.push({
        ...m,
        upsert: m.upsert.map(stripNode),
        remove: m.remove.map(strip),
        ...(m.roots ? { roots: Object.fromEntries(Object.entries(m.roots).map(([k, v]) => [k, strip(v)])) } : {}),
        ...(m.acks ? { acks: stripKeys(m.acks) } : {}),
      });
    else messages.push(m);
  });
  raw.send({ type: 'pages', open: [{ instance: 'p1', page: 'main', params: {} }] });
  const conn = {
    send: (m: RenderMessage) => raw.send('node' in m ? { ...m, node: P + m.node } : m),
  };
  return { conn, raw, messages };
}

const nodesOf = (m: LogicMessage): RenderNode[] => (m.type === 'snapshot' ? m.nodes : m.type === 'patch' ? m.upsert : []);
const byId = (m: LogicMessage, id: string) => nodesOf(m).find((n) => n.id === id);

describe('interim logic layer (design_renderer §5.5)', () => {
  it('delivers the snapshot asynchronously', async () => {
    const { messages } = open(makeRoom(`<text>{{ 1 + 1 }}</text>`));
    expect(messages).toHaveLength(0);
    await settle();
    expect(messages[0]).toMatchObject({ type: 'snapshot', protocol: 0, roots: { p1: 'n1' } });
    expect(byId(messages[0], 'n1')!.text).toEqual([{ kind: 'number', value: 2 }]);
  });

  it('sends one minimal patch per message, however many values change', async () => {
    const { conn, messages } = open(
      makeRoom(
        `<stack><text id="a">{{ a }}</text><text id="b">{{ b }}</text><text id="c">fixed</text><button id="go" @click="bump">Go</button></stack>`,
        `const a = useState('a', 0)\nconst b = useState('b', 0)\nfunction bump() { a.value++; b.value++; a.value++ }`,
      ),
    );
    await settle();
    conn.send({ type: 'event', node: 'go', event: 'click' });
    await settle();
    const patches = messages.filter((m) => m.type === 'patch');
    expect(patches).toHaveLength(1);
    expect(patches[0]).toMatchObject({ rev: 1, remove: [] });
    expect(nodesOf(patches[0]).map((n) => n.id).sort()).toEqual(['a', 'b']);
    expect(byId(patches[0], 'a')!.text).toEqual([{ kind: 'number', value: 2 }]);
  });

  it('runs changed watchers once, before the patch', async () => {
    const { conn, messages } = open(
      makeRoom(
        `<stack><text id="log">{{ log }}</text><button id="go" @click="bump">Go</button></stack>`,
        `const n = useState('n', 0)\nconst log = useState('log', '')\nwatch(n, (v) => { log.value = log.value + '[' + v + ']' })\nfunction bump() { n.value++; n.value++ }`,
      ),
    );
    await settle();
    conn.send({ type: 'event', node: 'go', event: 'click' });
    await settle();
    const patch = messages.find((m) => m.type === 'patch')!;
    expect(byId(patch, 'log')!.text).toEqual(['[2]']);
  });

  it('stops a runaway watcher chain at the depth limit and reports it', async () => {
    const { conn, messages } = open(
      makeRoom(
        `<button id="go" @click="bump">Go</button>`,
        `const n = useState('n', 0)\nwatch(n, () => { n.value++ })\nfunction bump() { n.value++ }`,
      ),
    );
    await settle();
    conn.send({ type: 'event', node: 'go', event: 'click' });
    await settle();
    expect(messages.some((m) => m.type === 'problem' && m.problem.code === 'watch_depth')).toBe(true);
    expect(WATCH_DEPTH_LIMIT).toBeGreaterThan(1);
  });

  it('writes v-model input and acknowledges it in the patch that reflects it', async () => {
    const { conn, messages } = open(
      makeRoom(`<stack><input id="in" label="Name" v-model="name" /><text id="echo">{{ name }}</text></stack>`, `const name = useState('name', '')`),
    );
    await settle();
    conn.send({ type: 'input', node: 'in', value: 'milk', seq: 7 });
    await settle();
    const patch = messages.find((m) => m.type === 'patch')!;
    expect(patch).toMatchObject({ acks: { in: 7 } });
    expect(byId(patch, 'in')!.props.value).toBe('milk');
    expect(byId(patch, 'echo')!.text).toEqual(['milk']);
  });

  it('handles messages in order: typing then tapping a clearing button', async () => {
    const { conn, messages } = open(
      makeRoom(
        `<stack><input id="in" label="Item" v-model="draft" /><button id="add" @click="add">Add</button><list id="l"><text v-for="i in items" :key="i">{{ i }}</text></list></stack>`,
        `const draft = useState('draft', '')\nconst items = useState('items', [])\nfunction add() { items.value = [...items.value, draft.value]; draft.value = '' }`,
      ),
    );
    await settle();
    conn.send({ type: 'input', node: 'in', value: 'milk', seq: 1 });
    conn.send({ type: 'event', node: 'add', event: 'click' });
    await settle();
    const patches = messages.filter((m) => m.type === 'patch');
    expect(patches).toHaveLength(2);
    expect(byId(patches[1], 'in')!.props.value).toBe('');
    expect(byId(patches[1], 'n2#milk')).toBeDefined();
  });

  it('passes the event value and loop variables to handlers', async () => {
    const { conn, messages } = open(
      makeRoom(
        `<list><checkbox v-for="t in tasks" :key="t.id" :label="t.name" :checked="t.done" @change="set(t.id, $event)" /></list>`,
        `const tasks = useState('tasks', [{ id: 'a', name: 'A', done: false }, { id: 'b', name: 'B', done: false }])\nfunction set(id, v) { tasks.value = tasks.value.map((x) => (x.id === id ? { ...x, done: v } : x)) }`,
      ),
    );
    await settle();
    conn.send({ type: 'event', node: 'n2#b', event: 'change', value: true });
    await settle();
    const patch = messages.find((m) => m.type === 'patch')!;
    expect(nodesOf(patch).map((n) => [n.id, n.props.checked])).toEqual([['n2#b', true]]);
  });

  it('resolves v-if / v-else-if / v-else chains', async () => {
    const { conn, messages } = open(
      makeRoom(
        `<stack><text id="a" v-if="n === 0">zero</text><text id="b" v-else-if="n === 1">one</text><text id="c" v-else>many</text><button id="go" @click="inc">+</button></stack>`,
        `const n = useState('n', 0)\nfunction inc() { n.value++ }`,
      ),
    );
    await settle();
    expect((messages[0] as { nodes: RenderNode[] }).nodes.map((n) => n.id)).toEqual(expect.arrayContaining(['a']));
    conn.send({ type: 'event', node: 'go', event: 'click' });
    await settle();
    const patch = messages.find((m) => m.type === 'patch')!;
    expect(patch).toMatchObject({ remove: ['a'] });
    expect(byId(patch, 'b')).toBeDefined();
  });

  it('answers resync with a snapshot of the current state and drops messages for removed nodes', async () => {
    const { conn, messages } = open(makeRoom(`<text>{{ 'hi' }}</text>`));
    await settle();
    conn.send({ type: 'event', node: 'gone', event: 'click' });
    conn.send({ type: 'resync' });
    await settle();
    expect(messages.map((m) => m.type)).toEqual(['snapshot', 'snapshot']);
  });

  it('reports a failing handler and keeps the last good description', async () => {
    const { conn, messages } = open(makeRoom(`<button id="b" @click="boom">x</button>`, `function boom() { throw new Error('nope') }`));
    await settle();
    conn.send({ type: 'event', node: 'b', event: 'click' });
    await settle();
    expect(messages.filter((m) => m.type === 'problem').map((m) => (m as { problem: { code: string } }).problem.code)).toEqual(['handler_failed']);
  });

  it('knows only the rooms it was built with', async () => {
    const conn = createInterimLogicLayer({}).open({ id: 'anything' });
    const got: LogicMessage[] = [];
    conn.subscribe((m) => got.push(m));
    await settle();
    expect(got).toEqual([{ type: 'problem', problem: { code: 'unknown_room', detail: 'no bundled room "anything"' } }]);
  });
});

describe('failures are all or nothing (design_renderer §5.5)', () => {
  it('rolls back state changed before a handler throws, and sends no half-done result', async () => {
    const { conn, messages } = open(
      makeRoom(
        `<stack><text id="n">{{ s.count }} / {{ s.items.length }}</text><button id="bad" @click="bad">x</button></stack>`,
        `const s = useState('s', { count: 0, items: [] })\nfunction bad() { s.value.count++; s.value.items.push('x'); throw new Error('half done') }`,
      ),
    );
    await settle();
    const before = byId(messages[0], 'n')!.text;
    conn.send({ type: 'event', node: 'bad', event: 'click' });
    await settle();
    expect(messages.filter((m) => m.type === 'patch')).toEqual([]);
    expect(messages.some((m) => m.type === 'problem' && m.problem.code === 'handler_failed')).toBe(true);
    conn.send({ type: 'resync' });
    await settle();
    const snap = messages.filter((m) => m.type === 'snapshot').at(-1)!;
    expect(byId(snap, 'n')!.text).toEqual(before);
    expect(before).toEqual([{ kind: 'number', value: 0 }, ' / ', { kind: 'number', value: 0 }]);
  });

  it('keeps answering after a watcher fails while reading its source', async () => {
    const { conn, messages } = open(
      makeRoom(
        `<stack><text id="n">{{ n }}</text><button id="inc" @click="inc">+</button><button id="arm" @click="arm">arm</button></stack>`,
        `const n = useState('n', 0)\nconst armed = useState('armed', false)\nwatch(() => { if (armed.value) throw new Error('bad source'); return armed.value }, () => {})\nfunction inc() { n.value++ }\nfunction arm() { armed.value = true }`,
      ),
    );
    await settle();
    conn.send({ type: 'event', node: 'arm', event: 'click' });
    conn.send({ type: 'event', node: 'inc', event: 'click' });
    await settle();
    expect(messages.some((m) => m.type === 'problem' && m.problem.code === 'watch_failed')).toBe(true);
    const patch = messages.find((m) => m.type === 'patch')!;
    expect(byId(patch, 'n')!.text).toEqual([{ kind: 'number', value: 1 }]);
  });

  it('carries handled input sequences in a snapshot', async () => {
    const { conn, messages } = open(makeRoom(`<input id="in" label="Name" v-model="name" />`, `const name = useState('name', '')`));
    await settle();
    conn.send({ type: 'input', node: 'in', value: 'milk', seq: 4 });
    conn.send({ type: 'resync' });
    await settle();
    expect(messages.filter((m) => m.type === 'snapshot').at(-1)).toMatchObject({ acks: { in: 4 } });
  });
});

describe('evaluator', () => {
  const env = { locals: {}, bindings: { o: { a: 1 } }, helpers: {} };
  it('rejects unknown names and prototype access', () => {
    expect(() => evaluate({ t: 'id', n: 'nope' }, env)).toThrow(EvalError);
    expect(() => evaluate({ t: 'mem', o: { t: 'id', n: 'o' }, p: { t: 'lit', v: 'constructor' } }, env)).toThrow(EvalError);
  });
  it('reads only own properties', () => {
    expect(evaluate({ t: 'mem', o: { t: 'id', n: 'o' }, p: { t: 'lit', v: 'toString' } }, env)).toBeUndefined();
  });
});

describe('pages and navigation (design_navigation §4.3–4.4)', () => {
  const PAGED = `<page name="list"><button id="open" @click="open('42')">Open</button></page>
<page name="detail" :title="'Item ' + params.id"><text id="id">{{ params.id }}</text><button id="close" @click="close">Close</button><button id="bad" @click="bad">Bad</button></page>`;
  const SCRIPT = `function open(id) { room.push('detail', { id }) }
function close() { room.back() }
const n = useState('n', 0)
function bad() { n.value++; room.go('elsewhere'); throw new Error('no') }`;

  function openRaw() {
    const conn = createInterimLogicLayer({ r: makeRoom(PAGED, SCRIPT) }).open({ id: 'r' });
    const messages: LogicMessage[] = [];
    conn.subscribe((m) => messages.push(m));
    return { conn, messages };
  }

  it('sends nothing before the first pages, then a snapshot of exactly the instances opening', async () => {
    const { conn, messages } = openRaw();
    conn.send({ type: 'event', node: 'p1/open', event: 'click' });
    await settle();
    expect(messages).toEqual([]);
    conn.send({ type: 'pages', open: [{ instance: 'p7', page: 'detail', params: { id: 'x9' } }] });
    await settle();
    expect(messages).toHaveLength(1);
    const snap = messages[0] as Extract<LogicMessage, { type: 'snapshot' }>;
    expect(snap.type).toBe('snapshot');
    expect(snap.roots).toEqual({ p7: 'p7/n2' });
    expect(snap.nodes.map((n) => n.id).sort()).toEqual(['p7/bad', 'p7/close', 'p7/id', 'p7/n2']);
    expect(snap.nodes.find((n) => n.id === 'p7/id')!.text).toEqual(['x9']);
    expect(snap.nodes.find((n) => n.id === 'p7/n2')!.props.title).toBe('Item x9');
  });

  it('answers later pages with one patch that adds and removes whole instances', async () => {
    const { conn, messages } = openRaw();
    conn.send({ type: 'pages', open: [{ instance: 'p1', page: 'list', params: {} }] });
    conn.send({ type: 'pages', open: [{ instance: 'p1', page: 'list', params: {} }, { instance: 'p2', page: 'detail', params: { id: 'a' } }] });
    conn.send({ type: 'pages', open: [{ instance: 'p2', page: 'detail', params: { id: 'a' } }] });
    await settle();
    const [snap, add, drop] = messages as Extract<LogicMessage, { type: 'snapshot' | 'patch' }>[];
    expect(snap.type).toBe('snapshot');
    expect(add).toMatchObject({ type: 'patch', rev: 1, remove: [], roots: { p1: 'p1/n1', p2: 'p2/n2' } });
    expect(drop).toMatchObject({ type: 'patch', rev: 2, upsert: [], remove: ['p1/open', 'p1/n1'], roots: { p2: 'p2/n2' } });
  });

  it('sends a navigate request from the handler instance, after the message patch', async () => {
    const { conn, messages } = openRaw();
    conn.send({ type: 'pages', open: [{ instance: 'p1', page: 'list', params: {} }] });
    conn.send({ type: 'event', node: 'p1/open', event: 'click' });
    await settle();
    expect(messages.at(-1)).toEqual({ type: 'navigate', from: 'p1', action: 'push', page: 'detail', params: { id: '42' } });
  });

  it('drops navigation requests of a failed message and rolls its state back', async () => {
    const { conn, messages } = openRaw();
    conn.send({ type: 'pages', open: [{ instance: 'p2', page: 'detail', params: { id: 'a' } }] });
    conn.send({ type: 'event', node: 'p2/bad', event: 'click' });
    conn.send({ type: 'event', node: 'p2/close', event: 'click' });
    await settle();
    expect(messages.filter((m) => m.type === 'navigate')).toEqual([{ type: 'navigate', from: 'p2', action: 'back' }]);
    expect(messages.some((m) => m.type === 'problem' && m.problem.code === 'handler_failed')).toBe(true);
  });

  it('reports an unknown page and opens the others', async () => {
    const { conn, messages } = openRaw();
    conn.send({ type: 'pages', open: [{ instance: 'p1', page: 'nope', params: {} }, { instance: 'p2', page: 'list', params: {} }] });
    await settle();
    expect(messages[0]).toEqual({ type: 'problem', problem: { code: 'unknown_page', detail: 'no page "nope" in room "r"' } });
    expect(messages[1]).toMatchObject({ type: 'snapshot', roots: { p2: 'p2/n1' } });
  });
});
