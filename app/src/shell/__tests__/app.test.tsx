/**
 * The navigation shell end to end (docs/ui/design_navigation.md §7): the real
 * routes and layout, the official rooms running in the engine (QuickJS as
 * WebAssembly in a worker thread).
 */
import { turnOffDebug, turnOnDebug } from '../debugMode';
import { render } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, renderRouter, screen, testRouter, waitFor } from 'expo-router/testing-library';
import { BackHandler, DeviceEventEmitter, ScrollView, StyleSheet, Text } from 'react-native';

import * as i18n from '../../i18n/store';
import type { SqlConnection } from '../../data/store';
import type { LogicMessage } from '../../protocol';
import { RoomFrame } from '../../render/layout/RoomFrame';
import { PageView } from '../../render/RoomView';
import { RoomSession } from '../../render/session';
import { addToDock } from '../registry';
import { roomHistory } from '../roomHistory';
import { storedScript } from '../../template/storedScript';
import { router } from 'expo-router';
import { setLanguagePreference } from '../../i18n/store';
import { forgetHome } from '../../world/home';

// Exercise the same SQL and migrations as the installed app, with an isolated database.
let mockDb: SqlConnection;
jest.mock('expo-sqlite', () => ({
  openDatabaseAsync: async (name: string) => {
    const db = jest.requireActual('../../data/__tests__/nodeSqlite').testDatabase().connection;
    if (name === 'rooms.db') mockDb = db;
    return {
      ...db,
      execAsync: async (sql: string) => db.execSync(sql),
      runAsync: async (sql: string, ...p: never[]) => db.runSync(sql, ...p),
      getFirstAsync: async (sql: string, ...p: never[]) => db.getFirstSync(sql, ...p),
      getAllAsync: async (sql: string, ...p: never[]) => db.getAllSync(sql, ...p),
    };
  },
}));

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('expo-localization', () => ({
  getLocales: () => [{ languageTag: 'en-US', regionCode: 'US' }],
  getCalendars: () => [{ timeZone: 'UTC', uses24hourClock: false }],
}));
// The album and the phone's image tools: one picture, drawn anew at most 1568 wide.
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: async () => ({ canceled: false, assets: [{ uri: 'file:///photo.jpg' }] }) }));
jest.mock('expo-image-manipulator', () => {
  const context = (w: number): object => ({
    renderAsync: async () => ({ width: w, height: w / 2, saveAsync: async () => ({ width: w, height: w / 2, base64: '/9j/SMALL' }) }),
  });
  return { ImageManipulator: { manipulate: (_uri: string, o: { maxWidth: number }) => context(Math.min(4000, o.maxWidth)) }, SaveFormat: { JPEG: 'jpeg', WEBP: 'webp' } };
});
jest.mock('../pictureBytes', () => ({ letGo: () => undefined, sweepCopies: () => undefined, pictureBytes: async () => Uint8Array.of(0xff, 0xd8, 0xff) }));
jest.mock('../../agent/log/appFiles', () => ({ appFiles: () => jest.requireActual('../../agent/log/files').memoryFiles() }));
// Without words to say there is no key, and nothing is asked of a model.
let mockSays: string | null = null;
const mockAsked: { history: unknown[] }[] = [];
async function* mockStream(req: { history: unknown[] }) {
  mockAsked.push(req);
  // Her own turns, such as the greeting, say something else.
  yield { kind: 'message', text: JSON.stringify(req.history.at(-1)).includes('are you there?') ? mockSays : 'Hm.' };
  yield { kind: 'done', stop: 'end' };
}
jest.mock('../../agent/appClient', () => ({
  ...jest.requireActual('../../agent/appClient'),
  profileKey: async () => (mockSays === null ? null : 'key'),
  appModelClient: () => ({ kind: 'openai-responses', stream: mockStream }),
}));
// Rooms with code of hers run on the web only (scriptSwitch.ts).
let mockScripts = false;
jest.mock('../../agent/tools/scriptSwitch', () => ({ get SCRIPTS_ON() { return mockScripts; } }));
jest.mock('../../design/fonts', () => ({ useAppFonts: () => true }));
jest.mock('expo-battery', () => ({ useLowPowerMode: () => false, isLowPowerModeEnabledAsync: async () => false, addLowPowerModeListener: () => ({ remove() {} }) }));
// React Native's status bar keeps its pending update as a module-level setImmediate handle.
// The first one is made under renderRouter's fake timers; once the tests switch to real
// timers, clearing that fake handle with Node's clearImmediate corrupts Node's count of
// pending immediates, and act(), which flushes through setImmediate, then never returns.
jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
// Today and her room are block rooms. Their controls and text are native views; the
// pixels are drawn by Skia, which does not load under Jest, so it draws nothing here.
jest.mock('@shopify/react-native-skia', () => {
  const nothing: unknown = new Proxy(() => nothing, {
    get: (_t, key) =>
      key === '__esModule' ? true : key === 'then' ? undefined : key === Symbol.toPrimitive ? () => 0 : nothing,
    apply: () => nothing,
    construct: () => nothing as object,
  });
  const draw = () => null;
  const components = ['Canvas', 'Group', 'Picture', 'ColorMatrix', 'Image', 'Paint'];
  return new Proxy({}, {
    get: (_t, key) =>
      key === '__esModule' ? true
        : key === 'useClock' ? () => ({ value: 0, get: () => 0 })
        : components.includes(String(key)) ? draw
        : nothing,
  });
});
// Only block pages use Reanimated. expo-router's testing library mocks it with
// `react-native-reanimated/mock`, which needs native worklets and comes out empty here,
// so that module is replaced by a stand-in running UI-thread values on the JS thread.
jest.mock('react-native-reanimated/mock', () => {
  const React = jest.requireActual('react');
  const { Text, View, ScrollView } = jest.requireActual('react-native');
  const shared = <T,>(value: T) => ({
    value,
    get() { return this.value; },
    set(next: T) { this.value = next; },
    addListener() {}, removeListener() {}, modify() {},
  });
  return {
    __esModule: true,
    default: { Text, View, ScrollView, createAnimatedComponent: <C,>(c: C) => c },
    makeMutable: shared,
    useAnimatedRef: () => React.useRef(null),
    useFrameCallback: () => ({ setActive() {}, isActive: false }),
    // What moves is there at once.
    withTiming: <T,>(v: T, _how?: object, over?: () => void) => { if (over) setTimeout(over, 0); return v; },
    Easing: { bezier: () => undefined },
    withDelay: <T,>(_ms: number, v: T) => v,
    useSharedValue: <T,>(v: T) => React.useState(() => shared(v))[0],
    useDerivedValue: <T,>(f: () => T) => shared(f()),
    useAnimatedReaction: () => {},
    useAnimatedScrollHandler: () => () => {},
    useAnimatedStyle: <T,>(f: () => T) => f(),
    useReducedMotion: () => false,
    isSharedValue: () => false,
  };
});
// Fingers on her home are answered on the UI thread; here its controls are used as a screen reader does.
jest.mock('react-native-gesture-handler', () => {
  const { View } = jest.requireActual('react-native');
  const none = () => ({});
  return {
    GestureDetector: ({ children }: { children: React.ReactNode }) => children, GestureHandlerRootView: View, GestureStateManager: { activate() {} },
    usePanGesture: none, useLongPressGesture: none, useManualGesture: none, useSimultaneousGestures: none,
  };
});
jest.mock('../../engine/platform', () => {
  const { wasmCore } = jest.requireActual('../../engine/__tests__/wasmCore');
  const core = wasmCore();
  (globalThis as { __engineCore?: { close(): void } }).__engineCore = core;
  return { platform: core.core };
});

jest.setTimeout(30000);

afterAll(async () => {
  await (globalThis as { __engineCore?: { close(): Promise<number> | void } }).__engineCore?.close();
});

beforeEach(async () => {
  // The engine answers from a worker thread in real time.
  jest.useRealTimers();
  mockScripts = false;
  forgetHome();
  i18n.__resetForTests();
  await AsyncStorage.clear();
  await i18n.initI18n();
  const { deviceStore } = jest.requireActual('../../data/sqlite');
  await deviceStore.prepare();
  deviceStore.load('today');
  mockDb.execSync("DELETE FROM room_state; DELETE FROM records; INSERT INTO records VALUES('2','task','user','2026-01-01','2026-01-01','{\"title\":\"Morning walk\",\"done\":false,\"important\":false}',NULL)");
});

const appDir = './src/app';

// expo-router's testing library fakes the timers while it starts the app, and `launch` takes the real ones
// back. A frame asked for in between would never come, and what her home was doing would stand still for good.
const realTimeout = setTimeout;
const frame = (run: (at: number) => void) => realTimeout(() => run(performance.now()), 16);
Object.defineProperty(global, 'requestAnimationFrame', { configurable: true, get: () => frame, set: () => undefined });

/**
 * Rooms lay out once their frame is measured; tests measure every frame on screen.
 * Block pages also measure each label before placing it; every label measures one line.
 */
async function measure() {
  const frames = ['room-frame', 'block-frame', 'place-frame', /^canvas:/].flatMap((id) => screen.queryAllByTestId(id));
  for (const f of frames) {
    await fireEvent(f, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 800 } } });
  }
  // Measuring labels are hidden and ignore touches, so RNTL neither finds nor fires on them by default.
  for (const label of screen.queryAllByTestId('measure-label', { includeHiddenElements: true })) {
    await act(() => label.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 120, height: 20 } } }));
  }
}

/** Waits for text, measuring frames that appear meanwhile. */
async function see(text: string) {
  await settle(() => !!screen.queryByText(text));
  expect(screen.getByText(text)).toBeOnTheScreen();
}

/** Waits for a condition, measuring frames and labels that appear meanwhile. */
async function settle(check: () => boolean) {
  for (let i = 0; i < 60; i++) {
    await measure();
    if (check()) return;
    await act(() => new Promise((r) => setTimeout(r, 100)));
  }
}

async function launch(url = '/') {
  const r = await renderRouter(appDir, { initialUrl: url });
  await act(async () => jest.runOnlyPendingTimers()); // e.g. the cold-start redirect
  jest.useRealTimers(); // renderRouter switches to fake timers; the engine needs real ones
  await see('Morning walk');
  // Behind the cover nothing can be pressed yet.
  await settle(() => !screen.queryByTestId('world-cover', { includeHiddenElements: true }));
  return r;
}

/** The place in front of her home, or the page above it. */
const at = (r: { getPathname(): string; getSearchParams(): Record<string, unknown> }) => (r.getPathname() === '/' ? String(r.getSearchParams().at ?? 'today') : r.getPathname());

/** The dock's tabs are reachable (it is hidden from accessibility while off screen). */
const dockShown = () => screen.queryAllByRole('tab').length > 0;

/**
 * Activates a control as a screen reader does. Block-page controls ignore touches
 * (fingers reach them through the canvas hit test, which needs real pixels), so
 * RNTL's press would skip them.
 */
async function activate(control: ReturnType<typeof screen.getByRole>) {
  // An accessibility click: no pointer type, and the control is its own target.
  const click = { nativeEvent: {}, target: control, currentTarget: control, stopPropagation() {} };
  await act(() => control.props.onClick(click));
}

/** Types into a block-page field; like its controls, it ignores touches until focused. */
async function type(field: ReturnType<typeof screen.getByRole>, text: string) {
  await act(() => field.props.onFocus());
  await act(() => field.props.onChangeText(text));
}

/** A 300-high keyboard over an 800-high window pads the frame by 300, and hiding it gives the room back. */
async function expectRoomForKeyboard(testID: string) {
  const padding = () => StyleSheet.flatten(screen.getByTestId(testID).props.style).paddingBottom ?? 0;
  const keyboard = (events: string[], screenY: number) => act(async () => {
    const endCoordinates = { screenX: 0, screenY, width: 400, height: 800 - screenY };
    for (const e of events) DeviceEventEmitter.emit(e, { duration: 0, easing: 'keyboard', endCoordinates });
  });
  await fireEvent(screen.getByTestId(testID), 'layout', { persist() {}, nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 800 } } });
  await keyboard(['keyboardWillShow', 'keyboardDidShow'], 500);
  await waitFor(() => expect(padding()).toBe(300));
  await keyboard(['keyboardWillHide', 'keyboardDidHide'], 800);
  await waitFor(() => expect(padding()).toBe(0));
}

/** The timer that waits for a quiet conversation would keep Jest running. */
function unrefLongTimers() {
  const real = setTimeout;
  return jest.spyOn(global, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) => {
    const timer = real(fn, ms);
    if ((ms ?? 0) > 60_000) timer.unref();
    return timer;
  }) as typeof setTimeout);
}

describe('navigation shell (design_navigation §5)', () => {
  it('opens on Today with the dock; checks a task; the add sheet hides the dock and adds a task', async () => {
    const r = await launch();
    expect(at(r)).toBe('today');
    expect(screen.getByRole('tab', { name: 'Today', selected: true })).toBeOnTheScreen();
    await see('1 thing left. One at a time.');
    await activate(screen.getByRole('checkbox', { name: 'Morning walk' }));
    await see('0 things left. One at a time.');
    expect(screen.getByRole('checkbox', { name: 'Morning walk' })).toBeChecked();

    await activate(screen.getByRole('button', { name: 'Add a task' }));
    await waitFor(() => expect(r.getPathname()).toBe('/room/today/sheet/add'), { timeout: 15000 });
    await see('Save');
    expect(dockShown()).toBe(false);
    // Today is still the base under the sheet, so it must not grow a back button.
    expect(screen.queryAllByRole('button', { name: 'Back', includeHiddenElements: true })).toHaveLength(0);
    await type(screen.getByLabelText('Task'), 'Call home');
    await settle(() => !screen.getByRole('button', { name: 'Save' }).props.accessibilityState.disabled);
    // A page is uncovered a few frames after its room has answered; nothing on it can be used before.
    await act(() => new Promise((r) => setTimeout(r, 100)));
    await activate(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(at(r)).toBe('today'), { timeout: 15000 });
    await see('Call home');
    await see('1 thing left. One at a time.');
    await waitFor(() => expect(dockShown()).toBe(true));
  });

  it('keeps a dock room’s state when switching away and back, and shows no figure in her room', async () => {
    const r = await launch();
    expect(screen.getAllByRole('button', { name: 'Talk to Juni' }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: "Juni's diary" })).toBeNull();
    await activate(screen.getByRole('tab', { name: "Juni's room" }));
    await waitFor(() => expect(at(r)).toBe('me'), { timeout: 15000 });
    await see('Watered 0 times');
    // Her diary lies in her room, and only there.
    await fireEvent.press(screen.getByRole('button', { name: "Juni's diary" }));
    await waitFor(() => expect(r.getPathname()).toBe('/diary'), { timeout: 15000 });
    await see("Juni hasn't written anything yet. An entry appears the day after you two talk.");
    await testRouter.back('/?at=me');
    await activate(screen.getByRole('button', { name: 'Water the plant' }));
    await see('Watered 1 time');
    // Only her own `me` in the scene; the peeking figure is not shown in her room.
    expect(screen.getAllByRole('button', { name: 'Talk to Juni' })).toHaveLength(1);

    await activate(screen.getByRole('tab', { name: 'Today' }));
    await waitFor(() => expect(at(r)).toBe('today'), { timeout: 15000 });
    await activate(screen.getByRole('tab', { name: "Juni's room" }));
    await see('Watered 1 time');
  });

  it('rewords her prompts in debug mode: keeps the draft, saves, goes back; the fixed rules cannot be typed in', async () => {
    const r = await launch();
    await testRouter.push('/prompts');
    await see('Turn on debug mode in Settings to see this page.');
    await act(async () => void (await turnOnDebug('1221')));
    await see('As shipped');
    const field = () => screen.getByLabelText('Character');
    expect(field().props.value).toContain('You are Juni');
    await fireEvent.changeText(field(), 'You are Juni, and you whisper.');
    await see('Not saved yet');
    await fireEvent.press(screen.getByRole('radio', { name: 'Basics' }));
    await see('Fixed safety rules');
    expect(screen.getByLabelText('Basics').props.value).not.toContain('# Safety floors');
    await fireEvent.press(screen.getByRole('radio', { name: 'Character' }));
    expect(field().props.value).toBe('You are Juni, and you whisper.');
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await see('Changed');

    // Typed while a slow save runs: the newer text stays, still to be saved.
    let stored = () => {};
    jest.mocked(AsyncStorage.setItem).mockImplementationOnce(() => new Promise((done) => (stored = () => done())));
    await fireEvent.changeText(field(), 'You sing.');
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await fireEvent.changeText(field(), 'You sing softly.');
    await act(async () => stored());
    expect(field().props.value).toBe('You sing softly.');
    await see('Not saved yet');

    await fireEvent.press(screen.getByRole('button', { name: 'Go back to the shipped text' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Tap again to delete your version' }));
    await see('As shipped');
    expect(field().props.value).toContain('You rarely say');
    await act(() => turnOffDebug());
    expect(r.getPathname()).toBe('/prompts');
  });

  it('opens the dialog from her; Android back closes it before anything else; Open Chat pushes Chat', async () => {
    // The shell's hardware-back listener, as Android would call it.
    type BackListener = Parameters<typeof BackHandler.addEventListener>[1];
    const handlers: BackListener[] = [];
    const spy = jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_e, h) => {
      handlers.push(h);
      return { remove: () => handlers.splice(handlers.indexOf(h), 1) };
    });
    const pressBack = async () => {
      let handled: boolean | null | undefined = false;
      await act(async () => {
        handled = handlers.at(-1)?.({} as never);
      });
      return handled;
    };

    const r = await launch();
    const [figure] = screen.getAllByRole('button', { name: 'Talk to Juni' });
    await activate(figure);
    expect(screen.getByLabelText('Message')).toBeOnTheScreen();
    await expectRoomForKeyboard('dialog-frame');

    expect(await pressBack()).toBe(true);
    expect(screen.queryByLabelText('Message')).toBeNull();
    expect(at(r)).toBe('today');
    // At Today with nothing open, back is left to the system (it leaves the app).
    expect(await pressBack()).toBe(false);
    spy.mockRestore();

    await activate(screen.getAllByRole('button', { name: 'Talk to Juni' })[0]);
    await fireEvent.press(screen.getByRole('button', { name: 'Open Chat' }));
    await waitFor(() => expect(r.getPathname()).toBe('/chat'), { timeout: 15000 });
    expect(dockShown()).toBe(false);
    await expectRoomForKeyboard('active-page-ready');
  });

  it('goes on answering while the user leaves Chat for a room', async () => {
    const r = await launch();
    await activate(screen.getAllByRole('button', { name: 'Talk to Juni' })[0]);
    await fireEvent.press(screen.getByRole('button', { name: 'Open Chat' }));
    await waitFor(() => expect(r.getPathname()).toBe('/chat'), { timeout: 15000 });
    mockSays = 'Here all along.';
    const timers = unrefLongTimers();
    try {
      await fireEvent.changeText(screen.getByLabelText('Message'), 'are you there?');
      await fireEvent.press(screen.getByRole('button', { name: 'Send' }));
      await testRouter.back('/');
      expect(screen.queryByText('Here all along.')).toBeNull();
      expect(screen.queryByTestId('dock-unread')).toBeNull();
      // Long enough to read it and type, with Chat closed.
      await act(async () => void (await new Promise((done) => setTimeout(done, 6000))));
      expect(screen.getByRole('tab', { name: 'Chat, new message from Juni' })).toBeOnTheScreen();
      await activate(screen.getAllByRole('button', { name: 'Talk to Juni' })[0]);
      // There at once: it was not waiting for Chat to open.
      expect(screen.getByText('Here all along.')).toBeOnTheScreen();
      expect(screen.queryByTestId('dock-unread')).toBeNull();
    } finally {
      mockSays = null;
      timers.mockRestore();
    }
  }, 40_000);

  it('sends a picture without words, made small first', async () => {
    const r = await launch();
    await activate(screen.getAllByRole('button', { name: 'Talk to Juni' })[0]);
    await fireEvent.press(screen.getByRole('button', { name: 'Open Chat' }));
    await waitFor(() => expect(r.getPathname()).toBe('/chat'), { timeout: 15000 });
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Add a picture' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Photos' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Remove this picture' })).toBeOnTheScreen());
    mockSays = 'Nice.';
    mockAsked.length = 0;
    const timers = unrefLongTimers();
    try {
      await fireEvent.press(screen.getByRole('button', { name: 'Send' }));
      await act(async () => void (await new Promise((done) => setTimeout(done, 200))));
      expect(screen.getByRole('button', { name: /A picture you sent/ })).toBeOnTheScreen();
      expect(screen.queryByRole('button', { name: 'Remove this picture' })).toBeNull();
      // She waits 2 s for more before she reads it.
      await act(async () => void (await new Promise((done) => setTimeout(done, 4000))));
      expect(JSON.stringify(mockAsked)).toContain('data:image/jpeg;base64,/9j/SMALL');
      expect(JSON.stringify(mockAsked)).toContain('"w":1568,"h":784');
      // Held, it goes to their own stickers, and from there into the chat again.
      await fireEvent(screen.getByRole('button', { name: /A picture you sent/ }), 'longPress');
      await fireEvent.press(screen.getByRole('button', { name: 'Save sticker' }));
      await waitFor(() => expect(screen.getByText(/^Saved/)).toBeOnTheScreen());
      await fireEvent.press(screen.getByRole('button', { name: 'Add a picture' }));
      await fireEvent.press(screen.getByRole('button', { name: 'Stickers' }));
      await waitFor(() => expect(screen.getByRole('button', { name: 'Send this picture' })).toBeOnTheScreen());
      await fireEvent.press(screen.getByRole('button', { name: 'Send this picture' }));
      await waitFor(() => expect(screen.getAllByRole('button', { name: /A picture you sent/ })).toHaveLength(2));
      await fireEvent(screen.getByRole('button', { name: 'Send this picture' }), 'longPress');
      await fireEvent.press(screen.getByRole('button', { name: 'Remove from my stickers' }));
      await waitFor(() => expect(screen.getByText(/^Nothing here yet/)).toBeOnTheScreen());
    } finally {
      mockSays = null;
      timers.mockRestore();
    }
  }, 40_000);

  it('moves and pins the shell body through accessibility actions across room visits', async () => {
    await launch();
    const figure = () => screen.getByTestId('companion-body');
    const perform = (actionName: string) => fireEvent(figure(), 'accessibilityAction', { nativeEvent: { actionName } });
    await perform('start');
    await perform('down');
    await perform('pin');
    expect(figure()).toHaveAccessibleName('Talk to Juni, pinned');
    expect(figure().props.accessibilityActions.map((a: { name: string }) => a.name)).toEqual(['unpin']);
    await activate(screen.getByRole('tab', { name: "Juni's room" }));
    await see('Watered 0 times');
    expect(screen.queryByTestId('companion-body')).toBeNull();
    await activate(screen.getByRole('tab', { name: 'Today' }));
    await see('Morning walk');
    expect(figure()).toHaveAccessibleName('Talk to Juni, pinned');
    await perform('unpin');
    await activate(figure());
    expect(screen.getByLabelText('Message')).toBeOnTheScreen();
  });

  it.each(['/prompts', '/memory', '/folder', '/feel', '/diary'])('goes back to Today from a cold start on %s', async (url) => {
    const r = await renderRouter(appDir, { initialUrl: url });
    await act(async () => jest.runOnlyPendingTimers());
    jest.useRealTimers();
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Back' }).length).toBeGreaterThan(0), { timeout: 15000 });
    await fireEvent.press(screen.getAllByRole('button', { name: 'Back' }).at(-1)!);
    await waitFor(() => expect(at(r)).toBe('today'), { timeout: 15000 });
  });

  it('puts Today beneath a cold-start link to a sheet', async () => {
    const r = await renderRouter(appDir, { initialUrl: '/room/today/sheet/add' });
    await act(async () => jest.runOnlyPendingTimers()); // the cold-start redirect
    jest.useRealTimers();
    await waitFor(() => expect(r.getPathname()).toBe('/room/today/sheet/add'), { timeout: 15000 });
    await see('Save');
    await type(screen.getByLabelText('Task'), 'Call home');
    await settle(() => !screen.getByRole('button', { name: 'Save' }).props.accessibilityState.disabled);
    await act(() => new Promise((r) => setTimeout(r, 100)));
    await activate(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(at(r)).toBe('today'), { timeout: 15000 });
    await see('Call home');
  });
});

it('draws no title over an official room and keeps the band still while the page scrolls', async () => {
  await launch();
  expect(screen.queryByTestId('block-title')).toBeNull();
  expect(screen.getAllByTestId('block-title-spoken', { includeHiddenElements: true })[0]).toHaveTextContent('Today');
  const bandHeight = () => StyleSheet.flatten(screen.getByTestId('block-top-band').props.style).height;
  const before = bandHeight();
  await fireEvent.scroll(screen.getByTestId('place-scroll'), { nativeEvent: {
    contentOffset: { x: 0, y: 200 }, contentSize: { width: 390, height: 1000 },
    layoutMeasurement: { width: 390, height: 800 },
  } });
  expect(bandHeight()).toBe(before);
});

it('puts her home into another language while it stays where it is', async () => {
  await launch();
  await see('Add a task');
  try {
    await act(() => setLanguagePreference('zh-Hans'));
    await see('添加任务');
    expect(screen.queryByText('Add a task')).toBeNull();
    // The room beside it too, though nobody has been there.
    await settle(() => !!screen.queryByText('给植物浇水', { includeHiddenElements: true }));
    expect(screen.getByText('给植物浇水', { includeHiddenElements: true })).toBeTruthy();
  } finally {
    await act(() => setLanguagePreference('en'));
  }
});

it('keeps how her home moves in the settings', async () => {
  await launch();
  await testRouter.push('/settings');
  await see('Near and far');
  expect(screen.getByRole('radio', { name: 'Medium' })).toBeChecked();
  expect(screen.getByRole('radio', { name: 'Raised' })).toBeChecked();
  await fireEvent.press(screen.getByRole('radio', { name: 'None' }));
  await fireEvent.press(screen.getByRole('radio', { name: 'In the bar' }));
  expect(screen.getByRole('radio', { name: 'None' })).toBeChecked();
  expect(JSON.parse((await AsyncStorage.getItem('berrycubby.home.look'))!)).toEqual({ depth: 'none', raised: false });
  await fireEvent.press(screen.getByRole('radio', { name: 'Medium' }));
  await fireEvent.press(screen.getByRole('radio', { name: 'Raised' }));
});

it.each([false, true])('keeps back and retry available after suspension (has snapshot: %s)', async hasSnapshot => {
  const session = new RoomSession();
  const listeners = new Set<(message: LogicMessage) => void>();
  const retry = jest.fn();
  session.open({ open: () => ({
    send: () => {}, close: () => {}, retry,
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
  }) }, 'room');
  const receive = (message: LogicMessage) => listeners.forEach(listener => listener(message));
  if (hasSnapshot) receive({ type: 'snapshot', protocol: 0, blocks: true, rev: 0, roots: {}, nodes: [] });
  const view = await render(<PageView session={session} instance="p1" kind="service" blockChrome={{
    insets: { top: 50, bottom: 0 }, statusRows: 16, onStatusStyle: () => {},
    overlay: () => <Text accessibilityRole="button">Back</Text>,
  }} />);
  try {
    await act(() => receive({ type: 'problem', problem: { code: 'room_suspended', detail: 'test' } }));
    await measure();
    expect(screen.getByRole('button', { name: 'Back' })).toBeOnTheScreen();
    expect(StyleSheet.flatten(screen.getByTestId('room-frame').props.style).paddingTop).toBeGreaterThan(100);
    await fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
    expect(retry).toHaveBeenCalledTimes(1);
  } finally {
    await view.unmount();
    session.close();
  }
});

it('does not restore an old position after the user scrolls a shorter page', async () => {
  const scrollTo = jest.spyOn(ScrollView.prototype, 'scrollTo').mockImplementation(() => {});
  try {
    await render(<RoomFrame kind="service" scroll edgeToEdge initialScrollY={200}><Text>Page</Text></RoomFrame>);
    const scroll = screen.getByTestId('block-page-scroll');
    await fireEvent(scroll, 'layout', { nativeEvent: { layout: { width: 390, height: 500 } } });
    await fireEvent(scroll, 'contentSizeChange', 390, 600);
    await fireEvent.scroll(scroll, { nativeEvent: {
      contentOffset: { x: 0, y: 60 }, contentSize: { width: 390, height: 600 },
      layoutMeasurement: { width: 390, height: 500 },
    } });
    await fireEvent(scroll, 'contentSizeChange', 390, 900);
    expect(scrollTo).not.toHaveBeenCalled();
  } finally {
    scrollTo.mockRestore();
  }
});

it('does not replay a scroll-to-top token when the same root regains focus', async () => {
  const scrollTo = jest.spyOn(ScrollView.prototype, 'scrollTo').mockImplementation(() => {});
  const frame = (token?: number) => <RoomFrame kind="service" scroll edgeToEdge scrollTopToken={token}><Text>Page</Text></RoomFrame>;
  try {
    const view = await render(frame(0));
    await view.rerender(frame(1));
    expect(scrollTo).toHaveBeenCalledWith({ y: 0, animated: true });
    scrollTo.mockClear();
    await view.rerender(frame());
    await view.rerender(frame(1));
    expect(scrollTo).not.toHaveBeenCalled();
    await view.rerender(frame(2));
    expect(scrollTo).toHaveBeenCalledTimes(1);
  } finally {
    scrollTo.mockRestore();
  }
});

it('restores the base offset when the hidden browser view loses it', async () => {
  const scrollTo = jest.spyOn(ScrollView.prototype, 'scrollTo').mockImplementation(() => {});
  const frame = (initialScrollY?: number) =>
    <RoomFrame kind="service" scroll edgeToEdge initialScrollY={initialScrollY}><Text>Page</Text></RoomFrame>;
  try {
    const view = await render(frame(0));
    const scroll = screen.getByTestId('block-page-scroll');
    await fireEvent(scroll, 'layout', { nativeEvent: { layout: { width: 390, height: 500 } } });
    await fireEvent(scroll, 'contentSizeChange', 390, 900);
    await view.rerender(frame());
    await view.rerender(frame(200));
    expect(scrollTo).toHaveBeenCalledWith({ y: 200, animated: false });
  } finally {
    scrollTo.mockRestore();
  }
});

it('puts a room she built in the dock with her icon, and draws no title over it', async () => {
  const r = await launch();
  const icon = { grain: 'block' as const, base: [{ w: 2, h: 2, legend: { a: 'wool:mint' }, rows: ['aa', 'aa'] }] };
  await act(async () => {
    expect(roomHistory.build({ room: 'garden', title: 'Garden', consent: true, patch: { id: 'p1', ops: [
      { op: 'art.put', name: 'u.p1.1', art: icon },
      { op: 'room.set', icon: 'u.p1.1' },
      { op: 'add', parent: 'page', at: { last: true }, node: { id: 'u.p1.2', type: 'text-frame', text: ['Hello garden'] } },
    ] } }).ok).toBe(true);
    expect(addToDock('garden')).toBe(true);
  });
  // Her build waits for the room's first open, so its entry carries the mark (block world §5.10.1).
  await activate(screen.getByRole('tab', { name: /^Garden, .+ built something here$/ }));
  await waitFor(() => expect(at(r)).toBe('garden'), { timeout: 15000 });
  await see('Hello garden');
  expect(screen.queryByTestId('block-title')).toBeNull();
  expect(screen.getAllByTestId('block-title-spoken', { includeHiddenElements: true }).at(-1)).toHaveTextContent('Garden');
});

it('leaves a sheet standing under a page that came above it, and closes nothing else with it', async () => {
  type BackListener = Parameters<typeof BackHandler.addEventListener>[1];
  const handlers: BackListener[] = [];
  const spy = jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_e, h) => {
    handlers.push(h);
    return { remove: () => void handlers.splice(handlers.indexOf(h), 1) };
  });
  /** The last one asked first, until one takes it. */
  const pressBack = async () => {
    let handled = false;
    await act(async () => { handled = [...handlers].reverse().some((h) => h({} as never)); });
    return handled;
  };
  try {
    const r = await launch();
    await activate(screen.getByRole('button', { name: 'Add a task' }));
    await waitFor(() => expect(r.getPathname()).toBe('/room/today/sheet/add'), { timeout: 15000 });
    await see('Save');
    // As a tapped notification does.
    await testRouter.push('/chat');
    expect(r.getPathname()).toBe('/chat');
    // Back takes the chat, and the sheet is still there to be used.
    await pressBack();
    await waitFor(() => expect(r.getPathname()).toBe('/room/today/sheet/add'), { timeout: 15000 });
    expect(await pressBack()).toBe(true);
    await waitFor(() => expect(at(r)).toBe('today'), { timeout: 15000 });

    // On its way down when the chat comes: the sheet goes and the chat stays.
    await activate(screen.getByRole('button', { name: 'Add a task' }));
    await waitFor(() => expect(r.getPathname()).toBe('/room/today/sheet/add'), { timeout: 15000 });
    await act(async () => {
      expect([...handlers].reverse().some((h) => h({} as never))).toBe(true);
      router.push('/chat');
    });
    await act(() => new Promise((go) => setTimeout(go, 200)));
    expect(r.getPathname()).toBe('/chat');
    expect(screen.queryByTestId('sheet', { includeHiddenElements: true })).toBeNull();
    await fireEvent.press(screen.getAllByRole('button', { name: 'Back' }).at(-1)!);
    await waitFor(() => expect(at(r)).toBe('today'), { timeout: 15000 });
  } finally {
    spy.mockRestore();
  }
});

it('goes back and on to another page in one handler', async () => {
  mockScripts = true;
  const r = await launch();
  const button = (id: string, text: string, f: string) => ({ id, type: 'button', text: [text], on: { click: { f, args: null } } });
  await act(async () => {
    const built = roomHistory.build({ room: 'steps', title: 'Steps', consent: true, patch: { id: 'p2', ops: [
      { op: 'script', script: storedScript({ bindings: ['one', 'two'], body: "function one() { room.push('one') }\nfunction two() { room.back(); room.push('two') }" }) },
      { op: 'add', parent: 'page', at: { last: true }, node: button('u.p2.1', 'To one', 'one') },
      { op: 'page.add', name: 'one', node: { id: 'u.p2.2', type: 'page', children: [button('u.p2.3', 'Rather two', 'two')] } },
      { op: 'page.add', name: 'two', node: { id: 'u.p2.4', type: 'page', children: [{ id: 'u.p2.5', type: 'text-frame', text: ['This is two'] }] } },
    ] } } as never);
    expect(built).toMatchObject({ ok: true });
    expect(addToDock('steps')).toBe(true);
  });
  await activate(screen.getByRole('tab', { name: /^Steps/ }));
  await waitFor(() => expect(at(r)).toBe('steps'), { timeout: 15000 });
  await see('To one');
  await settle(() => !!screen.queryByRole('button', { name: 'To one' }));
  await act(() => new Promise((go) => setTimeout(go, 300)));
  await activate(screen.getByRole('button', { name: 'To one' }));
  await waitFor(() => expect(r.getPathname()).toBe('/room/steps/one'), { timeout: 15000 });
  await see('Rather two');
  await act(() => new Promise((go) => setTimeout(go, 300)));
  await activate(screen.getByRole('button', { name: 'Rather two' }));
  await waitFor(() => expect(r.getPathname()).toBe('/room/steps/two'), { timeout: 15000 });
  await see('This is two');
  // Page one is gone: from two the way back leads to the room.
  await fireEvent.press(screen.getAllByRole('button', { name: 'Back' }).at(-1)!);
  await waitFor(() => expect(at(r)).toBe('steps'), { timeout: 15000 });
});

it('goes to a room and opens a page above it in one moment, and both arrive', async () => {
  const r = await launch();
  await act(async () => {
    const tab = screen.getByRole('tab', { name: "Juni's room" });
    tab.props.onClick({ nativeEvent: {}, target: tab, currentTarget: tab, stopPropagation() {} });
    router.push('/settings');
  });
  await waitFor(() => expect(r.getPathname()).toBe('/settings'), { timeout: 15000 });
  await act(() => new Promise((go) => setTimeout(go, 1500)));
  await fireEvent.press(screen.getAllByRole('button', { name: 'Back' }).at(-1)!);
  await waitFor(() => expect(at(r)).toBe('me'), { timeout: 15000 });
  expect(screen.getByRole('tab', { name: "Juni's room", selected: true })).toBeOnTheScreen();
});
