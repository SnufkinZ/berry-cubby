/**
 * Her model settings (design_agent §5.7): the API key for the shipped
 * OpenAI profile, and a connection test that runs one real streamed
 * request with a tool call (agent/model/connectionTest.ts).
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { View } from 'react-native';

import { appModelClient } from '../agent/appClient';
import { systemClock } from '../agent/foundation/clock';
import { keyPlace, keyHint, keyStore } from '../agent/keys';
import { OPENAI_PROFILE } from '../agent/model/client';
import { currentProfile, loadProfile, setModels, subscribeProfile } from '../agent/profiles';
import { testConnection, type ConnectionResult } from '../agent/model/connectionTest';
import { Button, Card, Input, Text } from '../design/components';
import { space } from '../design/tokens';
import { useT } from '../i18n';
import { useShell } from './ShellProvider';


type Saved = { state: 'loading' } | { state: 'none' } | { state: 'saved'; hint: string };
type Test = { state: 'idle' } | { state: 'running' } | { state: 'done'; result: ConnectionResult };

export function ModelSettingsCard() {
  const t = useT();
  const { herName } = useShell();
  const profile = useSyncExternalStore(subscribeProfile, currentProfile, currentProfile);
  useEffect(() => void loadProfile(), []);
  const [saved, setSaved] = useState<Saved>({ state: 'loading' });
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [test, setTest] = useState<Test>({ state: 'idle' });
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    let live = true;
    const load = () =>
      keyStore.get(profile.id).then(
        (key) => live && setSaved(key ? { state: 'saved', hint: keyHint(key) } : { state: 'none' }),
        () => live && setSaved({ state: 'none' }),
      );
    load();
    const unsubscribe = keyStore.subscribe(load);
    return () => {
      live = false;
      unsubscribe();
      abort.current?.abort();
    };
  }, [profile.id]);

  const save = async () => {
    if (!draft.trim()) return setError(t('shell.model_key_empty'));
    try {
      await keyStore.set(profile.id, draft);
      setDraft('');
      setError(undefined);
      setTest({ state: 'idle' });
    } catch {
      setError(t('shell.model_key_save_failed'));
    }
  };

  const clear = async () => {
    abort.current?.abort();
    await keyStore.clear(profile.id);
    setTest({ state: 'idle' });
  };

  const run = async () => {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setTest({ state: 'running' });
    try {
      const result = await testConnection(appModelClient(profile), profile.main, systemClock, controller.signal);
      if (!controller.signal.aborted) setTest({ state: 'done', result });
    } catch {
      if (!controller.signal.aborted) {
        setTest({ state: 'done', result: { ok: false, model: profile.main, ms: 0, error: 'network', message: '' } });
      }
    }
  };

  return (
    <Card padding="m" gap="m">
      <View style={{ gap: space.xs }}>
        <Text role="label">{t('shell.model_title', { name: herName })}</Text>
        <Text role="caption" color="muted">
          {t(keyPlace === 'device' ? 'shell.model_key_where' : keyPlace === 'tab' ? 'shell.model_key_where_tab' : 'shell.model_key_where_web')}
        </Text>
      </View>

      {saved.state === 'saved' ? (
        <View style={{ gap: space.s }}>
          <Text>{saved.hint ? t('shell.model_key_saved', { hint: saved.hint }) : t('shell.model_key_saved_short')}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s }}>
            <Button tone="primary" disabled={test.state === 'running'} onPress={run}>
              {test.state === 'running' ? t('shell.model_testing') : t('shell.model_test')}
            </Button>
            <Button tone="ghost" onPress={clear}>{t('shell.model_key_clear')}</Button>
          </View>
        </View>
      ) : saved.state === 'none' ? (
        <View style={{ gap: space.s }}>
          <Input
            kind="secret"
            label={t('shell.model_key_label', { provider: 'OpenAI' })}
            placeholder="sk-…"
            value={draft}
            error={error}
            onChangeText={(text) => {
              setDraft(text);
              setError(undefined);
            }}
            onSubmit={save}
          />
          <View style={{ flexDirection: 'row' }}>
            <Button tone="primary" onPress={save}>{t('shell.model_key_save')}</Button>
          </View>
        </View>
      ) : null}

      {test.state === 'done' ? <TestResult result={test.result} /> : null}

      <ModelIds key={`${profile.main}|${profile.aux}`} />
    </Card>
  );
}

function TestResult({ result }: { result: ConnectionResult }) {
  const t = useT();
  const seconds = (result.ms / 1000).toFixed(1);
  if (result.ok) {
    return (
      <View style={{ gap: space.xs }}>
        <Text color="success">{t('shell.model_test_ok', { model: result.model, seconds })}</Text>
        <Text role="caption" color="muted">“{result.reply}”</Text>
      </View>
    );
  }
  return <Text color="danger">{t('shell.model_test_failed_' + result.error.replace(/-/g, '_'), { model: result.model })}</Text>;
}

/** Model ids are settings (design_agent §4.12). */
function ModelIds() {
  const t = useT();
  const profile = useSyncExternalStore(subscribeProfile, currentProfile, currentProfile);
  const [main, setMain] = useState(profile.main);
  const [aux, setAux] = useState(profile.aux);
  const changed = main.trim() !== profile.main || aux.trim() !== profile.aux;
  return (
    <View style={{ gap: space.s }}>
      <Input label={t('shell.model_main')} value={main} onChangeText={setMain} placeholder={OPENAI_PROFILE.main} />
      <Input label={t('shell.model_aux')} value={aux} onChangeText={setAux} placeholder={OPENAI_PROFILE.aux} />
      <View style={{ flexDirection: 'row', gap: space.s }}>
        <Button tone="soft" disabled={!changed} onPress={() => void setModels({ main, aux })}>{t('shell.model_ids_save')}</Button>
      </View>
    </View>
  );
}
