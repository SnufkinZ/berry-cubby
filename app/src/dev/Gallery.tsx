/**
 * Development-only component gallery (docs/ui/design_visual_system.md §7):
 * the visual acceptance step, compared against design/showcase.html.
 */
import { useState, type ReactNode } from 'react';
import { ScrollView, View } from 'react-native';

import { checkRequiredPairs } from '../design/contrast';
import { Bubble, Button, Card, Checkbox, Input, Me, Progress, Switch, Text } from '../design/components';
import { DesignProvider, useTheme } from '../design/theme';
import { space, TEXT_ROLES, TINTS } from '../design/tokens';
import {
  LOCALES,
  setDevOverrides,
  setLanguagePreference,
  useDirection,
  useFormat,
  useFormatContext,
  useI18nState,
  useT,
  type LanguagePreference,
} from '../i18n';
import { RoomsDemo } from './RoomsDemo';
import { HistoryPanel } from './HistoryPanel';

const FONT_SCALES = [1, 1.5, 2] as const;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={{ gap: space.s }}>
      <Text role="headline">{title}</Text>
      {children}
    </View>
  );
}

function Row({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s, alignItems: 'center' }}>{children}</View>;
}

function Controls({ fontScale, setFontScale }: { fontScale: number; setFontScale: (n: number) => void }) {
  const t = useT();
  const { preference, dev } = useI18nState();
  const [failed, setFailed] = useState(false);
  const choose = (p: LanguagePreference) => {
    setFailed(false);
    setLanguagePreference(p).catch(() => setFailed(true));
  };
  return (
    <Card color="lavender">
      <Text role="label">{t('language.title')}</Text>
      <Row>
        <Button size="small" tone={preference === 'system' ? 'primary' : 'ghost'} onPress={() => choose('system')}>
          {t('language.system')}
        </Button>
        {LOCALES.map((l) => (
          <Button key={l.tag} size="small" tone={preference === l.tag ? 'primary' : 'ghost'} onPress={() => choose(l.tag)}>
            {l.nativeName}
          </Button>
        ))}
      </Row>
      {failed ? <Text color="danger">{t('language.load_failed')}</Text> : null}
      <Text role="label">{t('gallery.controls')}</Text>
      <Switch label={t('gallery.pseudo')} on={dev.pseudo} onChange={(on) => setDevOverrides({ pseudo: on })} />
      <Switch label={t('gallery.rtl')} on={dev.forceRtl} onChange={(on) => setDevOverrides({ forceRtl: on })} />
      <Row>
        {FONT_SCALES.map((s) => (
          <Button key={s} size="small" tone={fontScale === s ? 'primary' : 'ghost'} onPress={() => setFontScale(s)}>
            {t('gallery.font_scale', { scale: s })}
          </Button>
        ))}
      </Row>
    </Card>
  );
}

function Samples() {
  const t = useT();
  const theme = useTheme();
  const fmt = useFormat();
  const ctx = useFormatContext();
  const [checked, setChecked] = useState(true);
  const [on, setOn] = useState(false);
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [done, setDone] = useState(3);
  const results = checkRequiredPairs(theme);
  const passed = results.filter((r) => r.ok).length;
  const now = new Date();
  return (
    <>
      <Section title={t('gallery.section_text')}>
        <Card>
          {TEXT_ROLES.map((role) => (
            <Text key={role} role={role}>
              {t(`gallery.sample_${role}`)}
            </Text>
          ))}
          <Text color="muted">{t('today.tasks_left', { count: 1 })}</Text>
          <Text color="muted">{t('today.tasks_left', { count: 3 })}</Text>
          <Text maxLines={1}>{t('gallery.long_text')}</Text>
        </Card>
      </Section>

      <Section title={t('gallery.section_cards')}>
        {TINTS.map((tint) => (
          <Card key={tint} color={tint}>
            <Text role="label">{t(`tint.${tint}`)}</Text>
            <Text>{t('gallery.tint_card', { tint: t(`tint.${tint}`) })}</Text>
          </Card>
        ))}
        <Card>
          <Text>{t('gallery.long_text')}</Text>
        </Card>
      </Section>

      <Section title={t('gallery.section_buttons')}>
        <Row>
          <Button tone="primary">{t('gallery.button_primary')}</Button>
          <Button>{t('gallery.button_soft')}</Button>
          <Button tone="ghost">{t('gallery.button_ghost')}</Button>
          <Button disabled>{t('gallery.button_disabled')}</Button>
        </Row>
        <Row>
          <Button tone="primary" size="small">{t('common.save')}</Button>
          <Button size="small">{t('common.cancel')}</Button>
        </Row>
      </Section>

      <Section title={t('gallery.section_inputs')}>
        <Card>
          <Input label={t('gallery.input_label')} placeholder={t('gallery.input_placeholder')} value={name} onChangeText={setName} />
          <Input label={t('gallery.amount_label')} kind="money" placeholder="0.00" value={amount} onChangeText={setAmount} />
          <Input label={t('gallery.input_label')} error={t('gallery.input_error')} />
          <Input label={t('gallery.input_label')} placeholder={t('gallery.input_placeholder')} disabled />
        </Card>
      </Section>

      <Section title={t('gallery.section_toggles')}>
        <Card>
          <Checkbox label={t('gallery.check_label')} checked={checked} onChange={setChecked} />
          <Checkbox label={t('gallery.check_label')} checked={false} disabled />
          <Switch label={t('gallery.switch_label')} on={on} onChange={setOn} />
        </Card>
      </Section>

      <Section title={t('gallery.section_progress')}>
        <Card>
          <Text role="label" color="muted">{t('gallery.progress_label', { done, total: 5 })}</Text>
          <Progress value={done} max={5} />
          <Row>
            <Progress kind="ring" value={done} max={5} />
            <Button size="small" onPress={() => setDone((d) => (d + 1) % 6)}>
              {t('gallery.progress_step')}
            </Button>
          </Row>
        </Card>
      </Section>

      <Section title={t('gallery.section_her')}>
        <View style={{ flexDirection: 'row', gap: space.s, alignItems: 'flex-start' }}>
          <Me />
          <Bubble>
            <Text>{t('gallery.bubble')}</Text>
          </Bubble>
        </View>
      </Section>

      <Section title={t('gallery.section_format')}>
        <Card>
          <Text color="muted">{`${ctx.formatLocale} · ${ctx.timeZone} · ${ctx.hourCycle}`}</Text>
          <Text>{fmt.formatDate(now, 'weekday-day')}</Text>
          <Text>{fmt.formatDate(now, 'time')}</Text>
          <Text>{fmt.formatNumber(1234567.89)}</Text>
          <Text>{fmt.formatMoney({ currency: 'USD', amount: '86.00' })}</Text>
          <Text>{fmt.formatMoney({ currency: 'CNY', amount: '1288.50' })}</Text>
          <Text>{fmt.formatList([t('tint.berry'), t('tint.leaf'), t('tint.sky')])}</Text>
        </Card>
      </Section>

      <Section title={t('gallery.section_contrast')}>
        <Card color={passed === results.length ? 'leaf' : 'berry'}>
          <Text role="label">{t('gallery.contrast_summary', { passed, total: results.length })}</Text>
        </Card>
      </Section>
    </>
  );
}

export function Gallery() {
  const t = useT();
  const theme = useTheme();
  const direction = useDirection();
  const [fontScale, setFontScale] = useState(1);
  const [tab, setTab] = useState<'components' | 'rooms' | 'history'>('components');
  return (
    <DesignProvider devFontScale={fontScale}>
      <ScrollView
        style={{ flex: 1, backgroundColor: theme.semantic['surface-page'], direction }}
        contentContainerStyle={{ padding: space.m, paddingTop: space.xxl, gap: space.l, maxWidth: 560, width: '100%', alignSelf: 'center' }}
      >
        <View style={{ gap: space.xs }}>
          <Text role="display">{t('app.name')}</Text>
          <Text role="title">{t('gallery.title')}</Text>
          <Text color="muted">{t('gallery.subtitle')}</Text>
        </View>
        <Row>
          <Button size="small" tone={tab === 'components' ? 'primary' : 'ghost'} onPress={() => setTab('components')}>
            {t('gallery.tab_components')}
          </Button>
          <Button size="small" tone={tab === 'rooms' ? 'primary' : 'ghost'} onPress={() => setTab('rooms')}>
            {t('gallery.tab_rooms')}
          </Button>
          <Button size="small" tone={tab === 'history' ? 'primary' : 'ghost'} onPress={() => setTab('history')}>{t('history.title')}</Button>
        </Row>
        {tab !== 'history' && <Controls fontScale={fontScale} setFontScale={setFontScale} />}
        {tab === 'history' ? <HistoryPanel /> : tab === 'components' ? <Samples /> : <RoomsDemo />}
      </ScrollView>
    </DesignProvider>
  );
}
