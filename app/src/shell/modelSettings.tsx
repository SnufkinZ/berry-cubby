/**
 * Her model settings (design_agent §4.12, §5.7): the provider, its API key,
 * model ids and endpoint, each kept per provider, and a connection test that
 * runs one real streamed request with a tool call
 * (agent/model/connectionTest.ts). Providers other than OpenAI are labeled
 * unverified (§4.3.2).
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { View } from 'react-native';

import { appModelClient } from '../agent/appClient';
import { systemClock } from '../agent/foundation/clock';
import { keyPlace, keyHint, keyStore } from '../agent/keys';
import { OPENAI_PROFILE, type ModelProfile } from '../agent/model/client';
import { azureEndpointHint, confirmAddress, currentProfile, loadProfile, missing, profileDefaults, setModels, setProvider, subscribeProfile } from '../agent/profiles';
import { testConnection, type ConnectionResult } from '../agent/model/connectionTest';
import { Button, Card, Input, Text } from '../design/components';
import { space } from '../design/tokens';
import { useT } from '../i18n';
import { DEMO, DEMO_AVAILABLE, enterDemo, leaveDemo } from '../profile/profile';
import { useShell } from './ShellProvider';


type Saved = { state: 'loading' } | { state: 'none' } | { state: 'saved'; hint: string };
type Retry = { delayMs: number; kind: string };
type Test = { state: 'idle' } | { state: 'running' } | { state: 'done'; result: ConnectionResult; retries: Retry[] };

const MAIN_PROVIDERS = ['openai', 'azure', 'anthropic', 'gemini'];
const COMPATIBLE_PROVIDERS = ['deepseek', 'kimi', 'qwen', 'glm', 'openrouter', 'local', 'custom'];

/** The other region's address, for providers with a China and an international endpoint. */
const OTHER_REGION: Record<string, string> = {
  kimi: 'https://api.moonshot.ai/v1',
  qwen: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
  glm: 'https://api.z.ai/api/paas/v4',
};

/** What a model id looks like at each provider; ids change too often to fill in. */
const MODEL_EXAMPLE: Record<string, string> = {
  gemini: 'gemini-…',
  deepseek: 'deepseek-…',
  kimi: 'kimi-…',
  qwen: 'qwen…',
  glm: 'glm-…',
  openrouter: 'vendor/model',
};

const KEY_EXAMPLE: Record<string, string> = { openai: 'sk-…', anthropic: 'sk-ant-…', gemini: 'AIza…', deepseek: 'sk-…', kimi: 'sk-…', openrouter: 'sk-or-…' };

export function ModelSettingsCard() {
  const t = useT();
  const { herName } = useShell();
  const profile = useSyncExternalStore(subscribeProfile, currentProfile, currentProfile);
  useEffect(() => void loadProfile(), []);

  // In the demo her brain is the recording; the way out is the user's own key (design_agent §4.10).
  if (DEMO) {
    return (
      <Card padding="m" gap="m">
        <Text role="label">{t('shell.model_title', { name: herName })}</Text>
        <Button tone="primary" onPress={() => leaveDemo(true)}>{t('demo.own_key')}</Button>
      </Card>
    );
  }

  return (
    <Card padding="m" gap="m">
      <View style={{ gap: space.xs }}>
        <Text role="label">{t('shell.model_title', { name: herName })}</Text>
        <Text role="caption" color="muted">
          {t(keyPlace === 'device' ? 'shell.model_key_where' : keyPlace === 'tab' ? 'shell.model_key_where_tab' : 'shell.model_key_where_web')}
        </Text>
      </View>
      <Providers current={profile.id} />
      {!profile.verified ? <Text role="caption" color="warning">{t('shell.model_unverified')}</Text> : null}
      {profile.unconfirmed ? (
        <View style={{ gap: space.s }}>
          <Text role="caption" color="danger">{t('shell.model_address_restored', { url: profile.baseUrl })}</Text>
          <View style={{ flexDirection: 'row' }}><Button size="small" onPress={() => void confirmAddress()}>{t('shell.model_address_confirm')}</Button></View>
        </View>
      ) : null}
      {/* Keyed by provider: each has its own key, fields and test result. */}
      <KeyAndTest key={profile.id} profile={profile} />
      <ModelFields key={`${profile.id}|${profile.main}|${profile.aux}|${profile.baseUrl}`} profile={profile} />
      {!profile.moderation ? <Text role="caption" color="muted">{t('shell.model_no_moderation')}</Text> : null}
    </Card>
  );
}

function Providers({ current }: { current: string }) {
  const t = useT();
  const row = (ids: string[]) => (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s }}>
      {ids.map((id) => (
        <Button key={id} size="small" tone={id === current ? 'primary' : 'soft'} checked={id === current} onPress={() => void setProvider(id)}>
          {t(`shell.provider_${id}`)}
        </Button>
      ))}
    </View>
  );
  return (
    <View style={{ gap: space.s }}>
      <Text role="caption" color="muted">{t('shell.model_provider')}</Text>
      {row(MAIN_PROVIDERS)}
      <Text role="caption" color="muted">{t('shell.model_provider_compatible')}</Text>
      {row(COMPATIBLE_PROVIDERS)}
    </View>
  );
}

function KeyAndTest({ profile }: { profile: ModelProfile }) {
  const t = useT();
  const { herName } = useShell();
  const [saved, setSaved] = useState<Saved>({ state: 'loading' });
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [test, setTest] = useState<Test>({ state: 'idle' });
  const abort = useRef<AbortController | null>(null);
  const provider = t(`shell.provider_${profile.id}`);
  const lacking = missing(profile);
  const ready = saved.state === 'saved' || (saved.state === 'none' && !!profile.keyOptional);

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
    const retries: Retry[] = [];
    const client = appModelClient(profile, { retry: (_attempt, delayMs, error) => retries.push({ delayMs, kind: error.kind }) });
    try {
      const result = await testConnection(client, profile.main, systemClock, controller.signal);
      if (!controller.signal.aborted) setTest({ state: 'done', result, retries });
    } catch {
      if (!controller.signal.aborted) {
        setTest({ state: 'done', result: { ok: false, model: profile.main, ms: 0, error: 'network', message: '' }, retries });
      }
    }
  };

  const testButton = (
    <Button tone="primary" disabled={test.state === 'running' || lacking.length > 0 || !!profile.unconfirmed} onPress={run}>
      {test.state === 'running' ? t('shell.model_testing') : t('shell.model_test')}
    </Button>
  );

  return (
    <View style={{ gap: space.s }}>
      {saved.state === 'saved' ? (
        <View style={{ gap: space.s }}>
          <Text>{saved.hint ? t('shell.model_key_saved', { hint: saved.hint }) : t('shell.model_key_saved_short')}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s }}>
            {testButton}
            <Button tone="ghost" onPress={clear}>{t('shell.model_key_clear')}</Button>
          </View>
        </View>
      ) : saved.state === 'none' ? (
        <View style={{ gap: space.s }}>
          <Input
            kind="secret"
            label={t(profile.keyOptional ? 'shell.model_key_label_optional' : 'shell.model_key_label', { provider })}
            placeholder={KEY_EXAMPLE[profile.id]}
            value={draft}
            error={error}
            onChangeText={(text) => {
              setDraft(text);
              setError(undefined);
            }}
            onSubmit={save}
          />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s }}>
            <Button tone="primary" onPress={save}>{t('shell.model_key_save')}</Button>
            {profile.keyOptional ? testButton : null}
          </View>
        </View>
      ) : null}
      {ready && lacking.length ? (
        <Text role="caption" color="warning">
          {t('shell.model_missing', { fields: lacking.map((field) => t(`shell.model_field_${field}`)).join(t('shell.model_missing_join')) })}
        </Text>
      ) : null}
      {test.state === 'done' ? <TestResult result={test.result} retries={test.retries} /> : null}
      {saved.state === 'none' && DEMO_AVAILABLE ? (
        <View style={{ gap: space.xs }}>
          <Button tone="soft" onPress={enterDemo}>{t('demo.try')}</Button>
          <Text role="caption" color="muted">{t('demo.try_note', { name: herName })}</Text>
        </View>
      ) : null}
    </View>
  );
}

function TestResult({ result, retries }: { result: ConnectionResult; retries: Retry[] }) {
  const t = useT();
  const s = (ms: number) => (ms / 1000).toFixed(1);
  const waited = retries.length ? (
    <Text role="caption" color="muted">
      {t('shell.model_test_retries', { count: retries.length, seconds: s(retries.reduce((a, r) => a + r.delayMs, 0)), kinds: [...new Set(retries.map((r) => r.kind))].join(', ') })}
    </Text>
  ) : null;
  if (result.ok) {
    return (
      <View style={{ gap: space.xs }}>
        <Text color="success">{t('shell.model_test_ok', { model: result.model, seconds: s(result.ms) })}</Text>
        <Text role="caption" color="muted">
          {result.calls.map((c, i) => t('shell.model_test_call', { n: i + 1, first: s(c.firstMs), total: s(c.totalMs) })).join(' · ')}
        </Text>
        {waited}
        <Text role="caption" color="muted">“{result.reply}”</Text>
      </View>
    );
  }
  return (
    <View style={{ gap: space.xs }}>
      <Text color="danger">{t('shell.model_test_failed_' + result.error.replace(/-/g, '_'), { model: result.model })}</Text>
      {waited}
    </View>
  );
}

/** Model ids and the endpoint are settings, per provider (design_agent §4.12). */
function ModelFields({ profile }: { profile: ModelProfile }) {
  const t = useT();
  const defaults = profileDefaults(profile.id);
  // A field showing the provider's default stays empty, so the default can change with the app.
  const shown = (value: string, fallback: string) => (value === fallback ? '' : value);
  const [main, setMain] = useState(shown(profile.main, defaults.main));
  const [aux, setAux] = useState(shown(profile.aux, defaults.aux));
  const [baseUrl, setBaseUrl] = useState(shown(profile.baseUrl, defaults.baseUrl));
  const [bad, setBad] = useState(false);
  const changed =
    main.trim() !== shown(profile.main, defaults.main) || aux.trim() !== shown(profile.aux, defaults.aux) || baseUrl.trim() !== shown(profile.baseUrl, defaults.baseUrl);
  const save = async () => setBad(!(await setModels({ main, aux, baseUrl })));
  const fixedEndpoint = profile.id === OPENAI_PROFILE.id;
  // Checked against the field as typed, or the saved endpoint while the field is untouched.
  const azure = profile.id === 'azure' ? azureEndpointHint(baseUrl) : null;
  const other = OTHER_REGION[profile.id];
  const regional = other && (baseUrl.trim() === other ? defaults.baseUrl : other);
  const example = profile.id === 'azure' ? t('shell.model_deployment') : MODEL_EXAMPLE[profile.id] ?? t('shell.model_id');
  const hint = profile.id === 'azure' ? 'shell.model_endpoint_hint_azure' : profile.id === 'local' ? 'shell.model_endpoint_hint_local' : null;
  return (
    <View style={{ gap: space.s }}>
      <Input label={t('shell.model_main')} value={main} onChangeText={setMain} placeholder={defaults.main || example} />
      <Input label={t('shell.model_aux')} value={aux} onChangeText={setAux} placeholder={defaults.aux || example} />
      {fixedEndpoint ? null : (
        <Input
          label={t('shell.model_endpoint')}
          value={baseUrl}
          onChangeText={(text) => {
            setBaseUrl(text);
            setBad(false);
          }}
          placeholder={defaults.baseUrl || (profile.id === 'local' ? 'http://192.168.1.20:11434/v1' : 'https://…/v1')}
          error={bad ? t('shell.model_endpoint_bad') : undefined}
        />
      )}
      {azure ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.s, flexWrap: 'wrap' }}>
          <Text role="caption" color="warning" style={{ flexShrink: 1 }}>{t('shell.model_endpoint_azure', { url: azure })}</Text>
          <Button size="small" tone="soft" onPress={() => setBaseUrl(azure)}>{t('shell.model_endpoint_azure_use')}</Button>
        </View>
      ) : null}
      {regional ? (
        <View style={{ flexDirection: 'row' }}>
          <Button size="small" tone="ghost" onPress={() => setBaseUrl(regional === defaults.baseUrl ? '' : regional)}>
            {t(regional === defaults.baseUrl ? 'shell.model_endpoint_china' : 'shell.model_endpoint_international')}
          </Button>
        </View>
      ) : null}
      {hint ? <Text role="caption" color="muted">{t(hint)}</Text> : null}
      <View style={{ flexDirection: 'row', gap: space.s }}>
        <Button tone="soft" disabled={!changed} onPress={() => void save()}>{t('shell.model_ids_save')}</Button>
      </View>
    </View>
  );
}
