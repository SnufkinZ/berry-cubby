/** The trace screen (design_agent §4.9): what each of her turns cost and did. Development only for now, so in English. */
import AsyncStorage from '../profile/storage';
import { useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';

import { traceLog } from '../agent/appMind';
import { currentProfile } from '../agent/profiles';
import { PRICES as LISTED } from '../agent/trace/prices';
import { costOf, traceOf, type Price, type TraceTurn } from '../agent/trace/trace';
import { Button, Card, Input, Text } from '../design/components';
import { space } from '../design/tokens';

const PRICES = 'berrycubby.prices';

export function TraceView() {
  const [back, setBack] = useState(0);
  const [data, setData] = useState<{ turns: TraceTurn[]; skipped: number; sessions: number } | null>(null);
  const [prices, setPrices] = useState<Record<string, Price>>(LISTED);
  const [round, setRound] = useState(0);
  useEffect(() => {
    let mounted = true;
    void (async () => {
      const log = traceLog();
      const sessions = await log.sessions();
      const ref = sessions.at(-1 - back);
      const turns = ref ? traceOf(await log.read(ref)) : [];
      if (mounted) setData({ turns: turns.reverse(), skipped: log.skipped, sessions: sessions.length });
    })();
    return () => { mounted = false; };
  }, [back, round]);
  useEffect(() => {
    void AsyncStorage.getItem(PRICES).then((saved) => saved && setPrices({ ...LISTED, ...(JSON.parse(saved) as Record<string, Price>) })).catch(() => undefined);
  }, []);
  const save = (model: string, price: Price) => {
    const next = { ...prices, [model]: price };
    setPrices(next);
    void AsyncStorage.setItem(PRICES, JSON.stringify(next)).catch(() => undefined);
  };
  if (!data) return null;
  const { main, aux } = currentProfile();
  return (
    <ScrollView contentContainerStyle={{ padding: space.m, gap: space.m, maxWidth: 640, width: '100%', alignSelf: 'center' }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s }}>
        <Button size="small" tone="soft" disabled={back >= data.sessions - 1} onPress={() => setBack(back + 1)}>Older session</Button>
        <Button size="small" tone="soft" disabled={back === 0} onPress={() => setBack(back - 1)}>Newer session</Button>
        <Button size="small" tone="ghost" onPress={() => setRound(round + 1)}>Refresh</Button>
      </View>
      {data.skipped ? <Text role="caption" color="danger">{`${data.skipped} unreadable log lines were skipped.`}</Text> : null}
      {data.turns.length ? data.turns.map((turn) => <Turn key={turn.turn} turn={turn} prices={prices} />) : <Text>No turns in this session.</Text>}
      {[...new Set([main, aux])].map((model) => <PriceCard key={`${model}:${JSON.stringify(prices[model])}`} model={model} price={prices[model]} onSave={(p) => save(model, p)} />)}
    </ScrollView>
  );
}

function Turn({ turn, prices }: { turn: TraceTurn; prices: Record<string, Price> }) {
  const cost = costOf(turn.samples, prices);
  return (
    <Card padding="m" gap="s">
      <Text role="label">{`${new Date(turn.at).toLocaleTimeString()} · ${turn.cause} · ${turn.reason ?? 'running'}${turn.ms === undefined ? '' : ` · ${(turn.ms / 1000).toFixed(1)} s`}${turn.edited ? ` · edited ${Object.entries(turn.edited).map((e) => e.join(' ')).join(', ')}` : ''}`}</Text>
      <Text role="caption" color="muted">{cost === null ? 'Cost: set the prices below' : `Estimated cost: $${cost.toFixed(4)}`}</Text>
      {turn.samples.map((s, i) => (
        <View key={i} style={{ gap: space.xs }}>
          <Text role="caption">{`Request ${i + 1}: ${s.model}, effort ${s.effort}, ${s.outcome}, ${(s.ms / 1000).toFixed(1)} s`}</Text>
          <Text role="caption" color="muted">{`Layers (estimated tokens): ${Object.entries(s.layers).map(([k, v]) => `${k} ${v}`).join(', ')}`}</Text>
          {s.usage ? <Text role="caption" color="muted">{`Input ${s.usage.input - s.usage.cachedInput} + ${s.usage.cachedInput} cached, output ${s.usage.output} (reasoning ${s.usage.reasoning})`}</Text> : null}
        </View>
      ))}
      {turn.tools.map((c, i) => (
        <View key={i} style={{ gap: space.xs }}>
          <Text role="caption">{`${c.name} ${c.args}`}</Text>
          <Text role="caption" color={c.ok === false ? 'danger' : 'muted'}>{c.output ?? '(no output)'}</Text>
        </View>
      ))}
      {turn.versions.map((v, i) => <Text key={i} role="caption">{`New version of ${v.room}: ${v.version}`}</Text>)}
      {turn.reasoning.map((r, i) => <Text key={i} role="caption" color="muted">{`The model's summary of its reasoning: ${r}`}</Text>)}
    </Card>
  );
}

function PriceCard({ model, price, onSave }: { model: string; price?: Price; onSave: (p: Price) => void }) {
  const [text, setText] = useState({ input: String(price?.input ?? ''), cached: String(price?.cached ?? ''), output: String(price?.output ?? '') });
  const parsed = { input: Number(text.input), cached: Number(text.cached), output: Number(text.output) };
  const ok = Object.values(text).every((v) => v.trim() !== '') && Object.values(parsed).every((v) => Number.isFinite(v) && v >= 0);
  return (
    <Card padding="m" gap="s">
      <Text role="label">{`Prices for ${model}, dollars per million tokens`}</Text>
      {(['input', 'cached', 'output'] as const).map((k) => <Input key={k} kind="number" label={k} value={text[k]} onChangeText={(v) => setText({ ...text, [k]: v })} />)}
      <Button size="small" tone="soft" disabled={!ok} onPress={() => onSave(parsed)}>Save</Button>
    </Card>
  );
}
