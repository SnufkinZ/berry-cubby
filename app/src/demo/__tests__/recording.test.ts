/** What a demo recording compares and how fast it plays (design_agent §4.10). */
import type { Item, Meta } from '../../agent/model/types';
import { turnStart } from '../player';
import { delayBefore, givenOutputs, kept, PACE } from '../recording';
import { localInstant, wallTime } from '../script';

const meta = (source: Meta['source'] = 'her'): Meta => ({ turn: 't', at: '', source });
const user = (text: string): Item => ({ type: 'message', role: 'user', text, meta: meta('user') });
const call = (id: string): Item => ({ type: 'tool-call', call: id, name: 'room.view', args: '{}', meta: meta() });
const output = (id: string, ok: boolean): Item => ({ type: 'tool-output', call: id, ok, output: '', meta: meta('tool') });

describe('the tool outputs a call is given', () => {
  it('are those after its last round of calls, in order', () => {
    const history = [user('hi'), call('a'), output('a', true), call('b'), call('c'), output('b', false), output('c', true)];
    expect(givenOutputs({ history })).toEqual([false, true]);
  });

  it('are none when the call starts a turn', () => {
    expect(givenOutputs({ history: [user('hi')] })).toEqual([]);
    expect(turnStart({ history: [user('hi')] })).toBe('user');
    expect(turnStart({ history: [user('hi'), call('a'), output('a', true)] })).toBeNull();
  });

  it('a turn a perception started says which', () => {
    const said = (text: string): Item => ({ type: 'message', role: 'user', text, meta: meta('system') });
    expect(turnStart({ history: [said('[They allowed what you asked: x]')] })).toBe('allowed');
    expect(turnStart({ history: [said('[They declined what you asked: x]')] })).toBe('declined');
    expect(turnStart({ history: [said('[They opened the app]')] })).toBe('other');
  });
});

describe('the pace', () => {
  it('keeps the recorded gaps, but never waits long', () => {
    expect(delayBefore({ kind: 'tool-call', call: 'a', name: 'x', args: '' }, 100)).toBe(100);
    expect(delayBefore({ kind: 'tool-call', call: 'a', name: 'x', args: '' }, 30_000)).toBe(PACE.maxWait);
  });

  it('lets text arrive at least as fast as the floor', () => {
    const text = 'x'.repeat(20);
    expect(delayBefore({ kind: 'text-delta', text }, 5000)).toBe((20 / PACE.charsPerSecond) * 1000);
    expect(delayBefore({ kind: 'text-delta', text }, 100)).toBe(100);
  });

  it('keeps no reasoning', () => {
    expect(kept({ kind: 'reasoning', opaque: {} })).toBe(false);
    expect(kept({ kind: 'message', text: 'hi' })).toBe(true);
  });
});

it('places a line’s time on the demo’s date, in local time', () => {
  const at = new Date(localInstant('2026-12-10', '18:40'));
  expect([at.getFullYear(), at.getMonth(), at.getDate(), at.getHours(), at.getMinutes()]).toEqual([2026, 11, 10, 18, 40]);
});

it('gives her ids a time that is the same in every time zone', () => {
  expect(wallTime('2026-12-10', '15:00')).toBe(Date.UTC(2026, 11, 10, 15, 0));
});
