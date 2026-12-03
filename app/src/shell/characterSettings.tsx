/**
 * Which character lives here (design_agent §5.7). Each has its own
 * profile: memory, session log and wakes. Rooms and records are shared.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { View } from 'react-native';

import { chooseCharacter, currentCharacter, loadCharacter, subscribeCharacter } from '../agent/appMind';
import { greetingOn, loadGreeting, setGreeting, subscribeGreeting } from '../agent/greeting';
import { CHARACTERS } from '../agent/prompts';
import { Button, Card, Switch, Text } from '../design/components';
import { space } from '../design/tokens';
import { useLocale, useT } from '../i18n';

export function CharacterSettingsCard() {
  const t = useT();
  const zh = useLocale().tag.startsWith('zh');
  const chosen = useSyncExternalStore(subscribeCharacter, currentCharacter, currentCharacter);
  const greeting = useSyncExternalStore(subscribeGreeting, greetingOn, greetingOn);
  useEffect(() => {
    void loadCharacter();
    void loadGreeting();
  }, []);
  return (
    <Card padding="m" gap="s">
      <Text role="label">{t('shell.character_title')}</Text>
      <View role="radiogroup" aria-label={t('shell.character_title')} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s }}>
        {CHARACTERS.map((c) => (
          <Button key={c.id} tone={c.id === chosen.id ? 'primary' : 'soft'} checked={c.id === chosen.id} onPress={() => void chooseCharacter(c.id)}>
            {`${zh ? c.name['zh-Hans'] : c.name.en} · ${t(`shell.character_${c.temperament}`)}`}
          </Button>
        ))}
      </View>
      <Text role="caption" color="muted">{t('shell.character_note')}</Text>
      <Switch label={t('shell.greeting')} on={greeting} onChange={(on) => void setGreeting(on)} />
      <Text role="caption" color="muted">{t('shell.greeting_note')}</Text>
    </Card>
  );
}
