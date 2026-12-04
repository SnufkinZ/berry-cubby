/** The app, or a note that she is in another window (docs/design_agent.md §4.13). */
import { useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { View } from 'react-native';

import { currentCharacter, loadCharacter, subscribeCharacter, turnsDone } from '../agent/appMind';
import { Button, Text } from '../design/components';
import { useTheme } from '../design/theme';
import { space } from '../design/tokens';
import { useLocale, useT } from '../i18n';
import { beforeLeaving, oneHome } from './oneHome';

beforeLeaving(turnsDone);

export function OneHome({ children }: { children: ReactNode }) {
  const t = useT();
  const s = useTheme().semantic;
  const state = useSyncExternalStore(oneHome.subscribe, oneHome.state, () => 'checking' as const);
  const character = useSyncExternalStore(subscribeCharacter, currentCharacter, currentCharacter);
  const localeTag = useLocale().tag;
  const name = character.name[localeTag.startsWith('zh') ? 'zh-Hans' : 'en'];
  useEffect(() => {
    oneHome.start();
    void loadCharacter();
  }, []);
  if (state === 'here') return children;
  if (state === 'checking') return null;
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.m, padding: space.l, backgroundColor: s['surface-page'] }}>
      <Text role="body">{t(state === 'coming' ? 'shell.coming' : 'shell.elsewhere', { name })}</Text>
      {state === 'elsewhere' ? <View><Button onPress={oneHome.call}>{t('shell.call_over', { name })}</Button></View> : null}
    </View>
  );
}
