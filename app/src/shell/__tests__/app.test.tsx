/**
 * The navigation shell end to end (docs/ui/design_navigation.md §7): the real
 * routes and layout, the official rooms running in the engine (QuickJS as
 * WebAssembly in a worker thread).
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { BackHandler } from 'react-native';

import * as i18n from '../../i18n/store';
import type { SqlConnection } from '../../data/store';

// Exercise the same SQL and migrations as the installed app, with an isolated database.
let mockDb: SqlConnection;
jest.mock('expo-sqlite', () => ({
  openDatabaseSync: () => {
    mockDb = jest.requireActual('../../data/__tests__/nodeSqlite').testDatabase().connection;
    return mockDb;
  },
}));

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('expo-localization', () => ({
  getLocales: () => [{ languageTag: 'en-US', regionCode: 'US' }],
  getCalendars: () => [{ timeZone: 'UTC', uses24hourClock: false }],
}));
jest.mock('../../design/fonts', () => ({ useAppFonts: () => true }));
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
  i18n.__resetForTests();
  await AsyncStorage.clear();
  await i18n.initI18n();
  const { deviceStore } = jest.requireActual('../../data/sqlite');
  deviceStore.load('today');
  mockDb.execSync("DELETE FROM room_state; DELETE FROM records; INSERT INTO records VALUES('2','task','user','2026-01-01','2026-01-01','{\"title\":\"Morning walk\",\"done\":false,\"important\":false}',NULL)");
});

const appDir = './src/app';

/** Rooms lay out once their frame is measured; tests measure every frame on screen. */
async function measure() {
  for (const f of [...screen.queryAllByTestId('room-frame'), ...screen.queryAllByTestId(/^canvas:/)]) {
    await fireEvent(f, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 800 } } });
  }
}

/** Waits for text, measuring frames that appear meanwhile. */
async function see(text: string) {
  for (let i = 0; i < 60; i++) {
    await measure();
    if (screen.queryByText(text)) return;
    await act(() => new Promise((r) => setTimeout(r, 100)));
  }
  expect(screen.getByText(text)).toBeOnTheScreen();
}

async function launch(url = '/') {
  const r = await renderRouter(appDir, { initialUrl: url });
  await act(async () => jest.runOnlyPendingTimers()); // e.g. the cold-start redirect
  jest.useRealTimers(); // renderRouter switches to fake timers; the engine needs real ones
  await see('Morning walk');
  return r;
}

/** The dock's tabs are reachable (it is hidden from accessibility while off screen). */
const dockShown = () => screen.queryAllByRole('tab').length > 0;

describe('navigation shell (design_navigation §5)', () => {
  it('opens on Today with the dock; a pushed page hides it and shows the way back; back returns', async () => {
    const r = await launch();
    expect(r.getPathname()).toBe('/room/today');
    expect(screen.getByRole('tab', { name: 'Today', selected: true })).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Morning walk'));
    await waitFor(() => expect(r.getPathname()).toBe('/room/today/detail'), { timeout: 15000 });
    await see('Back to the list');
    expect(screen.getAllByRole('button', { name: 'Back' }).length).toBeGreaterThan(0);
    expect(dockShown()).toBe(false);

    await fireEvent.press(screen.getByText('Back to the list'));
    await waitFor(() => expect(r.getPathname()).toBe('/room/today'), { timeout: 15000 });
    await waitFor(() => expect(dockShown()).toBe(true));
  });

  it('keeps a dock room’s state when switching away and back, and shows no figure in her room', async () => {
    const r = await launch();
    expect(screen.getAllByRole('button', { name: 'Talk to Momo' }).length).toBeGreaterThan(0);
    await fireEvent.press(screen.getByRole('tab', { name: "Momo's room" }));
    await waitFor(() => expect(r.getPathname()).toBe('/room/me'), { timeout: 15000 });
    await see('Watered 0 times');
    await fireEvent.press(screen.getByText('Watered 0 times'));
    await see('Watered 1 time');
    // Only her own `me` in the scene; the peeking figure is not shown in her room.
    expect(screen.getAllByRole('button', { name: 'Talk to Momo' })).toHaveLength(1);

    await fireEvent.press(screen.getByRole('tab', { name: 'Today' }));
    await waitFor(() => expect(r.getPathname()).toBe('/room/today'), { timeout: 15000 });
    await fireEvent.press(screen.getByRole('tab', { name: "Momo's room" }));
    await see('Watered 1 time');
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
    const [figure] = screen.getAllByRole('button', { name: 'Talk to Momo' });
    await fireEvent.press(figure);
    expect(screen.getByLabelText('Message')).toBeOnTheScreen();

    expect(await pressBack()).toBe(true);
    expect(screen.queryByLabelText('Message')).toBeNull();
    expect(r.getPathname()).toBe('/room/today');
    // At Today with nothing open, back is left to the system (it leaves the app).
    expect(await pressBack()).toBe(false);
    spy.mockRestore();

    await fireEvent.press(screen.getAllByRole('button', { name: 'Talk to Momo' })[0]);
    await fireEvent.press(screen.getByRole('button', { name: 'Open Chat' }));
    await waitFor(() => expect(r.getPathname()).toBe('/chat'), { timeout: 15000 });
    expect(dockShown()).toBe(false);
  });

  it('moves and pins the shell body through accessibility actions across room visits', async () => {
    await launch();
    const figure = () => screen.getByTestId('companion-body');
    const perform = (actionName: string) => fireEvent(figure(), 'accessibilityAction', { nativeEvent: { actionName } });
    await perform('start');
    await perform('down');
    await perform('pin');
    expect(figure()).toHaveAccessibleName('Talk to Momo, pinned');
    expect(figure().props.accessibilityActions.map((a: { name: string }) => a.name)).toEqual(['unpin']);
    await fireEvent.press(screen.getByRole('tab', { name: "Momo's room" }));
    await see('Watered 0 times');
    expect(screen.queryByTestId('companion-body')).toBeNull();
    await fireEvent.press(screen.getByRole('tab', { name: 'Today' }));
    await see('Morning walk');
    expect(figure()).toHaveAccessibleName('Talk to Momo, pinned');
    await perform('unpin');
    await fireEvent.press(figure());
    expect(screen.getByLabelText('Message')).toBeOnTheScreen();
  });

  it('puts Today beneath a cold-start link to a sub-page', async () => {
    const r = await renderRouter(appDir, { initialUrl: '/room/today/detail?id=2' });
    await act(async () => jest.runOnlyPendingTimers()); // the cold-start redirect
    jest.useRealTimers();
    await waitFor(() => expect(r.getPathname()).toBe('/room/today/detail'), { timeout: 15000 });
    await see('Back to the list');
    await fireEvent.press(screen.getByText('Back to the list'));
    await waitFor(() => expect(r.getPathname()).toBe('/room/today'), { timeout: 15000 });
  });
});
