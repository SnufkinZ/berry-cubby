import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { speed } from '../../render/speed';
import { FeelPage } from '../feelPage';

const mockShare = jest.fn(async (_: string) => false);
jest.mock('@react-native-async-storage/async-storage', () => jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('../SpeedWatch', () => ({ uiFrames: () => ({ count: 9, late: 1, frozen: 0, longest: 40 }) }));
jest.mock('../shareText', () => ({ shareText: (text: string) => mockShare(text) }));
jest.mock('../debugMode', () => ({ useDebugMode: () => true }));
jest.mock('../ShellProvider', () => ({ useShell: () => ({ herName: 'Juni' }) }));
jest.mock('../SurfaceTrialLoader', () => ({ SurfaceTrial: () => null }));
jest.mock('../../i18n', () => ({ ...jest.requireActual('../../i18n'), useT: () => (key: string, values?: object) => `${key}${values ? ` ${JSON.stringify(values)}` : ''}` }));

const button = (key: string) => screen.getByRole('button', { name: key });

it('runs a test across a visit elsewhere and shares its numbers with the canvas used', async () => {
  const os = Platform.OS;
  Platform.OS = 'android';
  try {
    const page = await render(<FeelPage />);
    await fireEvent.press(screen.getByRole('radio', { name: 'shell.feel_use_b' }));
    await fireEvent.press(button('shell.feel_start'));
    expect(screen.getByRole('radio', { name: 'shell.feel_use_a' })).toBeDisabled();
    await page.unmount();

    await act(async () => {
      speed.leaving('dock', 'x/');
      speed.arrived('x/', performance.now());
      speed.leaving('page', 'x/p');
    });
    await render(<FeelPage />);
    await fireEvent.press(button('shell.feel_stop'));
    await screen.findByText(/feel_r_run.*feel_canvas_b/);
    await fireEvent.press(button('shell.feel_share'));
    expect(mockShare.mock.calls[0][0]).toMatch(/feel_m_ready.*feel_w_first[^]*feel_m_ready.*feel_w_page.*feel_r_none/);
  } finally {
    Platform.OS = os;
  }
});
