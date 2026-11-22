import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { useT } from '../hooks';
import * as store from '../store';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('expo-localization', () => ({
  getLocales: () => [{ languageTag: 'en-US', regionCode: 'US' }],
  getCalendars: () => [{ timeZone: 'UTC', uses24hourClock: false }],
}));

function Probe({ k, vars }: { k: string; vars?: Record<string, string | number> }) {
  const t = useT();
  return <Text testID="out">{t(k, vars)}</Text>;
}

beforeEach(async () => {
  store.__resetForTests();
  await AsyncStorage.clear();
  await store.initI18n();
});

describe('useT (design_i18n §4.2, §5)', () => {
  it('selects plural forms by count', async () => {
    await render(<Probe k="today.tasks_left" vars={{ count: 1 }} />);
    expect(screen.getByTestId('out')).toHaveTextContent('1 task left');
    await render(<Probe k="today.tasks_left" vars={{ count: 4 }} />);
    expect(screen.getByTestId('out')).toHaveTextContent('4 tasks left');
  });

  it('never shows a missing key', async () => {
    await render(<Probe k="no.such.key" />);
    expect(screen.getByTestId('out')).toHaveTextContent('');
  });

  it('re-renders on a language switch', async () => {
    await render(<Probe k="today.title" />);
    expect(screen.getByTestId('out')).toHaveTextContent('Today');
    await act(() => store.setLanguagePreference('zh-Hans'));
    expect(screen.getByTestId('out')).toHaveTextContent('今天');
  });

  it('applies the pseudo-locale in development mode', async () => {
    await render(<Probe k="today.title" />);
    await act(async () => store.setDevOverrides({ pseudo: true }));
    expect(screen.getByTestId('out')).toHaveTextContent(/^⟦Töd.ý~+⟧$/);
  });
});
