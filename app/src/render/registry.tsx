/**
 * Maps vocabulary types to our components (docs/ui/design_renderer.md §4.4,
 * §7). Every prop value is checked against its kind before use; an unknown
 * type or a throwing component is replaced by a placeholder, and the problem
 * is reported. Each node subscribes to its own id, so a patch re-renders only
 * the nodes it touches.
 */
import { Component, memo, useEffect, useMemo, type ReactNode } from 'react';
import { Pressable, ScrollView, View, type ViewStyle } from 'react-native';

import { Bubble, Button, Card, Checkbox, Input, Me, Progress, Switch, Text, type InkColor } from '../design/components';
import { useTheme } from '../design/theme';
import { space, type Radius, type Space, type TextRole, type Tint } from '../design/tokens';
import type { NodeId, Problem, PropValue, RenderNode } from '../protocol/index.ts';
import { RoomContext, useInputView, useNode, useRoom } from './context';
import { CanvasView } from './layout/Canvas';
import { useSegments } from './segments';
import { checkValue, VOCABULARY, type ComponentSpec } from './vocabulary';

/** Render counts per node id, for tests of minimal re-rendering. */
export const renderCounts = new Map<NodeId, number>();
const COUNT_RENDERS = process.env.NODE_ENV === 'test';

type Resolved = Record<string, PropValue | undefined>;

function resolveProps(node: RenderNode, spec: ComponentSpec): { props: Resolved; problems: Problem[] } {
  const props: Resolved = {};
  const problems: Problem[] = [];
  for (const [name, ps] of Object.entries(spec.props)) {
    const v = node.props[name];
    if (v === undefined || v === null) {
      if (ps.required) problems.push({ node: node.id, code: 'missing_prop', detail: `<${node.type}> needs "${name}"` });
      props[name] = ps.default;
      continue;
    }
    const r = checkValue(ps.type, v);
    if (r.ok) props[name] = v;
    else {
      problems.push({ node: node.id, code: 'invalid_prop', detail: `<${node.type}> ${name}: ${r.reason}` });
      props[name] = ps.default;
    }
  }
  for (const name of Object.keys(node.props)) {
    if (!spec.props[name]) problems.push({ node: node.id, code: 'unknown_prop', detail: `<${node.type}> has no prop "${name}"` });
  }
  return { props, problems };
}

const ALIGN: Record<string, ViewStyle['alignItems']> = { start: 'flex-start', center: 'center', end: 'flex-end', stretch: 'stretch' };

export function Placeholder({ label }: { label: string }) {
  const { dev } = useRoom();
  const s = useTheme().semantic;
  return (
    <View
      style={{
        minHeight: 24,
        borderWidth: dev ? 1.5 : 0,
        borderStyle: 'dashed',
        borderColor: s['status-danger'],
        borderRadius: 8,
        padding: dev ? space.xs : 0,
      }}
    >
      {dev ? (
        <Text role="caption" color="danger">
          {label}
        </Text>
      ) : null}
    </View>
  );
}

class NodeBoundary extends Component<{ node: RenderNode; report: (p: Problem) => void; children: ReactNode }, { errored: boolean }> {
  state = { errored: false };
  static getDerivedStateFromError() {
    return { errored: true };
  }
  componentDidCatch(error: Error) {
    this.props.report({ node: this.props.node.id, code: 'render_failed', detail: `<${this.props.node.type}>: ${error.message}` });
  }
  componentDidUpdate(prev: { node: RenderNode }) {
    // A new version of the node gets a fresh try.
    if (this.state.errored && prev.node !== this.props.node) this.setState({ errored: false });
  }
  render() {
    // The failed node (and so everything inside it) is replaced; siblings are unaffected.
    if (this.state.errored) return <Placeholder label={`${this.props.node.type}: failed`} />;
    return this.props.children;
  }
}

function Children({ node, fill }: { node: RenderNode; fill?: boolean }) {
  return (
    <>
      {(node.children ?? []).map((id) => (
        <NodeView key={id} id={id} parentType={node.type} fill={fill} />
      ))}
    </>
  );
}

function InputNode({ node, props }: { node: RenderNode; props: Resolved }) {
  const { channel } = useRoom();
  const seg = useSegments();
  const view = useInputView(node.id);
  const value = view?.pending ? view.local : String(props.value === undefined || props.value === null ? '' : seg(props.value as never));
  const submit = node.events?.includes('submit');
  return (
    <Input
      label={seg(props.label as never)}
      placeholder={props.placeholder ? seg(props.placeholder as never) : undefined}
      error={props.error ? seg(props.error as never) : undefined}
      kind={props.kind as 'text'}
      disabled={props.disabled as boolean}
      value={value}
      onChangeText={(v) => channel.input(node.id, v)}
      onSubmit={submit ? () => channel.event(node.id, 'submit') : undefined}
    />
  );
}

function NodeBody({ node, fill }: { node: RenderNode; fill?: boolean }) {
  const { channel, report, kind, meTap } = useRoom();
  const seg = useSegments();
  const spec = VOCABULARY[node.type];
  const resolved = useMemo(() => (spec ? resolveProps(node, spec) : null), [node, spec]);
  useEffect(() => {
    if (!spec) report({ node: node.id, code: 'unknown_type', detail: `<${node.type}> is not a component` });
    resolved?.problems.forEach(report);
  }, [node, spec, resolved, report]);
  if (COUNT_RENDERS) renderCounts.set(node.id, (renderCounts.get(node.id) ?? 0) + 1);
  if (!spec || !resolved) return <Placeholder label={`unknown: ${node.type}`} />;
  const p = resolved.props;
  const has = (e: string) => !!node.events?.includes(e);
  const fillStyle: ViewStyle | undefined = fill ? { flexGrow: 1 } : undefined;
  switch (node.type) {
    case 'text':
      return (
        <Text
          role={p.role as TextRole}
          color={p.color as InkColor | undefined}
          maxLines={p.maxLines as number | undefined}
          // Decorative text is honored only in her room (§5.4).
          decorative={kind === 'her' && (p.decorative as boolean)}
          align={p.align as 'start'}
        >
          {seg(node.text)}
        </Text>
      );
    case 'button':
      return (
        <Button
          tone={p.tone as 'soft'}
          size={p.size as 'default'}
          disabled={p.disabled as boolean}
          onPress={has('click') ? () => channel.event(node.id, 'click') : undefined}
        >
          {seg(node.text)}
        </Button>
      );
    case 'card': {
      const card = (
        <Card
          color={p.color as Tint | undefined}
          radius={p.radius as Radius}
          padding={p.padding as Space}
          gap={p.gap as Space}
          shadow={p.shadow as 'none' | undefined}
          style={fill ? { flexGrow: 1 } : undefined}
        >
          <Children node={node} />
        </Card>
      );
      if (!has('click')) return card;
      return (
        <Pressable role="button" onPress={() => channel.event(node.id, 'click')} style={fillStyle}>
          {card}
        </Pressable>
      );
    }
    case 'input':
      return <InputNode node={node} props={p} />;
    case 'checkbox':
      return (
        <Checkbox
          label={seg(p.label as never)}
          checked={p.checked as boolean}
          disabled={p.disabled as boolean}
          onChange={has('change') ? (v) => channel.event(node.id, 'change', v) : undefined}
        />
      );
    case 'switch':
      return (
        <Switch
          label={seg(p.label as never)}
          on={p.on as boolean}
          disabled={p.disabled as boolean}
          onChange={has('change') ? (v) => channel.event(node.id, 'change', v) : undefined}
        />
      );
    case 'progress':
      return <Progress kind={p.kind as 'bar'} value={p.value as number} max={p.max as number} size={p.size as number} />;
    case 'bubble':
      return <Bubble>{node.children?.length ? <Children node={node} /> : <Text>{seg(node.text)}</Text>}</Bubble>;
    case 'me':
      // Platform behavior: tapping her opens the dialog; scripts cannot handle or block it.
      if (!meTap) return <Me size={p.size as 's'} />;
      return (
        <Pressable role="button" aria-label={meTap.label} onPress={meTap.onPress} style={{ alignSelf: 'flex-start', minWidth: 44, minHeight: 44 }}>
          <Me size={p.size as 's'} />
        </Pressable>
      );
    case 'page':
      // Its title is drawn by the shell's header row, not here.
      return (
        <View style={{ gap: space[p.gap as Space], padding: space[p.padding as Space], ...fillStyle }}>
          <Children node={node} />
        </View>
      );
    case 'stack':
      return (
        <View
          style={{
            gap: space[p.gap as Space],
            padding: p.padding ? space[p.padding as Space] : undefined,
            alignItems: ALIGN[p.align as string],
            ...fillStyle,
          }}
        >
          <Children node={node} />
        </View>
      );
    case 'row':
      return (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space[p.gap as Space], alignItems: ALIGN[p.align as string], ...fillStyle }}>
          <Children node={node} />
        </View>
      );
    case 'list':
      return (
        <View role="list" style={{ gap: space[p.gap as Space], ...fillStyle }}>
          <Children node={node} />
        </View>
      );
    case 'scroll':
      return (
        <ScrollView horizontal contentContainerStyle={{ gap: space[p.gap as Space] }} style={fillStyle}>
          <Children node={node} />
        </ScrollView>
      );
    case 'canvas':
      return <CanvasView node={node} rows={p.rows as number | undefined} renderChild={(id) => <NodeView id={id} parentType="canvas" fill />} />;
  }
  return <Placeholder label={`unsupported: ${node.type}`} />;
}

/** One node: subscribes to its id and renders inside its own error boundary. */
export const NodeView = memo(function NodeView({ id, fill }: { id: NodeId; parentType: string; fill?: boolean }) {
  const node = useNode(id);
  const { report } = useRoom();
  if (!node) return null;
  return (
    <NodeBoundary key={node.id} node={node} report={report}>
      <NodeBody node={node} fill={fill} />
    </NodeBoundary>
  );
});

export { RoomContext };
