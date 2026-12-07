import { RoomSession } from '../session';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { Pressable, Text } from 'react-native';

import * as i18n from '../../i18n/store';
import { createInterimLogicLayer, type CompiledRoom } from '../../logic/__tests__/fixtures/interim';
import type { LogicConnection, LogicLayer, LogicMessage, RenderMessage, RenderNode } from '../../protocol';
import { compileRoom } from '../../template/compile';
import { cellBox } from '../layout/Canvas';
import { columnWidth, CONTENT_MIN_WIDTH } from '../layout/RoomFrame';
import { renderCounts } from '../registry';
import { RoomView } from '../RoomView';
import { NodeStore, pageNodesSnapshot } from '../store';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
it('routes declarative room and page portals with the tapped instance as origin', () => {
  const session = new RoomSession();
  const navigate = jest.fn();
  session.onNavigate = navigate;
  session.openPortal('p2', 'garden', 'tasks');
  session.openPortal('p3', undefined, 'notes');
  expect(navigate.mock.calls).toEqual([
    [{ type: 'navigate', from: 'p2', action: 'go', room: 'garden', page: 'tasks' }],
    [{ type: 'navigate', from: 'p3', action: 'push', page: 'notes' }],
  ]);
});

let mockProgressThrows = false;
jest.mock('../../design/components', () => {
  const actual = jest.requireActual('../../design/components');
  return {
    ...actual,
    Progress: (props: object) => {
      if (mockProgressThrows) throw new Error('boom');
      return actual.Progress(props);
    },
  };
});
jest.mock('expo-localization', () => ({
  getLocales: () => [{ languageTag: 'en-US', regionCode: 'US' }],
  getCalendars: () => [{ timeZone: 'UTC', uses24hourClock: false }],
}));

/** A scripted logic layer: the test decides what it says and when. `sent` leaves out `pages`, kept in `pages`. */
function fakeLogic() {
  const sent: RenderMessage[] = [];
  const pages: RenderMessage[] = [];
  let listener: ((m: LogicMessage) => void) | null = null;
  const layer: LogicLayer = {
    open(): LogicConnection {
      return {
        send: (m) => (m.type === 'pages' ? pages.push(m) : sent.push(m)),
        subscribe: (l) => {
          listener = l;
          return () => (listener = null);
        },
        close: () => {},
      };
    },
  };
  const say = async (m: LogicMessage) => {
    await act(async () => listener?.(m));
  };
  return { layer, sent, pages, say };
}

const ROOM = { id: 'test' };
const flat = (style: unknown) => Object.assign({}, ...[style].flat(Infinity).filter(Boolean));
const node = (id: string, type: string, props: RenderNode['props'] = {}, extra: Partial<RenderNode> = {}): RenderNode => ({ id, type, props, ...extra });

async function mount(nodes: RenderNode[], root = 'root') {
  const f = fakeLogic();
  const problems: string[] = [];
  await render(<RoomView room={ROOM} kind="app" logic={f.layer} scroll={false} onProblem={(p) => problems.push(`${p.code}:${p.node ?? ''}`)} />);
  // The frame measures itself before laying out the column.
  await fireEvent.layout(screen.getByTestId('room-frame'), { width: 390, height: 800 });
  await f.say({ type: 'snapshot', protocol: 0, rev: 0, roots: { p1: root }, nodes });
  return { ...f, problems };
}

beforeEach(async () => {
  i18n.__resetForTests();
  await AsyncStorage.clear();
  await i18n.initI18n();
  renderCounts.clear();
});

describe('events (design_renderer §4.3)', () => {
  it('sends taps and checkbox changes as node events', async () => {
    const { sent } = await mount([
      node('root', 'stack', {}, { children: ['b', 'c'] }),
      node('b', 'button', {}, { text: ['Go'], events: ['click'] }),
      node('c', 'checkbox', { label: 'Done', checked: false }, { events: ['change'] }),
    ]);
    await fireEvent.press(screen.getByRole('button', { name: 'Go' }));
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Done' }));
    expect(sent).toEqual([
      { type: 'event', node: 'b', event: 'click' },
      { type: 'event', node: 'c', event: 'change', value: true },
    ]);
  });
});

describe('updates (design_renderer §5.1)', () => {
  it('reuses a page snapshot when its room opens a separate page', () => {
    const store = new NodeStore();
    const getPage = pageNodesSnapshot(store.getTree, 'root');
    const label = node('label', 'text', {}, { text: ['Before'] });
    const root = node('root', 'page', {}, { children: ['label'] });
    expect(store.applySnapshot({ rev: 0, nodes: [root, label], roots: { main: 'root' } }).ok).toBe(true);
    const current = getPage();
    expect(current?.get('label')).toBe(label);
    const sheet = node('sheet', 'page');
    expect(store.applyPatch({ rev: 1, upsert: [sheet], remove: [], roots: { main: 'root', other: 'sheet' } }).ok).toBe(true);
    expect(getPage()).toBe(current);
    const updated = { ...label, text: ['After'] };
    expect(store.applyPatch({ rev: 2, upsert: [updated], remove: [] }).ok).toBe(true);
    expect(getPage()).not.toBe(current);
    expect(getPage()?.get('label')).toBe(updated);
    store.reset();
    expect(getPage()).toBeUndefined();
  });

  it('re-renders only the nodes a patch touches', async () => {
    const { say } = await mount([
      node('root', 'stack', {}, { children: ['a', 'b', 'c'] }),
      node('a', 'text', {}, { text: ['A'] }),
      node('b', 'text', {}, { text: [{ kind: 'number', value: 1 }] }),
      node('c', 'text', {}, { text: ['C'] }),
    ]);
    const before = new Map(renderCounts);
    await say({ type: 'patch', rev: 1, upsert: [node('b', 'text', {}, { text: [{ kind: 'number', value: 2 }] })], remove: [] });
    expect(screen.getByText('2')).toBeTruthy();
    expect(renderCounts.get('b')).toBe((before.get('b') ?? 0) + 1);
    expect(renderCounts.get('a')).toBe(before.get('a'));
    expect(renderCounts.get('c')).toBe(before.get('c'));
    expect(renderCounts.get('root')).toBe(before.get('root'));
  });

  it('formats segments in the current language without asking the logic layer', async () => {
    const { sent } = await mount([node('root', 'text', {}, { text: [{ kind: 't', key: 'today.tasks_left', vars: { count: { kind: 'number', value: 3 } } }] })]);
    expect(screen.getByText('3 tasks left')).toBeTruthy();
    await act(() => i18n.setLanguagePreference('zh-Hans'));
    expect(screen.getByText(/还剩/)).toBeTruthy();
    expect(sent).toEqual([]);
  });

  it('keeps each list item, with its typed text, when the list reorders', async () => {
    const item = (k: string) => node(`in#${k}`, 'input', { label: `Item ${k}`, value: '' }, { events: ['input'] });
    const { say } = await mount([node('root', 'list', {}, { children: ['in#a', 'in#b'] }), item('a'), item('b')]);
    const a = screen.getByLabelText('Item a');
    await fireEvent(a, 'focus');
    await fireEvent.changeText(a, 'typed');
    const focusedBorder = flat(screen.getByLabelText('Item a').props.style).borderWidth;
    expect(focusedBorder).toBe(2);
    await say({ type: 'patch', rev: 1, upsert: [node('root', 'list', {}, { children: ['in#b', 'in#a'] })], remove: [] });
    const after = screen.getByLabelText('Item a');
    // The same component instance moved: its focus state survived.
    expect(flat(after.props.style).borderWidth).toBe(2);
    expect(after.props.value).toBe('typed');
    expect(screen.getAllByLabelText(/Item/).map((n) => n.props['aria-label'])).toEqual(['Item b', 'Item a']);
  });
});

describe('input (design_renderer §5.2)', () => {
  const room = (value: string) => [node('root', 'stack', {}, { children: ['in'] }), node('in', 'input', { label: 'Name', value }, { events: ['input'] })];

  it('shows typing at once and keeps unacknowledged text against slower answers', async () => {
    const { sent, say } = await mount(room(''));
    const field = screen.getByLabelText('Name');
    await fireEvent.changeText(field, 'm');
    await fireEvent.changeText(field, 'mi');
    await fireEvent.changeText(field, 'mil');
    expect(screen.getByLabelText('Name').props.value).toBe('mil');
    expect(sent.map((m) => (m.type === 'input' ? m.seq : 0))).toEqual([1, 2, 3]);
    // The logic layer answers the first change only.
    await say({ type: 'patch', rev: 1, upsert: [room('m')[1]], remove: [], acks: { in: 1 } });
    expect(screen.getByLabelText('Name').props.value).toBe('mil');
    // Leaving the field does not bring old text back.
    await fireEvent(screen.getByLabelText('Name'), 'blur');
    expect(screen.getByLabelText('Name').props.value).toBe('mil');
    // Once the latest change is acknowledged, the logic layer's value (normalized) wins.
    await say({ type: 'patch', rev: 2, upsert: [room('Mil')[1]], remove: [], acks: { in: 3 } });
    expect(screen.getByLabelText('Name').props.value).toBe('Mil');
  });

  it('adopts a value cleared by a handler after the input is acknowledged', async () => {
    const { say } = await mount(room(''));
    await fireEvent.changeText(screen.getByLabelText('Name'), 'milk');
    await say({ type: 'patch', rev: 1, upsert: [room('milk')[1]], remove: [], acks: { in: 1 } });
    await say({ type: 'patch', rev: 2, upsert: [room('')[1]], remove: [] });
    expect(screen.getByLabelText('Name').props.value).toBe('');
  });
});

describe('recovery and containment (design_renderer §4.3, §7)', () => {
  it('rejects a patch with an unexpected rev, asks for a snapshot and keeps unacknowledged input', async () => {
    const nodes = [node('root', 'stack', {}, { children: ['in'] }), node('in', 'input', { label: 'Name', value: '' }, { events: ['input'] })];
    const { sent, say, problems } = await mount(nodes);
    await fireEvent.changeText(screen.getByLabelText('Name'), 'half');
    await say({ type: 'patch', rev: 5, upsert: [], remove: [] });
    expect(sent.at(-1)).toEqual({ type: 'resync' });
    expect(problems).toContain('protocol:');
    // A stale patch before the snapshot is ignored.
    await say({ type: 'patch', rev: 1, upsert: [node('in', 'input', { label: 'Stale', value: '' })], remove: [] });
    expect(screen.queryByLabelText('Stale')).toBeNull();
    await say({ type: 'snapshot', protocol: 0, rev: 9, roots: { p1: 'root' }, nodes });
    expect(screen.getByLabelText('Name').props.value).toBe('half');
    await say({ type: 'patch', rev: 10, upsert: [], remove: [], acks: { in: 1 } });
    expect(screen.getByLabelText('Name').props.value).toBe('');
  });

  it('replaces an unknown type, uses defaults for invalid props, and keeps siblings working', async () => {
    const { sent, problems } = await mount([
      node('root', 'stack', {}, { children: ['x', 'p', 'b'] }),
      node('x', 'sparkle-box', {}),
      node('p', 'progress', { value: 'lots', max: 4 }),
      node('b', 'button', { tone: 'neon' }, { text: ['Still works'], events: ['click'] }),
    ]);
    expect(problems).toEqual(expect.arrayContaining(['unknown_type:x', 'invalid_prop:p', 'invalid_prop:b']));
    await fireEvent.press(screen.getByRole('button', { name: 'Still works' }));
    expect(sent).toEqual([{ type: 'event', node: 'b', event: 'click' }]);
  });

  it('contains a throwing component to its node, and a failing container to its subtree', async () => {
    const quiet = jest.spyOn(console, 'error').mockImplementation(() => {});
    mockProgressThrows = true;
    const { sent, problems } = await mount([
      node('root', 'stack', {}, { children: ['box', 'b'] }),
      node('box', 'card', {}, { children: ['p', 'inside'] }),
      node('p', 'progress', { value: 1, max: 2 }),
      node('inside', 'text', {}, { text: ['inside the card'] }),
      node('b', 'button', {}, { text: ['Sibling'], events: ['click'] }),
    ]);
    expect(problems).toContain('render_failed:p');
    expect(screen.getByText('inside the card')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Sibling' }));
    expect(sent).toHaveLength(1);
    mockProgressThrows = false;
    quiet.mockRestore();
  });
});

describe('canvas geometry (design_renderer §5.3)', () => {
  it.each([320, 390, 480, 1024])('uses square cells across the content column at %i', (available) => {
    const column = columnWidth(available);
    const cell = column / 48;
    const box = cellBox({ x: 6, y: 3, w: 12, h: 12 }, cell, false);
    expect(column).toBe(Math.min(available, 480));
    expect(box.width).toBeCloseTo(box.minHeight);
    expect(box.start).toBeCloseTo(6 * cell);
    expect(box.top).toBeCloseTo(3 * cell);
  });

  it('enlarges an undersized control box to 44×44 and clamps boxes into the canvas', () => {
    const cell = CONTENT_MIN_WIDTH / 48;
    expect(cellBox({ x: 0, y: 0, w: 7, h: 7 }, cell, true).enlarged).toBe(false);
    expect(cellBox({ x: 0, y: 0, w: 6, h: 6 }, cell, true)).toMatchObject({ width: 44, minHeight: 44, enlarged: true });
    expect(cellBox({ x: 0, y: 0, w: 6, h: 6 }, cell, false).enlarged).toBe(false);
    expect(cellBox({ x: 40, y: 0, w: 20, h: 2 }, cell, false)).toMatchObject({ clamped: true, width: 8 * cell });
  });

  it('places children from the start edge, mirrors in right-to-left, and lets height grow', async () => {
    await mount([
      node('root', 'canvas', { rows: 10 }, { children: ['t'] }),
      node('t', 'text', {}, { text: ['Hello'], cell: { x: 6, y: 2, w: 12, h: 4 } }),
    ]);
    await fireEvent.layout(screen.getByTestId('canvas:root'), { width: 480, height: 100 });
    const findBox = () => {
      let n: any = screen.getByText('Hello');
      while (n && !(n.props.style && n.props.style.position === 'absolute')) n = n.parent;
      return n.props.style;
    };
    expect(findBox()).toMatchObject({ left: 60, top: 20, width: 120, minHeight: 40 });
    expect(findBox().height).toBeUndefined();
    await act(async () => i18n.setDevOverrides({ forceRtl: true }));
    expect(findBox()).toMatchObject({ left: 480 - 60 - 120 });
  });
});

describe('review regressions', () => {
  it('does not reopen the room when a parent re-renders with an equal room ref', async () => {
    const f = fakeLogic();
    const open = jest.spyOn(f.layer, 'open');
    function Parent() {
      const [n, setN] = useState(0);
      return (
        <>
          <Pressable role="button" onPress={() => setN(n + 1)}>
            <Text>{`parent ${n}`}</Text>
          </Pressable>
          <RoomView room={{ id: 'test' }} kind="app" logic={f.layer} scroll={false} />
        </>
      );
    }
    await render(<Parent />);
    await fireEvent.press(screen.getByText('parent 0'));
    expect(screen.getByText('parent 1')).toBeTruthy();
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('keeps no stale draft after a resync: the snapshot carries input acknowledgements', async () => {
    const c = compileRoom(
      `<template><stack><input id="in" label="Item" v-model="draft" /><button id="clear" @click="clear">Clear</button></stack></template>
       <script setup>const draft = useState('draft', '')
function clear() { draft.value = '' }</script>`,
      'r',
    );
    const setup = new Function('__api', '__props', `const { useState, computed, watch, room, t, fmt } = __api;\n${c.setupBody}\nreturn { ${c.bindings.join(', ')} };`);
    const inner = createInterimLogicLayer({ r: { id: 'r', pages: c.pages, setup: setup as CompiledRoom['setup'] } });
    // Corrupts the first patch (the one carrying the input's acknowledgement).
    const lossy: LogicLayer = {
      open(ref) {
        const conn = inner.open(ref);
        let corrupted = false;
        return {
          ...conn,
          send: (m) => conn.send(m),
          close: () => conn.close(),
          subscribe: (l) =>
            conn.subscribe((m) => {
              if (m.type === 'patch' && !corrupted) {
                corrupted = true;
                l({ ...m, rev: m.rev + 10 });
              } else l(m);
            }),
        };
      },
    };
    const settle = () => act(async () => new Promise((r) => setTimeout(r, 0)));
    await render(<RoomView room={{ id: 'r' }} kind="app" logic={lossy} scroll={false} />);
    await fireEvent.layout(screen.getByTestId('room-frame'), { width: 390, height: 800 });
    await settle();
    await fireEvent.changeText(screen.getByLabelText('Item'), 'milk');
    await settle();
    await settle();
    await fireEvent.press(screen.getByRole('button', { name: 'Clear' }));
    await settle();
    expect(screen.getByLabelText('Item').props.value).toBe('');
  });
});
