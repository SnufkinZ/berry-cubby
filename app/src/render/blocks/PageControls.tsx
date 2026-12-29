import { Animated, Platform, Pressable, TextInput, View } from 'react-native';
import { useEffect, useState } from 'react';
import type { RenderNode, TapValue } from '../../protocol';
import { useInputView, useNode, useRoom } from '../context';
import { useSegments } from '../segments';
import { intersect, isBlockControl, type Box, type PageBox } from './pageLayout';
import { formatProp, type Label } from './pageText';

type Inputs = { current: Pick<Map<string, { focus(): void }>, 'delete'> & { set(id: string, input: { focus(): void }): unknown } };
type Focus = (id?: string) => void;
const at = (b: Box, B: number) => ({ left: b.x * B, top: b.y * B, width: b.w * B, height: b.h * B });

/** A native field over the picture. */
/** A field of the web writes from its top edge down, whatever `textAlignVertical` says. So it is as high as its text, and stands in the middle. */
const AS_TALL_AS_ITS_TEXT = { fieldSizing: 'content', maxHeight: '100%', marginVertical: 'auto' } as object;

export function Entry({
  node,
  inputs,
  focus,
  label,
  colour,
}: {
  node: RenderNode;
  inputs: Inputs;
  focus: Focus;
  label?: Label;
  colour: string;
}) {
  const { channel } = useRoom();
  const format = useSegments();
  const view = useInputView(node.id);
  // Acknowledgements can arrive while the next page geometry is still being measured.
  const current = useNode(node.id) ?? node;
  return (
    <TextInput
      ref={(input) => {
        if (input) inputs.current.set(node.id, input);
        else inputs.current.delete(node.id);
      }}
      accessibilityLabel={formatProp(node.props.label, format)}
      placeholder={formatProp(node.props.placeholder, format)}
      placeholderTextColor={colour}
      accessibilityState={{ disabled: !!node.props.disabled }}
      editable={!node.props.disabled}
      multiline
      scrollEnabled={false}
      submitBehavior="blurAndSubmit"
      // react-native-web ignores submitBehavior; without this, Enter adds a new line.
      blurOnSubmit={Platform.OS === 'web' ? true : undefined}
      textAlignVertical="center"
      underlineColorAndroid="transparent"
      style={[Platform.OS === 'web' ? AS_TALL_AS_ITS_TEXT : { flex: 1 }, {
        padding: 0,
        fontFamily: label?.family,
        fontSize: label?.size,
        textAlign: label?.align,
        color: colour,
      }]}
      value={view?.pending ? view.local : formatProp(current.props.value, format)}
      onFocus={() => focus(node.id)}
      onBlur={() => focus()}
      onChangeText={(v) => channel.input(node.id, v)}
      onSubmitEditing={() => {
        if (node.events?.includes('submit')) channel.event(node.id, 'submit');
      }}
    />
  );
}

export function PageControls({
  node,
  box,
  B,
  label,
  colour,
  inputs,
  focus,
  activate,
  focused,
}: {
  node: RenderNode;
  box: PageBox;
  B: number;
  label?: Label;
  colour: string;
  inputs: Inputs;
  focus: Focus;
  focused: boolean;
  activate: (id: string, at: TapValue) => void;
}) {
  const { meTap, wallTap } = useRoom();
  const format = useSegments();
  const kind = node.type;
  if (!isBlockControl(kind) && !['tap-area', 'me'].includes(kind)) return null;
  const content = kind === 'input' ? box.content : box;
  const visible = box.clip ? intersect(content, box.clip) : content;
  if (!visible.w || !visible.h) return null;
  const wall = kind === 'tap-area' ? wallTap?.(node.id) : undefined;
  const name = kind === 'me' ? meTap?.label : wall ? wall.label : formatProp(node.props.label, format) || label?.text;
  const toggle = kind === 'switch' || kind === 'checkbox';
  return (
    <View
      pointerEvents={focused && kind === 'input' ? 'box-none' : 'none'}
      style={{ position: 'absolute', ...at(visible, B), overflow: 'hidden' }}
    >
      <View
        pointerEvents={focused && kind === 'input' ? 'box-none' : 'none'}
        style={{
          position: 'absolute',
          ...at({ ...content, x: content.x - visible.x, y: content.y - visible.y }, B),
        }}
      >
        {kind === 'input' ? (
          <Entry node={node} inputs={inputs} focus={focus} label={label} colour={colour} />
        ) : (
          <Pressable
            style={{ flex: 1 }}
            accessibilityRole={toggle ? kind : 'button'}
            accessibilityLabel={name}
            aria-disabled={!!node.props.disabled}
            aria-checked={toggle ? !!(node.props.checked || node.props.on) : undefined}
            accessibilityState={{
              disabled: !!node.props.disabled,
              ...(toggle && { checked: !!(node.props.checked || node.props.on) }),
            }}
            disabled={!!node.props.disabled}
            onFocus={() => focus(node.id)}
            onBlur={() => focus()}
            onPress={() => activate(node.id, { x: 0, y: 0 })}
          />
        )}
        {kind === 'tap-area' && wall ? <WallLight light={wall.light} B={B} /> : null}
      </View>
    </View>
  );
}

/** How often a wall whose music is not sounding looks again. */
const IDLE_MS = 400;

/**
 * The column of light that sweeps a music wall in time (design_music §4.4):
 * one block wide, glowing, over the blocks it passes. It follows the
 * player's clock each frame while the music sounds, and is gone otherwise.
 */
export function WallLight({ light, B }: { light: () => number | null; B: number }) {
  const [x] = useState(() => new Animated.Value(0));
  const [shown] = useState(() => new Animated.Value(0));
  useEffect(() => {
    let frame = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      const at = light();
      shown.setValue(at === null ? 0 : 1);
      if (at === null) {
        timer = setTimeout(tick, IDLE_MS);
        return;
      }
      x.setValue(at * B);
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [light, B, x, shown]);
  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: 'absolute', top: B, bottom: B, left: 0, width: B, opacity: shown,
        transform: [{ translateX: x }],
        backgroundColor: 'rgba(255, 238, 196, 0.42)',
        boxShadow: `0 0 ${B * 2}px ${B}px rgba(255, 230, 170, 0.32)`,
        mixBlendMode: 'screen',
      }}
    />
  );
}
