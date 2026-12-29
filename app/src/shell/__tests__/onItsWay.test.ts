/** Deciding before what was said last has arrived (design_navigation §5.2). */
import { roomRoot, scriptRequest, type Entry, type World } from '../navigation';
import { sameTop, stackAhead, toldPlaces } from '../onItsWay';

const world: World = { rooms: { today: { pages: ['main', 'list', 'detail'] }, me: { pages: ['main'] } }, dock: ['today', 'me'], home: 'today' };
const page = (name: string): Entry => ({ kind: 'room', room: 'today', page: name, params: {} });
const item = (key: string, entry: Entry) => ({ key, entry });
const base = item('dock:today', roomRoot('today')), list = item('a', page('list')), detail = item('b', page('detail'));

function way(...first: Parameters<ReturnType<typeof stackAhead>['arrive']>[0]) {
  let now = 0;
  const w = stackAhead(() => now);
  w.arrive(first);
  return { ...w, wait: (ms: number) => { now += ms; }, ask: (action: 'back' | 'push' | 'go', page?: string) =>
    scriptRequest(w.ahead().map((x) => x.entry), world, 'today', { action, page, ...(action === 'go' && { room: 'today' }) } as never, true) };
}

it('goes back and then on in one breath: the second is decided from where the first leads', () => {
  const w = way(base, list);
  expect(w.ask('back')).toEqual({ ok: true, op: { type: 'pop' } });
  w.cut(1);
  expect(w.moving()).toBe(true);
  expect(w.ask('push', 'detail')).toMatchObject({ ok: true, op: { type: 'push' } });
  // The page is made while the way back is done: the user has gone nowhere by themselves.
  const from = w.ahead();
  w.arrive([base]);
  expect(w.moving()).toBe(false);
  expect(sameTop(w.ahead(), from)).toBe(true);
});

it('does not go back twice for one page, nor to a page that is being left', () => {
  const w = way(base, list, detail);
  w.cut(2);
  // The list is on top by then.
  expect(w.ask('go', 'list')).toEqual({ ok: true, op: { type: 'scrollTop' } });
  w.cut(1);
  expect(w.ask('back')).toMatchObject({ ok: false, reason: 'nothing_to_close' });
});

it('waits until a page that was sent for is there, and no longer than a second', () => {
  const w = way(base);
  w.push(page('list'));
  expect(w.ahead()).toHaveLength(2);
  // The place in front changed first.
  w.arrive([item('dock:me', roomRoot('me'))]);
  expect(w.moving()).toBe(true);
  w.arrive([base, list]);
  expect(w.moving()).toBe(false);
  w.push(page('detail'));
  w.wait(1001);
  expect(w.moving()).toBe(false);
  expect(w.ahead()).toEqual([base, list]);
});

it('sees that the user went elsewhere', () => {
  expect(sameTop([base, list], [base])).toBe(false);
  expect(sameTop([item('dock:me', roomRoot('me'))], [base])).toBe(false);
});

it('tells what the camera said from what changed otherwise', () => {
  const t = toldPlaces();
  t.say(1);
  t.say(2);
  expect(t.last()).toBe(2);
  expect(t.hears(1)).toBe(true);
  t.seen(1);
  expect(t.hears(2)).toBe(true);
  expect(t.hears(0)).toBe(false);
});

it('waits for nothing once the shell has caught up: there and back while it was busy', () => {
  const t = toldPlaces();
  t.say(1);
  t.say(0);
  // Both arrived at once, so the place in front never changed.
  t.seen(0);
  expect(t.last()).toBeUndefined();
  // Later the way back leads to 1: that is news, and the camera has to go there.
  expect(t.hears(1)).toBe(false);
});
