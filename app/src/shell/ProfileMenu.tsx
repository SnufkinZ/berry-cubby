import { useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { Modal, Pressable, View, useWindowDimensions } from 'react-native';
import { Text } from '../design/components';
import { Icon } from '../design/icons';
import { useTheme } from '../design/theme';
import { radius, shadow, space } from '../design/tokens';
import { useDirection, useT } from '../i18n';
import { createDialogHistory } from './dialogHistory';

type Anchor = { x: number; y: number; width: number; height: number };

export function ProfileMenu({ onProfile, onRooms, onArrange, children }: {
  onProfile: () => void;
  onRooms?: () => void;
  onArrange?: () => void;
  children?: ReactNode;
}) {
  const t = useT();
  const s = useTheme().semantic;
  const rtl = useDirection() === 'rtl';
  const { width, height } = useWindowDimensions();
  const avatar = useRef<ComponentRef<typeof View>>(null);
  const [anchor, setAnchor] = useState<Anchor>();
  const [menuHeight, setMenuHeight] = useState(0);
  const history = useMemo(() => createDialogHistory(() => setAnchor(undefined)), []);
  useEffect(() => {
    const detach = history.attach();
    return () => { detach(); history.closed(); };
  }, [history]);

  function open() {
    if (!onArrange && !onRooms) return onProfile();
    avatar.current?.measureInWindow((x, y, width, height) => {
      if (!avatar.current) return;
      history.opened();
      setAnchor({ x, y, width, height });
    });
  }
  function close(action?: () => void) {
    setAnchor(undefined);
    history.closed(action);
  }
  const menuWidth = Math.min(224, width - 2 * space.s);
  return <>
    <Pressable ref={avatar} role="button" aria-label={t('shell.profile')} onPress={open}
      aria-expanded={onArrange || onRooms ? !!anchor : undefined}
      style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
      {children ?? <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: s['action-soft'],
        alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="person" size={20} color={s['action-soft-ink']} />
      </View>}
    </Pressable>
    {anchor && (onArrange || onRooms) && (
      <Modal visible transparent animationType="none" onRequestClose={() => close()}>
        <View style={{ flex: 1 }}>
          <Pressable role="button" aria-label={t('shell.dialog_close')} onPress={() => close()}
            style={{ position: 'absolute', inset: 0 }} />
          <View onLayout={e => setMenuHeight(e.nativeEvent.layout.height)} style={{
            position: 'absolute', width: menuWidth,
            left: Math.max(space.s, Math.min(width - menuWidth - space.s, rtl ? anchor.x : anchor.x + anchor.width - menuWidth)),
            top: anchor.y + anchor.height + menuHeight <= height ? anchor.y + anchor.height : Math.max(space.s, anchor.y - menuHeight),
            padding: space.s, borderRadius: radius.m, backgroundColor: s['surface-raised'], boxShadow: shadow.m,
          }}>
            <Pressable accessibilityRole="button" onPress={() => close(onProfile)}
              style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: space.s }}>
              <Text>{t('shell.profile_title')}</Text>
            </Pressable>
            {onRooms ? <Pressable accessibilityRole="button" onPress={() => close(onRooms)}
              style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: space.s }}>
              <Text>{t('shell.rooms_title')}</Text>
            </Pressable> : null}
            {onArrange ? <Pressable accessibilityRole="button" onPress={() => close(onArrange)}
              style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: space.s }}>
              <Text>{t('shell.arrange_page')}</Text>
            </Pressable> : null}
          </View>
        </View>
      </Modal>
    )}
  </>;
}
