import { contrastRatio } from '../../design/contrast';
import { art1, rect, tile } from '../../blocks/build';
import { WARM_CABIN } from '../../blocks/packs/warmCabin';
import { WARM_CABIN_SHADER } from '../../blocks/packs/warmCabinShader';
import { playback } from '../../blocks/playback';
import { makeShaderBuilder, skyAt } from '../../blocks/shaderBuffers';
import { flatWindowSky } from '../../blocks/windowLightSky';
import { createStatusBand, flatLightness, shaderLightness, type ReadLightness } from '../../render/blocks/statusBand';
import { chrome, resolveTheme, themes } from '../../design/tokens';
import type { LogicConnection, LogicLayer, LogicMessage, RenderMessage } from '../../protocol';
import type { Entry, World } from '../navigation';
import { RoomHost } from '../RoomHost';
import { entryFromRoute, hrefFor, ROUTE } from '../routes';

jest.mock('expo-localization', () => ({
  getLocales: () => [{ languageTag: 'en-US', regionCode: 'US' }],
  getCalendars: () => [{ timeZone: 'UTC', uses24hourClock: false }],
}));

const world: World = {
  rooms: { today: { pages: ['main', 'detail'] }, me: { pages: ['main'] }, budget: { pages: ['list', 'detail'] } },
  dock: ['today', 'me'],
  home: 'today',
};

/** Records what each opened room was sent. */
function recordingLogic() {
  const opened: { room: string; sent: RenderMessage[]; closed: boolean }[] = [];
  const layer: LogicLayer = {
    open(ref): LogicConnection {
      const rec = { room: ref.id, sent: [] as RenderMessage[], closed: false };
      opened.push(rec);
      return {
        send: (m) => rec.sent.push(m),
        subscribe: (_l: (m: LogicMessage) => void) => () => {},
        close: () => {
          rec.closed = true;
        },
      };
    },
  };
  return { layer, opened };
}

const root = (room: string): Entry => ({ kind: 'room', room, page: null, params: {} });

describe('room host (design_navigation §4.4, §5.3)', () => {
  it('opens a room on its first page instance and lists exactly the instances opening', () => {
    const { layer, opened } = recordingLogic();
    const host = new RoomHost(layer, world, () => {});
    host.sync([
      { key: 'a', entry: root('today') },
      { key: 'b', entry: { kind: 'room', room: 'budget', page: 'detail', params: { id: '7' }, visitStart: true } },
    ]);
    expect(opened.map((o) => o.room)).toEqual(['today', 'budget']);
    expect(opened[1].sent).toEqual([{ type: 'pages', open: [{ instance: 'p1', page: 'detail', params: { id: '7' } }] }]);
    expect(host.instance('a')).toBe('p1');
  });

  it('gives every page instance of a room one session and keeps instance names stable', () => {
    const { layer, opened } = recordingLogic();
    const host = new RoomHost(layer, world, () => {});
    host.sync([{ key: 'a', entry: root('today') }]);
    host.sync([
      { key: 'a', entry: root('today') },
      { key: 'b', entry: { kind: 'room', room: 'today', page: 'detail', params: { id: '1' } } },
    ]);
    expect(opened).toHaveLength(1);
    expect(opened[0].sent.at(-1)).toEqual({
      type: 'pages',
      open: [
        { instance: 'p1', page: 'main', params: {} },
        { instance: 'p2', page: 'detail', params: { id: '1' } },
      ],
    });
    expect(host.session('today')).toBe(host.session('today'));
  });

  it('keeps dock rooms open with no pages, and closes other rooms when they leave the stack', () => {
    const { layer, opened } = recordingLogic();
    const host = new RoomHost(layer, world, () => {});
    host.sync([
      { key: 'a', entry: root('today') },
      { key: 'b', entry: { kind: 'room', room: 'budget', page: null, params: {}, visitStart: true } },
    ]);
    host.sync([{ key: 'c', entry: root('me') }]);
    const [today, budget] = opened;
    expect(today.closed).toBe(false);
    expect(today.sent.at(-1)).toEqual({ type: 'pages', open: [] });
    expect(budget.closed).toBe(true);
    expect(host.session('budget')).toBeNull();
    expect(host.session('today')).not.toBeNull();
  });

  it('does not resend an unchanged page list, and notifies listeners when instances change', () => {
    const { layer, opened } = recordingLogic();
    const host = new RoomHost(layer, world, () => {});
    const seen: number[] = [];
    host.subscribe(() => seen.push(host.getVersion()));
    host.sync([{ key: 'a', entry: root('today') }]);
    host.sync([{ key: 'a', entry: root('today') }]);
    expect(opened[0].sent).toHaveLength(1);
    expect(seen).toEqual([1]);
  });

  it('resends the measured band only when it changes, preserving the other open instances', () => {
    const { layer, opened } = recordingLogic();
    const host = new RoomHost(layer, world, () => {});
    const stack = [
      { key: 'a', entry: root('today') },
      { key: 'b', entry: { kind: 'room' as const, room: 'today', page: 'detail', params: { id: 3 } } },
    ];
    host.sync(stack, () => ({ top: 18, bottom: 4 }));
    const session = host.session('today')!;
    session.setChrome(host.instance('b')!, { top: 37, bottom: 4 });
    session.setChrome(host.instance('b')!, { top: 37, bottom: 4 });
    expect(opened).toHaveLength(1);
    expect(opened[0].sent).toHaveLength(2);
    expect(opened[0].sent[1]).toEqual({ type: 'pages', open: [
      { instance: 'p1', page: 'main', params: {}, chrome: { top: 18, bottom: 4 } },
      { instance: 'p2', page: 'detail', params: { id: 3 }, chrome: { top: 37, bottom: 4 } },
    ] });
  });

  it('hands navigation requests to the shell with their room', () => {
    let listener: ((m: LogicMessage) => void) | null = null;
    const layer: LogicLayer = {
      open: () => ({
        send: () => {},
        subscribe: (l) => {
          listener = l;
          return () => {};
        },
        close: () => {},
      }),
    };
    const host = new RoomHost(layer, world, () => {});
    const got: string[] = [];
    host.setRequestHandler((room, r) => got.push(`${room}:${r.action}:${r.from}`));
    host.sync([{ key: 'a', entry: root('today') }]);
    listener!({ type: 'navigate', from: 'p1', action: 'push', page: 'detail', params: {} });
    expect(got).toEqual(['today:push:p1']);
  });
});

describe('routes (§4.1)', () => {
  it('round-trips entries through hrefs and route params', () => {
    const cases: [Entry, string][] = [
      [root('today'), ROUTE.root],
      [{ kind: 'room', room: 'budget', page: 'detail', params: { id: '7' } }, ROUTE.page],
      [{ kind: 'room', room: 'budget', page: 'detail', params: { id: '7' }, visitStart: true }, ROUTE.page],
      [{ kind: 'room', room: 'today', page: 'detail', params: {}, sheet: true }, ROUTE.sheet],
      [{ kind: 'chat' }, ROUTE.chat],
      [{ kind: 'screen', name: 'profile' }, ROUTE.profile],
    ];
    for (const [entry, name] of cases) {
      const href = hrefFor(entry);
      expect(entryFromRoute(name, href.params)).toEqual(entry);
    }
  });

  it('keeps numbers and booleans through the URL, and never lets a param replace the room or page', () => {
    const entry: Entry = { kind: 'room', room: 'budget', page: 'detail', params: { id: '7', count: 3, done: false, label: 'false', 'a:b,c%': 4 } };
    const href = hrefFor(entry);
    expect(entryFromRoute(ROUTE.page, href.params)).toEqual(entry);
    const sneaky = hrefFor({ kind: 'room', room: 'today', page: 'detail', params: { roomId: 'me', page: 'x' } as never });
    expect(href.params?.roomId).toBe('budget');
    expect(sneaky.params).toMatchObject({ roomId: 'today', page: 'detail' });
  });

  it('ignores platform keys, and reads the place in front of her home', () => {
    expect(entryFromRoute(ROUTE.root, { roomId: 'today', _x: '1', id: '3' })).toEqual({ kind: 'room', room: 'today', page: null, params: { id: '3' } });
    expect(entryFromRoute(ROUTE.home, {})).toEqual({ kind: 'room', room: 'today', page: null, params: {} });
    expect(entryFromRoute(ROUTE.home, { at: 'me' })).toMatchObject({ kind: 'room', room: 'me' });
    expect(entryFromRoute(ROUTE.home, { at: 'chat' })).toEqual({ kind: 'chat' });
    // A place of her home, and the same page above it.
    expect(hrefFor({ kind: 'chat' }, true)).toEqual({ pathname: '/', params: { at: 'chat' } });
    expect(hrefFor({ kind: 'chat' })).toEqual({ pathname: '/chat' });
    expect(entryFromRoute('somewhere', {})).toBeNull();
  });
});

describe('chrome contrast (§6 invariant 8, §7)', () => {
  const theme = resolveTheme(themes.default);
  const s = theme.semantic;
  /** `fg` over a fill drawn at an opacity on a backdrop. */
  const over = (fill: string, opacity: number, backdrop: string) => {
    const ch = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
    const mix = [0, 1, 2].map((i) => Math.round(ch(fill, i) * opacity + ch(backdrop, i) * (1 - opacity)));
    return `#${mix.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  };

  it.each(['#000000', '#FFFFFF'])('dock icons reach 3:1 over the dock on %s, blurred or solid', (backdrop) => {
    for (const fill of [chrome.dock, chrome.dockSolid]) {
      const bg = over(s[fill.color], fill.opacity, backdrop);
      expect(contrastRatio(s['ink-muted'], bg)).toBeGreaterThanOrEqual(3);
    }
  });

  it.each(['#000000', '#FFFFFF'])('the back button icon reaches 3:1 on %s', (backdrop) => {
    const bg = over(s[chrome.button.color], chrome.button.opacity, backdrop);
    expect(contrastRatio(s.ink, bg)).toBeGreaterThanOrEqual(3);
  });
});

const bandBackdrop = {
  id: '/backdrop', hash: WARM_CABIN.page.backdrop, art: art1(tile(1, 1, WARM_CABIN.page.backdrop)),
  x: 0, y: 0, size: { w: 100, h: 50 }, pageBackdrop: true as const,
};
function iconsFor(read: ReadLightness, row = 0) {
  const band = createStatusBand();
  const report = jest.fn();
  band.setSurface(undefined, read);
  band.setView({ report, width: 100, row, rows: 16, layers: [], offsets: new Map() });
  return report.mock.lastCall?.[0];
}

it('chooses status icons from the lit scene under the band', () => {
  const ink = { id: 'ink', hash: 'ink', art: art1(rect(100, 20, 'paint:ink')), x: 0, y: 30 };
  const scene = makeShaderBuilder(WARM_CABIN).build([bandBackdrop, ink], 100, 50,
    { at: 0, phase: 0, ripple: 0, frames: {} });
  const read = (hour: number) => shaderLightness(scene, skyAt(WARM_CABIN_SHADER, hour), WARM_CABIN_SHADER);
  expect(iconsFor(read(12))).toBe('dark');
  expect(iconsFor(read(23))).toBe('light');
  expect(iconsFor(read(12), 30)).toBe('light');
});

it('reads composited glass over the exterior sky when shaders are off', () => {
  const glass = { id: 'glass', hash: 'glass', art: art1(rect(100, 20, 'glass:clear')), x: 0, y: 0 };
  const read = (hour: number) => flatLightness(playback([bandBackdrop, glass], WARM_CABIN, 100, 50,
    true, undefined, flatWindowSky(WARM_CABIN_SHADER, hour)));
  expect(iconsFor(flatLightness(playback([bandBackdrop], WARM_CABIN, 100, 50)))).toBe('dark');
  expect(iconsFor(read(12))).toBe('dark');
  expect(iconsFor(read(0))).toBe('light');
});
