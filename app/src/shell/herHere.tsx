/**
 * What her figure needs of the shell, on every page the engine draws (docs/ui/design_navigation.md
 * §5.6): where she stands, she as a button, and her pin. A finger is answered on the UI thread.
 */
import { Modal, Platform, Pressable, View } from 'react-native';

import { Text } from '../design/components';
import { Icon } from '../design/icons';
import { useTheme } from '../design/theme';
import { radius, shadow, space } from '../design/tokens';
import { useT } from '../i18n';
import type { Spot } from '../world/figure';
import { bodyBox, PEEK_WIDTH, stepBody, type Band, type BodyAction, type BodyPlacement, type BodyState } from './body';
import { BodyGestureArea } from './BodyGestureArea';
import { ROOMS } from './config';
import { useShell } from './ShellProvider';

/** Where a placement of hers is, for a figure as wide as she is here: at an edge a part of her peeks in. */
export function spotOf(placement: BodyPlacement, band: Band, wide: number): Spot {
  const box = bodyBox(placement, band), y = box.top + box.height - wide;
  if (!('edge' in placement)) return { x: box.left + (box.width - wide) / 2, y, fixed: true };
  const left = (placement.edge === 'start') !== band.rtl;
  return { x: left ? PEEK_WIDTH - wide : band.width - PEEK_WIDTH, y: box.top + (box.height - wide) / 2, fixed: true };
}

/** She as a button, for screen readers and keyboards. A finger is answered on the UI thread and never reaches it. */
export function Companion({ room, state, band, wide, spot, onMenu }: {
  room: string; state: BodyState; band: Band; wide: number; spot: Spot | null; onMenu: () => void;
}) {
  const shell = useShell();
  const t = useT();
  const talk = t('shell.talk_to_her', { name: shell.herName });
  const { body } = shell, web = Platform.OS === 'web';
  const act = (name: string) => {
    if (name === 'activate') shell.showDialog();
    if (name === 'pin' || name === 'unpin') body.pin(room, name === 'pin');
    if (name === 'start' || name === 'end' || name === 'up' || name === 'down') body.drag(room, stepBody(state.placement, name));
  };
  if (!spot) return ROOMS[room]?.kind === 'her' ? (
    <View pointerEvents="none" style={{ position: 'absolute', width: 1, height: 1 }}>
      <Pressable role="button" aria-label={talk} onPress={shell.showDialog} style={{ flex: 1 }} />
    </View>
  ) : null;
  const actions: BodyAction[] = state.pinned ? ['unpin'] : ['start', 'end', 'up', 'down', 'pin'];
  const left = Math.max(0, spot.x), width = Math.min(band.width, spot.x + wide) - left;
  return (
    <View pointerEvents="none" style={{ position: 'absolute', left, top: spot.y, width, height: wide }}>
      <BodyGestureArea />
      <Pressable testID="companion-body" role="button" aria-label={state.pinned ? t('shell.body_pinned_label', { name: shell.herName }) : talk}
        accessibilityHint={t(web ? 'shell.body_keys' : 'shell.body_hint')}
        accessibilityActions={actions.map((name) => ({ name, label: t(`shell.body_${name}`) }))}
        onAccessibilityAction={(e) => act(e.nativeEvent.actionName)} onPress={shell.showDialog} style={{ flex: 1 }}
        {...(web && {
          'aria-description': t('shell.body_keys'),
          onKeyDown: (e: { nativeEvent: { key: string; shiftKey?: boolean }; preventDefault: () => void }) => {
            const { key, shiftKey } = e.nativeEvent;
            const arrows: Record<string, BodyAction> = { ArrowLeft: band.rtl ? 'end' : 'start', ArrowRight: band.rtl ? 'start' : 'end', ArrowUp: 'up', ArrowDown: 'down' };
            if (key === 'ContextMenu' || (key === 'F10' && shiftKey)) onMenu();
            else if (arrows[key]) act(arrows[key]);
            else return;
            e.preventDefault();
          },
        })} />
    </View>
  );
}

export function PinMark() {
  const colors = useTheme().semantic;
  return (
    <View style={{ backgroundColor: colors['surface-raised'], borderRadius: radius.full, padding: space.xs }}>
      <Icon name="pin" color={colors.ink} size={16} />
    </View>
  );
}

export function PinMenu({ pinned, onPin, onClose }: { pinned: boolean; onPin: () => void; onClose: () => void }) {
  const t = useT();
  const colors = useTheme().semantic;
  return (
    <Modal transparent visible onRequestClose={onClose} animationType="none">
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
        <Pressable role="button" aria-label={t('shell.dialog_close')} onPress={onClose} style={{ position: 'absolute', inset: 0 }} />
        <Pressable role="button" onPress={() => { onPin(); onClose(); }} style={{ backgroundColor: colors['surface-raised'], borderRadius: radius.m, padding: space.m, boxShadow: shadow.m }}>
          <Text role="label">{t(`shell.body_${pinned ? 'unpin' : 'pin'}`)}</Text>
        </Pressable>
      </View>
    </Modal>
  );
}
