/**
 * The record (docs/design_music.md §4.5): while a score plays, waits or is
 * paused, a small record peeks in from a screen edge on every page, the
 * edge her body is not on. A tap or a swipe out opens it (record, title,
 * play/pause); it closes again by itself. A tap on the open record opens
 * the music page. It turns while the music plays.
 */
import { useEffect, useMemo, useState } from 'react';
import { Animated, Easing, PanResponder, Pressable, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Path } from 'react-native-svg';

import { Button, Text } from '../design/components';
import { NATIVE, useReducedMotion } from '../design/motion';
import { useTheme } from '../design/theme';
import { shadow, space } from '../design/tokens';
import { useDirection, useT } from '../i18n';
import { pauseMusic, resumeMusic, showScore, useMusic } from '../music/music';
import { blockColour } from './ScoreSheet';
import { useShell } from './ShellProvider';

const SIZE = 56;
/** How much of the closed record shows past the edge. */
const PEEK = 30;
const OPEN_MS = 4000;
const TURN_MS = 3600;
/** The record is drawn in the pack's colours: an onyx disc. */
const DISC = blockColour('stone:onyx', '#25212b');

type Side = 'left' | 'right';

export function MusicRecord() {
  const music = useMusic();
  if (music.status === 'idle' || !music.room || !music.name) return null;
  return <Record room={music.room} name={music.name} title={music.title || music.name} playing={music.status === 'playing' || music.status === 'loading'} />;
}

/** The side her body is not on, in the room on top; the user may move the record. */
function useDefaultSide(): Side {
  const shell = useShell();
  const rtl = useDirection() === 'rtl';
  const top = shell.top?.entry;
  const placement = top?.kind === 'room' ? shell.body.state(top.room).placement : undefined;
  const bodyEnd = !placement || ('edge' in placement ? placement.edge === 'end' : placement.x >= 0.5);
  return bodyEnd !== rtl ? 'left' : 'right';
}

function Record({ room, name, title, playing }: { room: string; name: string; title: string; playing: boolean }) {
  const t = useT();
  const s = useTheme().semantic;
  const safe = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const reduced = useReducedMotion();
  const fallback = useDefaultSide();
  const [moved, setMoved] = useState<{ side: Side; at: number } | null>(null);
  const side = moved?.side ?? fallback;
  const at = moved?.at ?? 0.72;
  const [open, setOpen] = useState(false);
  // Each touch on the open record starts its few seconds again.
  const [touched, setTouched] = useState(0);
  const reopen = (next: boolean) => {
    setOpen(next);
    if (next) setTouched((n) => n + 1);
  };
  // Opened, it closes again by itself after a few seconds.
  useEffect(() => {
    if (!open) return;
    const id = setTimeout(() => setOpen(false), OPEN_MS);
    return () => clearTimeout(id);
  }, [open, touched]);

  const [turn] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!playing || reduced) {
      turn.stopAnimation();
      return;
    }
    const loop = Animated.loop(Animated.timing(turn, { toValue: 1, duration: TURN_MS, easing: Easing.linear, useNativeDriver: NATIVE }));
    turn.setValue(0);
    loop.start();
    return () => loop.stop();
  }, [playing, reduced, turn]);
  const rotate = turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });

  const top = safe.top + space.l + (height - safe.top - safe.bottom - SIZE - space.l * 2) * at;
  const pan = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 8 || Math.abs(g.dy) > 8,
    onPanResponderRelease: (e, g) => {
      const outward = side === 'left' ? g.dx : -g.dx;
      if (Math.abs(g.dx) > Math.abs(g.dy) && Math.abs(g.dx) > 30 && Math.abs(g.moveX - (side === 'left' ? 0 : width)) < width / 2) {
        // A swipe out opens it, a swipe back closes it.
        reopen(outward > 0);
        return;
      }
      const y = (g.moveY - safe.top - space.l - SIZE / 2) / Math.max(1, height - safe.top - safe.bottom - SIZE - space.l * 2);
      setMoved({ side: g.moveX < width / 2 ? 'left' : 'right', at: Math.min(1, Math.max(0, y)) });
    },
  }), [side, width, height, safe.top, safe.bottom]);

  const disc = (
    <Animated.View style={{ width: SIZE, height: SIZE, transform: [{ rotate }] }}>
      <Svg width={SIZE} height={SIZE} viewBox="0 0 56 56">
        <Circle cx={28} cy={28} r={27} fill={DISC} />
        {[23, 19, 15].map((r) => <Circle key={r} cx={28} cy={28} r={r} stroke="#ffffff" strokeOpacity={0.09} strokeWidth={1} fill="none" />)}
        <Path d="M28 4 A24 24 0 0 1 49 17" stroke="#ffffff" strokeOpacity={0.28} strokeWidth={2} fill="none" strokeLinecap="round" />
        <Circle cx={28} cy={28} r={9} fill={s['accent-her']} />
        <Circle cx={28} cy={28} r={1.8} fill={DISC} />
      </Svg>
    </Animated.View>
  );
  const label = t(playing ? 'shell.music_record_playing' : 'shell.music_record_paused', { title });
  const edge = side === 'left' ? { left: open ? safe.left + space.s : -(SIZE - PEEK) } : { right: open ? safe.right + space.s : -(SIZE - PEEK) };

  return (
    <View {...pan.panHandlers} pointerEvents="box-none" style={{ position: 'absolute', top, ...edge }}>
      {open ? (
        <View style={{
          flexDirection: side === 'left' ? 'row' : 'row-reverse', alignItems: 'center', gap: space.s, padding: space.xs,
          paddingHorizontal: space.s, borderRadius: 999, backgroundColor: s['surface-raised'], boxShadow: shadow.s,
        }}>
          <Pressable role="button" aria-label={t('shell.music_open', { title })} onPress={() => { reopen(false); showScore(room, name); }}>
            {disc}
          </Pressable>
          <View style={{ maxWidth: Math.min(180, width * 0.4) }}>
            <Text role="label" maxLines={1}>{title}</Text>
          </View>
          <Button tone="soft" size="small" onPress={() => { reopen(true); if (playing) pauseMusic(); else void resumeMusic(); }}>
            {t(playing ? 'shell.music_pause' : 'shell.music_play')}
          </Button>
        </View>
      ) : (
        <Pressable role="button" aria-label={label} aria-expanded={false} onPress={() => reopen(true)} style={{ boxShadow: shadow.s, borderRadius: SIZE / 2 }}>
          {disc}
        </Pressable>
      )}
    </View>
  );
}
