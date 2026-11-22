import { render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Animated, Text as RNText } from 'react-native';

import { Bubble, Button, Checkbox, Progress, Switch, Text } from '../components';
import { __resetReducedMotionForTests } from '../motion';
import { limits } from '../tokens';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('expo-localization', () => ({
  getLocales: () => [{ languageTag: 'en-US', regionCode: 'US' }],
  getCalendars: () => [{ timeZone: 'UTC', uses24hourClock: false }],
}));

const flat = (style: unknown) => Object.assign({}, ...[style].flat(Infinity).filter(Boolean));

beforeEach(() => {
  __resetReducedMotionForTests();
  jest.restoreAllMocks();
});

describe('accessibility state (visual system §6.1.6)', () => {
  it('exposes switch and checkbox state through aria props', async () => {
    await render(
      <>
        <Switch label="Reminders" on />
        <Checkbox label="Water the plants" checked={false} disabled />
      </>,
    );
    expect(screen.getByRole('switch', { name: 'Reminders', checked: true })).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'Water the plants', checked: false, disabled: true })).toBeTruthy();
  });

  it('exposes progress values', async () => {
    await render(<Progress value={3} max={5} />);
    expect(screen.getByRole('progressbar')).toHaveAccessibilityValue({ min: 0, max: 5, now: 3 });
  });

  it('gives expandable text a 44-tall button with its expanded state', async () => {
    await render(<Text maxLines={1}>A long line</Text>);
    const toggle = screen.getByRole('button', { expanded: false });
    expect(flat(toggle.props.style).minHeight).toBeGreaterThanOrEqual(limits.minTouch);
  });

  it('keeps buttons within their container so long labels wrap', async () => {
    await render(<Button>A very long label</Button>);
    expect(flat(screen.getByRole('button').props.style)).toMatchObject({ maxWidth: '100%', flexShrink: 1 });
  });
});

describe('reduced motion (visual system §5)', () => {
  it('starts no animation before the system setting is known, and none once it says reduce', async () => {
    let answer!: (v: boolean) => void;
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockReturnValue(new Promise((r) => (answer = r)));
    const timing = jest.spyOn(Animated, 'timing');
    await render(<Bubble>
        <RNText>Hi</RNText>
      </Bubble>);
    expect(timing).not.toHaveBeenCalled();
    answer(true);
    await screen.findByText('Hi');
    expect(timing).not.toHaveBeenCalled();
  });

  it('animates later mounts once the system allows motion', async () => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
    const timing = jest.spyOn(Animated, 'timing');
    const first = await render(
      <Bubble>
        <RNText>Hi</RNText>
      </Bubble>,
    );
    await screen.findByText('Hi');
    // The first mount happened before the setting was known: no late pop.
    expect(timing).not.toHaveBeenCalled();
    await first.unmount();
    await render(
      <Bubble>
        <RNText>Again</RNText>
      </Bubble>,
    );
    expect(timing).toHaveBeenCalled();
  });
});
