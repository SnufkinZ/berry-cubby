import type { NavigateRequest } from '../../protocol';
import {
  coldStart,
  dockTap,
  isBase,
  MAX_STACK,
  openChat,
  openRoom,
  pageGone,
  roomRoot,
  runningLink,
  scriptRequest,
  systemBack,
  visitDepth,
  type Entry,
  type World,
} from '../navigation';

const world: World = {
  rooms: {
    today: { pages: ['main', 'list', 'detail', 'more', 'add'] },
    me: { pages: ['main'] },
    budget: { pages: ['list', 'detail'] },
  },
  dock: ['today', 'me'],
  home: 'today',
};

const today = roomRoot('today');
const page = (room: string, p: string, params = {}): Entry => ({ kind: 'room', room, page: p, params });
const req = (action: NavigateRequest['action'], extra: Partial<NavigateRequest> = {}): NavigateRequest => ({
  type: 'navigate',
  from: 'p1',
  action,
  ...extra,
});

describe('dock (design_navigation §5.2, §5.4)', () => {
  it('replaces the base, or scrolls to the top when the current entry is tapped', () => {
    expect(dockTap([today], world, 'me')).toEqual({ ok: true, op: { type: 'replaceBase', entry: roomRoot('me') } });
    expect(dockTap([today], world, 'chat')).toEqual({ ok: true, op: { type: 'replaceBase', entry: { kind: 'chat' } } });
    expect(dockTap([today], world, 'today')).toEqual({ ok: true, op: { type: 'scrollTop' } });
  });

  it('works only while a base is on top', () => {
    expect(dockTap([today, page('today', 'list')], world, 'me')).toEqual({ ok: false, reason: 'not_base' });
  });

  it('knows which entries are bases', () => {
    expect(isBase(world, today)).toBe(true);
    expect(isBase(world, { kind: 'chat' })).toBe(true);
    expect(isBase(world, roomRoot('budget'))).toBe(false);
    expect(isBase(world, { kind: 'room', room: 'me', page: null, params: {}, visitStart: true })).toBe(false);
  });
});

describe('back (§5.2)', () => {
  it('pops; at another base it returns to Today; at Today it leaves the app', () => {
    expect(systemBack([today, page('today', 'list')], world)).toEqual({ ok: true, op: { type: 'pop' } });
    expect(systemBack([roomRoot('me')], world)).toEqual({ ok: true, op: { type: 'replaceBase', entry: today } });
    expect(systemBack([{ kind: 'chat' }], world)).toEqual({ ok: true, op: { type: 'replaceBase', entry: today } });
    expect(systemBack([today], world)).toEqual({ ok: true, op: { type: 'exitApp' } });
  });

  it('from Today → list → detail, two backs reach the base again', () => {
    let stack: Entry[] = [today, page('today', 'list'), page('today', 'detail')];
    for (let i = 0; i < 2; i++) {
      const d = systemBack(stack, world);
      expect(d).toEqual({ ok: true, op: { type: 'pop' } });
      stack = stack.slice(0, -1);
    }
    expect(stack).toEqual([today]);
    expect(isBase(world, stack[0])).toBe(true);
  });
});

describe('script requests (§4.3, §5.2)', () => {
  it('pushes a page of the same room', () => {
    expect(scriptRequest([today], world, 'today', req('push', { page: 'list', params: { id: 'a' } }), true)).toEqual({
      ok: true,
      op: { type: 'push', entry: { kind: 'room', room: 'today', page: 'list', params: { id: 'a' } } },
    });
  });

  it('opens a sheet, and refuses anything but back from inside one', () => {
    const d = scriptRequest([today], world, 'today', req('sheet', { page: 'add' }), true);
    expect(d).toEqual({ ok: true, op: { type: 'push', entry: { kind: 'room', room: 'today', page: 'add', params: {}, sheet: true } } });
    const withSheet: Entry[] = [today, { kind: 'room', room: 'today', page: 'add', params: {}, sheet: true }];
    expect(scriptRequest(withSheet, world, 'today', req('sheet', { page: 'add' }), true)).toEqual({ ok: false, reason: 'sheet' });
    expect(scriptRequest(withSheet, world, 'today', req('push', { page: 'list' }), true)).toEqual({ ok: false, reason: 'sheet' });
    expect(scriptRequest(withSheet, world, 'today', req('back'), true)).toEqual({ ok: true, op: { type: 'pop' } });
  });

  it('jumps across rooms with a push that starts a new visit; back returns exactly', () => {
    const d = scriptRequest([today, page('today', 'list')], world, 'today', req('go', { room: 'budget', page: 'detail', params: { id: 'guitar' } }), true);
    expect(d).toEqual({
      ok: true,
      op: { type: 'push', entry: { kind: 'room', room: 'budget', page: 'detail', params: { id: 'guitar' }, visitStart: true } },
    });
    expect(scriptRequest([today], world, 'today', req('go', { room: 'budget' }), true)).toEqual({
      ok: true,
      op: { type: 'push', entry: { kind: 'room', room: 'budget', page: null, params: {}, visitStart: true } },
    });
  });

  it('goes back to a page that lies below instead of opening it a second time', () => {
    const deep: Entry[] = [today, page('today', 'list'), page('today', 'detail', { id: 'a' }), { kind: 'room', room: 'budget', page: null, params: {}, visitStart: true }];
    const ask = (stack: Entry[], room: string, r: ReturnType<typeof req>) => scriptRequest(stack, world, room, r, true);
    // The room at the bottom, named or not, and its first page by its name.
    expect(ask(deep, 'budget', req('go', { room: 'today' }))).toEqual({ ok: true, op: { type: 'backTo', index: 0, entry: today } });
    expect(ask(deep.slice(0, 3), 'today', req('push', { page: world.rooms.today.pages[0] }))).toEqual({ ok: true, op: { type: 'backTo', index: 0, entry: today } });
    expect(ask(deep.slice(0, 3), 'today', req('push', { page: 'list' }))).toEqual({ ok: true, op: { type: 'backTo', index: 1, entry: deep[1] } });
    // The same page about something else is another page.
    expect(ask(deep, 'budget', req('go', { room: 'today', page: 'detail', params: { id: 'b' } }))).toMatchObject({ op: { type: 'push' } });
    // A dock room has one place, in her home: from there the camera goes, from above it the pages come off as well.
    const me: Entry = { kind: 'room', room: 'me', page: null, params: {} };
    expect(ask([today], 'today', req('go', { room: 'me' }))).toEqual({ ok: true, op: { type: 'replaceBase', entry: me } });
    expect(ask(deep, 'budget', req('go', { room: 'me' }))).toEqual({ ok: true, op: { type: 'backTo', index: 0, entry: me } });
    expect(openRoom([today, { kind: 'screen', name: 'rooms' }], world, 'me')).toEqual({ ok: true, op: { type: 'backTo', index: 0, entry: me } });
    expect(openRoom([today, { kind: 'screen', name: 'rooms' }], world, 'budget')).toMatchObject({ op: { type: 'push' } });
    // Where the user is already nothing opens.
    expect(ask([today], 'today', req('go', { room: 'today' }))).toEqual({ ok: true, op: { type: 'scrollTop' } });
    // A sheet is asked for anew each time.
    expect(ask([today, page('today', 'add')], 'today', req('sheet', { page: 'add' }))).toMatchObject({ op: { type: 'push' } });
  });

  it('refuses requests from a page that is not on top, to missing pages or rooms, and with bad params', () => {
    expect(scriptRequest([today], world, 'today', req('push', { page: 'list' }), false)).toEqual({ ok: false, reason: 'not_on_top' });
    expect(scriptRequest([today], world, 'today', req('push', { page: 'nope' }), true)).toEqual({ ok: false, reason: 'unknown_page' });
    expect(scriptRequest([today], world, 'today', req('go', { room: 'nope' }), true)).toEqual({ ok: false, reason: 'unknown_room' });
    expect(scriptRequest([today], world, 'today', req('go', { room: 'budget', page: 'nope' }), true)).toEqual({ ok: false, reason: 'unknown_page' });
    const long = 'x'.repeat(201);
    for (const params of [{ id: long }, { _go: 1 }, { o: {} }, { n: Infinity }, { roomId: 'budget' }, { page: 'x' }]) {
      expect(scriptRequest([today], world, 'today', req('push', { page: 'list', params: params as never }), true)).toEqual({ ok: false, reason: 'bad_params' });
    }
    expect(scriptRequest([today], world, 'today', req('back'), true)).toEqual({ ok: false, reason: 'nothing_to_close' });
  });

  it('allows a visit of root + 3 pages; a fourth push is refused; sheets do not count; go starts a new visit', () => {
    const three: Entry[] = [today, page('today', 'list'), page('today', 'detail')];
    expect(visitDepth(three)).toBe(3);
    expect(scriptRequest(three, world, 'today', req('push', { page: 'more' }), true).ok).toBe(true);
    const four = [...three, page('today', 'more')];
    expect(scriptRequest(four, world, 'today', req('push', { page: 'list', params: { id: 'b' } }), true)).toEqual({ ok: false, reason: 'depth' });
    expect(visitDepth([...three, { kind: 'room', room: 'today', page: 'add', params: {}, sheet: true }])).toBe(3);
    const again: Entry[] = [...four, { kind: 'room', room: 'today', page: null, params: {}, visitStart: true }];
    expect(visitDepth(again)).toBe(1);
    expect(scriptRequest(again, world, 'today', req('push', { page: 'list' }), true).ok).toBe(true);
  });

  it('keeps the global stack at 12 entries', () => {
    const stack: Entry[] = [today];
    while (stack.length < MAX_STACK) stack.push({ kind: 'room', room: stack.length % 2 ? 'budget' : 'today', page: null, params: { n: stack.length }, visitStart: true });
    expect(scriptRequest(stack, world, 'today', req('go', { room: 'budget', params: { n: 99 } }), true)).toEqual({ ok: false, reason: 'stack_full' });
  });
});

describe('Chat from the dialog (§5.7)', () => {
  it('pushes Chat above the current page, so back returns there', () => {
    expect(openChat([today, page('today', 'detail')])).toEqual({ ok: true, op: { type: 'push', entry: { kind: 'chat' } } });
    expect(openChat([today, { kind: 'chat' }])).toEqual({ ok: true, op: { type: 'none' } });
  });
});

describe('links (§5.1)', () => {
  it('on cold start puts Today beneath every valid target other than Today itself', () => {
    expect(coldStart(world, page('budget', 'detail', { id: '1' }))).toEqual([today, page('budget', 'detail', { id: '1' })]);
    expect(coldStart(world, roomRoot('me'))).toEqual([today, roomRoot('me')]);
    expect(coldStart(world, { kind: 'chat' })).toEqual([today, { kind: 'chat' }]);
    expect(coldStart(world, page('nope', 'x'))).toEqual([today]);
    expect(coldStart(world, null)).toEqual([today]);
  });

  it('while running pushes onto the current stack (e.g. onto Chat), unless the page is already on top', () => {
    expect(runningLink([{ kind: 'chat' }], world, page('budget', 'detail', { id: '1' }))).toEqual({
      ok: true,
      op: { type: 'push', entry: page('budget', 'detail', { id: '1' }) },
    });
    expect(runningLink([today, page('budget', 'detail', { id: '1' })], world, page('budget', 'detail', { id: '1' }))).toEqual({
      ok: true,
      op: { type: 'none' },
    });
    expect(runningLink([today], world, page('nope', 'x'))).toEqual({ ok: false, reason: 'unknown_room' });
  });
});

describe('a page a reload took away (design_navigation §3)', () => {
  it('takes its entry off, or shows the first page at the base', () => {
    const gone: World = { ...world, rooms: { ...world.rooms, today: { pages: ['main', 'list'] } } };
    expect(pageGone([today, page('today', 'detail')], gone)).toEqual({ ok: true, op: { type: 'pop' } });
    expect(pageGone([page('today', 'detail')], gone)).toEqual({ ok: true, op: { type: 'replaceBase', entry: today } });
    expect(pageGone([today, page('today', 'list')], gone)).toBeNull();
    expect(pageGone([today], gone)).toBeNull();
  });

  it('leaves a removed room, and a lone base whose room left the dock', () => {
    const { budget: _, ...rooms } = world.rooms;
    const removed = { ...world, rooms };
    expect(pageGone([today, roomRoot('budget')], removed)).toEqual({ ok: true, op: { type: 'pop' } });
    expect(pageGone([roomRoot('budget')], removed)).toEqual({ ok: true, op: { type: 'replaceBase', entry: today } });
    const undocked = { ...world, dock: ['today'] };
    expect(pageGone([roomRoot('me')], undocked)).toEqual({ ok: true, op: { type: 'replaceBase', entry: today } });
    expect(pageGone([today, roomRoot('me')], undocked)).toBeNull();
    expect(pageGone([roomRoot('me')], world)).toBeNull();
  });
});
