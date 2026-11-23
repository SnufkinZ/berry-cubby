import type { LogicMessage, RenderNode } from '../../protocol';
import { compileRoom } from '../../template/compile';
import { evaluate, EvalError } from '../evaluate';
import { createInterimLogicLayer, WATCH_DEPTH_LIMIT, type CompiledRoom } from '../interim';

const settle = () => new Promise((r) => setTimeout(r, 0));

function makeRoom(template: string, script = ''): CompiledRoom {
  const c = compileRoom(`<template>${template}</template><script setup>${script}</script>`, 'r');
  // Tests only: the app itself never builds functions from text.
  const setup = new Function(
    '__api',
    '__props',
    `const { useState, computed, watch, t, fmt } = __api;\n${c.setupBody}\nreturn { ${c.bindings.join(', ')} };`,
  );
  return { id: 'r', tree: c.tree, setup: setup as CompiledRoom['setup'] };
}

function open(room: CompiledRoom) {
  const conn = createInterimLogicLayer({ r: room }).open({ id: 'r' });
  const messages: LogicMessage[] = [];
  conn.subscribe((m) => messages.push(m));
  return { conn, messages };
}

const nodesOf = (m: LogicMessage): RenderNode[] => (m.type === 'snapshot' ? m.nodes : m.type === 'patch' ? m.upsert : []);
const byId = (m: LogicMessage, id: string) => nodesOf(m).find((n) => n.id === id);

describe('interim logic layer (design_renderer §5.5)', () => {
  it('delivers the snapshot asynchronously', async () => {
    const { messages } = open(makeRoom(`<text>{{ 1 + 1 }}</text>`));
    expect(messages).toHaveLength(0);
    await settle();
    expect(messages[0]).toMatchObject({ type: 'snapshot', protocol: 0, root: 'n1' });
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
