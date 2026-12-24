import { act, fireEvent, render, screen } from '@testing-library/react-native';

import en from '../../i18n/locales/en.json';
import zh from '../../i18n/locales/zh-Hans.json';
import { reportOf, speed, spread } from '../../render/speed';
import type { Flow } from '../../world/frames';
import { FeelPage, reportLines } from '../feelPage';
import type { Standard } from '../speedRun';

const mockShare = jest.fn(async (_: string) => false);
jest.mock('@react-native-async-storage/async-storage', () => jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('react-native-reanimated', () => ({ useSharedValue: jest.fn() }));
jest.mock('react-native-worklets', () => ({ scheduleOnRN: jest.fn(), scheduleOnUI: jest.fn(), runOnUIAsync: jest.fn() }));
jest.mock('../SpeedWatch', () => ({ uiFrames: () => ({ count: 9, late: 1, frozen: 0, longest: 40 }) }));
jest.mock('../shareText', () => ({ shareText: (text: string) => mockShare(text) }));
jest.mock('../debugMode', () => ({ useDebugMode: () => true }));
jest.mock('../ShellProvider', () => ({ useShell: () => ({ herName: 'Juni' }) }));
jest.mock('../SurfaceTrialLoader', () => ({ SurfaceTrial: () => null }));
jest.mock('../../i18n', () => ({ ...jest.requireActual('../../i18n'), useT: () => (key: string, values?: object) => `${key}${values ? ` ${JSON.stringify(values)}` : ''}` }));

const button = (key: string) => screen.getByRole('button', { name: key });

it('runs a test across a visit elsewhere and shares its numbers', async () => {
  const page = await render(<FeelPage />);
  await fireEvent.press(button('shell.feel_start'));
  await page.unmount();

  await act(async () => {
    speed.leaving('sheet', 'x/');
    speed.arrived('x/', performance.now());
    speed.leaving('page', 'x/p');
  });
  await render(<FeelPage />);
  await fireEvent.press(button('shell.feel_stop'));
  await screen.findByText(/feel_r_run/);
  await fireEvent.press(button('shell.feel_share'));
  expect(mockShare.mock.calls[0][0]).toMatch(/feel_m_ready.*feel_w_page.*feel_r_none[^]*feel_m_ready.*feel_w_sheet/);
});

const flow: Flow = { shown: 960, fps: 120, rate: { low: 120, high: 120 }, missed: 0, late: 1, long: 0, longest: 17, stop: [0, 17] };
const quick = { frames: spread([1, 2]), ms: spread([9, 14]), done: 16, wanted: 16 };
const opened = { recorded: true, flow, blank: 0, stop: [], wait: 900, lacking: 0, places: [{ place: 'today', ms: 420, longestTurn: 0, how: 'live' as const, kept: true }] };
const standard: Standard = {
  kind: 'standard', saving: true, rooms: 4, skippedChat: false, start: { sinceStart: 1800, wait: 700, lacking: 1, places: opened.places },
  fresh: { ...opened, wait: 4000, blank: 30 }, kept: opened,
  moving: { recorded: true, best: 120, swipe: { flow, blank: 0, stop: [] }, press: quick, busyPress: quick, move: quick, landed: true,
    prepared: { flow: { ...flow, long: 1, longest: 60 }, blank: 0, times: 3, work: 0.9, press: quick, pressWork: 0.9, stop: [{ name: 'live', ms: 41 }] } },
  pages: reportOf([]), keyboard: { ms: 210, above: -12 }, memory: { before: 300, after: 340 },
};

it.each([['English', en.shell], ['Chinese', zh.shell]])('says in words what the standard test saw, and whether that is good enough (%s)', (_, words) => {
  // Every key it asks for has words, and every blank in them is filled.
  const t = ((key: string, values: Record<string, unknown> = {}) => {
    const text = (words as Record<string, string>)[key.replace('shell.', '')];
    if (!text) throw new Error('No words for ' + key);
    return text.replace(/\{\{(\w+)\}\}/g, (_all, name: string) => {
      if (values[name] === undefined) throw new Error(`${key} lacks ${name}`);
      return String(values[name]);
    });
  }) as unknown as Parameters<typeof reportLines>[0];
  const lines = reportLines(t, standard), marked = (mark: string) => lines.filter((l) => l.startsWith(mark + ' '));
  // The start without a room, the cold opening twice, the stop while rooms were made, and the covered field.
  expect(marked('✗')).toHaveLength(5);
  expect(marked('✓').length).toBeGreaterThanOrEqual(7);
  expect(lines.some((l) => l.includes('41 ms'))).toBe(true);
  expect(reportLines(t, { ...standard, moving: null, fresh: null, kept: null, keyboard: null, skippedChat: true, memory: null, start: null }).filter((l) => l.startsWith('✗'))).toHaveLength(3);
  expect(reportLines(t, { kind: 'free', report: reportOf([]), used: { recorded: true, press: quick, move: { ...quick, wanted: 0 }, blank: 0, frames: { shown: 900, late: 3 } } })).toHaveLength(4);
});
