import type { ReactNode } from 'react';
import { Pressable, Text as NativeText, View, useWindowDimensions } from 'react-native';
import { halfPt } from '../blocks/grid';
import { BACK_FACE_PT } from '../blocks/packChrome';
import { Icon } from '../design/icons';
import { useTheme } from '../design/theme';
import { chrome, shadow, space, withAlpha } from '../design/tokens';
import { useDirection, useT } from '../i18n';
import { columnWidth } from '../render/layout/RoomFrame';
import { ChromeArt } from './ChromeArt';
import { CHROME_BUTTON } from './chromeGeometry';
import { DiaryBook } from './diaryPage';
import { ProfileMenu } from './ProfileMenu';
import { useBlockChromeLook } from './blockChromeLook';
import { useShell } from './ShellProvider';

function ButtonFace({ size, children }: { size: number; children: ReactNode }) {
  const s = useTheme().semantic;
  return <View style={{
    width: size, height: size, borderRadius: size / 2,
    backgroundColor: withAlpha(s[chrome.button.color], chrome.button.opacity),
    boxShadow: shadow.s, alignItems: 'center', justifyContent: 'center',
  }}>{children}</View>;
}

/** The band over a block page: the back and profile buttons, and no title (navigation §5.10). */
export function BlockTopBand({ spoken, width, top, safeTop, block, back, diary, arranging, onArrange }: {
  /** The room's or the page's title, for screen readers only. */
  spoken?: string;
  width: number;
  top: number;
  safeTop: number;
  block: number;
  back: boolean;
  /** Her room: her diary lies beside the profile button. */
  diary?: boolean;
  arranging: boolean;
  onArrange?: () => void;
}) {
  const shell = useShell();
  const t = useT();
  const s = useTheme().semantic;
  const rtl = useDirection() === 'rtl';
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
  const profile = art && pixel ? (
    <View style={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center' }}>
      <View pointerEvents="none" style={{ position: 'absolute' }}><ChromeArt art={art.ring} pack={pack} unit={half} /></View>
      {glyph('avatar')}
    </View>
  ) : <ButtonFace size={36}>{glyph('avatar')}</ButtonFace>;

  return (
    <View testID="block-top-band" pointerEvents="box-none" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: top, alignItems: 'center' }}>
      <View accessible={false} onStartShouldSetResponder={() => true} style={{ position: 'absolute', inset: 0 }} />
      <View pointerEvents="box-none" style={{ width: columnWidth(width), height: top, direction: rtl ? 'rtl' : 'ltr' }}>
        {spoken ? <NativeText testID="block-title-spoken" accessibilityRole="header"
          style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', opacity: 0 }}>{spoken}</NativeText> : null}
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
        {diary && !arranging ? <Pressable role="button" aria-label={t('shell.diary_title', { name: shell.herName })} onPress={shell.openDiary} style={{
          position: 'absolute', top: safeTop, end: space.m + CHROME_BUTTON + space.s, width: CHROME_BUTTON, height: CHROME_BUTTON,
          alignItems: 'center', justifyContent: 'center',
        }}><DiaryBook pack={pack} unit={half} /></Pressable> : null}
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
