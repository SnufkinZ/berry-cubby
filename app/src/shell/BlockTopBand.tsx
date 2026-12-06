import { useLayoutEffect, type ReactNode } from 'react';
import { Animated, Pressable, Text as NativeText, View, useWindowDimensions, type TextStyle } from 'react-native';
import { halfPt } from '../blocks/grid';
import { BACK_FACE_PT } from '../blocks/packChrome';
import { Icon } from '../design/icons';
import { maxFontSizeMultiplier, useTheme, useTypography } from '../design/theme';
import { chrome, shadow, space, withAlpha } from '../design/tokens';
import { useDirection, useLocale, useT } from '../i18n';
import { packFont } from '../render/blocks/pageText';
import { columnWidth } from '../render/layout/RoomFrame';
import { ChromeArt } from './ChromeArt';
import { CHROME_BUTTON } from './chromeGeometry';
import { ProfileMenu } from './ProfileMenu';
import { useBlockChromeLook } from './blockChromeLook';
import { useShell } from './ShellProvider';

const OUTLINE = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [-1, 1], [1, -1], [1, 1]];

function ButtonFace({ size, children }: { size: number; children: ReactNode }) {
  const s = useTheme().semantic;
  return <View style={{
    width: size, height: size, borderRadius: size / 2,
    backgroundColor: withAlpha(s[chrome.button.color], chrome.button.opacity),
    boxShadow: shadow.s, alignItems: 'center', justifyContent: 'center',
  }}>{children}</View>;
}

export function BlockTopBand({ title, spoken, width, top, safeTop, block, scroll, back, arranging, onArrange, onHeight }: {
  title?: string;
  /** A title only screen readers get, where the band draws none (navigation §5.10). */
  spoken?: string;
  width: number;
  top: number;
  safeTop: number;
  block: number;
  scroll: Animated.Value;
  back: boolean;
  arranging: boolean;
  onArrange?: () => void;
  onHeight: (height: number) => void;
}) {
  useLayoutEffect(() => { if (!title) onHeight(0); }, [title, onHeight]);
  const shell = useShell();
  const t = useT();
  const s = useTheme().semantic;
  const { script } = useLocale();
  const rtl = useDirection() === 'rtl';
  const typography = useTypography('title');
  const half = halfPt(useWindowDimensions().scale);
  const { pack, art, variant } = useBlockChromeLook();
  const ink = art?.ink ?? s.ink;
  const outline = art?.outline ?? s['surface-raised'];
  const pixel = variant === 'pixel' && !!art;
  const glyph = (name: 'back' | 'avatar') => {
    const icon = art?.icons[name];
    return icon
      ? <ChromeArt art={icon} pack={pack} unit={half} ink={ink} mirror={name === 'back' && rtl} />
      : <Icon name={name === 'avatar' ? 'person' : 'back'} color={ink} mirrored={name === 'back' && rtl} />;
  };
  const titleStyle: TextStyle = {
    ...typography, fontFamily: packFont(pack, script, 'short'),
    textAlign: rtl ? 'right' : 'left', color: ink,
  };
  const profile = art && pixel ? (
    <View style={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center' }}>
      <View pointerEvents="none" style={{ position: 'absolute' }}><ChromeArt art={art.ring} pack={pack} unit={half} /></View>
      {glyph('avatar')}
    </View>
  ) : <ButtonFace size={36}>{glyph('avatar')}</ButtonFace>;

  const visibleHeight = Math.max(CHROME_BUTTON, top - safeTop - space.s);
  const scrollUp = scroll.interpolate({ inputRange: [0, visibleHeight], outputRange: [0, -visibleHeight], extrapolate: 'clamp' });
  const fade = scroll.interpolate({ inputRange: [0, visibleHeight], outputRange: [1, 0], extrapolate: 'clamp' });
  return (
    <View testID="block-top-band" pointerEvents="box-none" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: top, alignItems: 'center' }}>
      <View accessible={false} onStartShouldSetResponder={() => true} style={{ position: 'absolute', inset: 0 }} />
      <View pointerEvents="box-none" style={{ width: columnWidth(width), height: top, direction: rtl ? 'rtl' : 'ltr' }}>
        {!title && spoken ? <NativeText testID="block-title-spoken" accessibilityRole="header"
          style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', opacity: 0 }}>{spoken}</NativeText> : null}
        {title ? <View pointerEvents="none" style={{
          position: 'absolute', top: safeTop, bottom: 0,
          start: space.m + (back ? CHROME_BUTTON + space.s : 0),
          end: space.m + CHROME_BUTTON + space.s, overflow: 'hidden',
        }}>
          <Animated.View testID="block-title-motion" style={{ opacity: fade, transform: [{ translateY: scrollUp }] }}>
            {pixel ? OUTLINE.map(([x, y]) => (
              <NativeText key={x + ':' + y} aria-hidden importantForAccessibility="no-hide-descendants"
                numberOfLines={2} maxFontSizeMultiplier={maxFontSizeMultiplier}
                style={{ ...titleStyle, position: 'absolute', width: '100%', top: y * half, left: x * half, color: outline }}>
                {title}
              </NativeText>
            )) : null}
            <NativeText testID="block-title" accessibilityRole="header" numberOfLines={2}
              maxFontSizeMultiplier={maxFontSizeMultiplier}
              onLayout={e => onHeight(e.nativeEvent.layout.height)}
              style={pixel ? titleStyle : { ...titleStyle, textShadowColor: outline, textShadowRadius: 6, textShadowOffset: { width: 0, height: 0 } }}>
              {title}
            </NativeText>
          </Animated.View>
        </View> : null}
        {back ? <Pressable role="button" aria-label={t('shell.back')} onPress={shell.back} style={{
          position: 'absolute', top: safeTop, start: space.m, width: CHROME_BUTTON, height: CHROME_BUTTON,
          alignItems: 'center', justifyContent: 'center',
        }}>
          {pixel && art ? (
            <View style={{ width: BACK_FACE_PT, height: BACK_FACE_PT, alignItems: 'center', justifyContent: 'center' }}>
              <View pointerEvents="none" style={{ position: 'absolute' }}>
                <ChromeArt art={art.tab} pack={pack} unit={block} w={Math.floor(BACK_FACE_PT / block)} h={Math.floor(BACK_FACE_PT / block)} />
              </View>
              {glyph('back')}
            </View>
          ) : <ButtonFace size={BACK_FACE_PT}>{glyph('back')}</ButtonFace>}
        </Pressable> : null}
        <View pointerEvents="box-none" style={{ position: 'absolute', top: safeTop, end: space.m, width: CHROME_BUTTON, height: CHROME_BUTTON }}>
          {arranging ? (
            <Pressable role="button" aria-label={t('shell.arrange_done')} onPress={onArrange}
              style={{ width: CHROME_BUTTON, height: CHROME_BUTTON, alignItems: 'center', justifyContent: 'center' }}>
              <NativeText numberOfLines={1} adjustsFontSizeToFit style={{ color: ink, fontSize: 14, fontWeight: '700',
                textShadowColor: outline, textShadowRadius: pixel ? 1 : 6, textShadowOffset: { width: 0, height: 0 } }}>
                {t('shell.arrange_done')}
              </NativeText>
            </Pressable>
          ) : <ProfileMenu onProfile={shell.openProfile} onRooms={shell.openRooms} onArrange={onArrange}>{profile}</ProfileMenu>}
        </View>
      </View>
    </View>
  );
}
