/** How her home moves, in the settings (docs/ui/design_world_engine.md §4.2, §4.4). */
import { useEffect } from 'react';
import { View } from 'react-native';

import { Button, Card, Text } from '../design/components';
import { space } from '../design/tokens';
import { useT } from '../i18n';
import { changeHomeLook, DEPTHS, loadHomeLook, useHomeLook, type DepthName } from '../world/look';

export function HomeSettingsCard() {
  const t = useT();
  const { depth, raised } = useHomeLook();
  useEffect(() => void loadHomeLook(), []);
  const row = (title: string, choices: { key: string; label: string; on: boolean; choose: () => void }[]) => (
    <View style={{ gap: space.s }}>
      <Text role="label">{title}</Text>
      <View role="radiogroup" aria-label={title} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s }}>
        {choices.map(({ key, label, on, choose }) => <Button key={key} size="small" tone={on ? 'primary' : 'soft'} checked={on} onPress={choose}>{label}</Button>)}
      </View>
    </View>
  );
  return (
    <Card padding="m">
      <View style={{ gap: space.m }}>
        <View style={{ gap: space.xs }}>
          {row(t('shell.home_depth'), (Object.keys(DEPTHS) as DepthName[]).map((name) => ({ key: name, label: t(`shell.home_depth_${name}`), on: depth === name, choose: () => changeHomeLook({ depth: name }) })))}
          <Text role="caption" color="muted">{t('shell.home_depth_note')}</Text>
        </View>
        {row(t('shell.home_bar'), [
          { key: 'raised', label: t('shell.home_bar_raised'), on: raised, choose: () => changeHomeLook({ raised: true }) },
          { key: 'flat', label: t('shell.home_bar_flat'), on: !raised, choose: () => changeHomeLook({ raised: false }) },
        ])}
      </View>
    </Card>
  );
}
