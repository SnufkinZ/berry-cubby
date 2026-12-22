/**
 * The shell's screens (docs/ui/design_navigation.md §4.1, §5.5, §5.8): a
 * room page (root, sub-page or sheet), Chat, profile and settings.
 */
import { useRoute, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, View, useWindowDimensions, type ScrollViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { blockPt, halfPt } from '../blocks/grid';
import { checkChange } from '../checker/app';
import type { Finding, FindingCode } from '../checker/findings';
import { Button, Card, Me, Text } from '../design/components';
import { useTheme } from '../design/theme';
import { radius, space } from '../design/tokens';
import { useT } from '../i18n';
import type { Params, Segment } from '../protocol/index.ts';
import { RoomFrame, useRoomBackground } from '../render/layout/RoomFrame';
import { useWallColour } from '../render/blocks/wallColour';
import { SpeedPlace, useArrival } from '../render/speed';
import { useRoomBlocks } from '../render/session';
import { showScore } from '../music/music';
import { wallAt } from '../music/wallArt';
import { useWallPages, wallLight } from '../music/wallPlayback';
import { pageBuild } from './builds';
import { PageView } from '../render/RoomView';
import { useSegments } from '../render/segments';
import { arrangeRoom } from './arrangeRoom';
import { roomHistory, roomUsesBlocks } from './roomHistory';
import { pageOf } from './navigation';
import { WayBack } from './WayBack';
import { BackButton, HeaderRow, useBottomInset } from './chrome';
import { BlockTopBand } from './BlockTopBand';
import { CHROME_BUTTON, coveredBlocks } from './chromeGeometry';
import { DOCK, ROOMS, WORLD } from './config';
import { ChromeArt } from './ChromeArt';
import { useBlockChromeLook } from './blockChromeLook';
import { dockRooms, registryRooms, roomIcon, useRegistry } from './registry';
import { Icon } from '../design/icons';
import { useShownMessages } from './debugMode';
import { ActivityRow, TimeLine } from './activity';
import { Composer, lastShown, MessageBubble } from './her';
import { canKeep, keepFrom, type KeepResult } from './keepSticker';
import { entryFromRoute, placeOf } from './routes';
import { CharacterSettingsCard } from './characterSettings';
import { DataSettingsCard } from './dataSettings';
import { NotificationSettingsCard } from './notificationSettings';
import { MusicSettingsCard } from './ScoreSheet';
import { DiaryPage } from './diaryPage';
import { DebugSettingsCard, MemoryPage } from './memoryPage';
import { FeelPage } from './feelPage';
import { FolderPage } from './folderPage';
import { PromptsPage } from './promptsPage';
import { ModelSettingsCard } from './modelSettings';
import { useShell } from './ShellProvider';

/** Background, header row and back button around a screen's content. */
function ScreenFrame({ title, kind = 'service', children }: { title?: string; kind?: 'service' | 'her'; children?: ReactNode }) {
  const shell = useShell();
  const route = useRoute();
  const safe = useSafeAreaInsets();
  const isTop = shell.top?.key === route.key;
  const isBase = shell.onBase && isTop;
  const hasBack = shell.baseKey !== route.key;
  const bottom = useBottomInset(isBase);
  return (
    <View style={{ flex: 1 }}>
      {/* Android scrolls a focused field into the space that is left; iOS does it through the scroll view's own insets. */}
      <KeyboardAvoidingView behavior="padding" enabled={Platform.OS === 'android'} style={{ flex: 1 }}>
        <RoomFrame kind={kind} scroll keyboardInsets insets={{ top: safe.top, bottom }}>
          <HeaderRow title={title} profile={isBase} reserveBack={hasBack} />
          <View testID={isTop ? 'active-page-ready' : undefined} style={{ paddingHorizontal: space.m, gap: space.m }}>{children}</View>
        </RoomFrame>
      </KeyboardAvoidingView>
      {hasBack ? <BackButton /> : null}
    </View>
  );
}

/** What the user reads when a drop is refused; the finding's own words are for her. */
function refusalKey(code: FindingCode) {
  switch (code) {
    case 'control-covered': return 'arrange_refused_covered';
    case 'me-covered': return 'arrange_refused_her';
    case 'containment': case 'skin-fit': case 'text-overflow': case 'tap-size': return 'arrange_refused_fit';
    case 'unverified': case 'timeout': case 'render-failed': case 'stale': return 'arrange_refused_unchecked';
    default: return 'arrange_refused_place';
  }
}

/** The sheet's grabber (§5.5). The platform draws one on iOS only. */
function Grabber() {
  const s = useTheme().semantic;
  return (
    <View testID="sheet-grabber" pointerEvents="none" style={{ position: 'absolute', top: space.s, left: 0, right: 0, alignItems: 'center' }}>
      <View style={{ width: 36, height: 5, borderRadius: radius.full, backgroundColor: s['surface-raised'], borderWidth: 1, borderColor: s['control-border'] }} />
    </View>
  );
}

export function RoomScreen() {
  const shell = useShell();
  const route = useRoute();
  const t = useT();
  const seg = useSegments();
  const safe = useSafeAreaInsets();
  const entry = entryFromRoute(route.name, route.params as Record<string, string>);
  const room = entry?.kind === 'room' ? entry.room : '';
  const place = entry ? placeOf(entry) : '';
  const config = ROOMS[room];
  const exists = !!config && !!WORLD.rooms[room];
  const sheet = entry?.kind === 'room' && !!entry.sheet;
  const isBase = shell.onBase && shell.top?.key === route.key;
  const hasBack = shell.baseKey !== route.key;
  const isTop = shell.top?.key === route.key;
  const [headerHeight, measureHeader] = useState(0);
  const bottom = useBottomInset(isBase);
  const session = exists ? shell.sessionFor(room) : null;
  const instance = shell.instanceFor(route.key);
  const nativeSheet = sheet && Platform.OS !== 'web';
  const blocks = useRoomBlocks(session, roomUsesBlocks(room));
  const blockChrome = blocks && !nativeSheet;
  const { width, scale } = useWindowDimensions();
  const block = blockPt(scale);
  const chrome = coveredBlocks(safe.top, safe.bottom, isBase, 0, block);
  const [statusStyle, setStatusStyle] = useState<'dark' | 'light'>();
  const { setHeaderHeight } = shell;
  useLayoutEffect(() => {
    if (isTop) setHeaderHeight(blockChrome ? CHROME_BUTTON : headerHeight);
  }, [blockChrome, headerHeight, isTop, setHeaderHeight]);
  useLayoutEffect(() => {
    if (session && instance) session.setChrome(instance, blockChrome ? { top: chrome.top, bottom: chrome.bottom } : undefined);
  }, [session, instance, blockChrome, chrome.top, chrome.bottom]);
  const [arrangedKey, setArrangedKey] = useState<string>();
  if (!isTop && arrangedKey !== undefined) setArrangedKey(undefined);
  const arranging = isTop && arrangedKey === route.key;
  const paramsKey = JSON.stringify(entry?.kind === 'room' ? entry.params : {});
  const pageName = entry?.kind === 'room' && exists ? pageOf(WORLD, entry) : undefined;
  const [refusal, setRefusal] = useState<{ key: string; finding: Finding }>();
  const params = useMemo<Params>(() => JSON.parse(paramsKey), [paramsKey]);
  const arrangement = useMemo(() => arranging && pageName && instance && session
    ? arrangeRoom({ history: roomHistory, check: checkChange, room, page: pageName, params, instance,
      failed: reason => session.report({ code: 'arrange', detail: reason }),
      refused: finding => setRefusal(finding && { key: route.key, finding }) })
    : undefined, [arranging, pageName, params, instance, session, room, route.key]);
  const refusalText = arranging && refusal?.key === route.key
    ? t(`shell.${refusalKey(refusal.finding.code)}` as 'shell.arrange_refused_place', { name: shell.herName }) : undefined;
  const kindBackground = useRoomBackground(config?.kind ?? 'service');
  const wall = useWallColour();
  const background = blockChrome ? wall : kindBackground;
  const rootPage = entry?.kind === 'room' && entry.page === null;
  const roomTitle = config?.title && rootPage ? shell.text(config.title) : undefined;
  // No room's page shows a title over it; screen readers still get it (navigation §5.10).
  const spokenTitle = (title: Segment[] | string | undefined) => roomTitle ?? (title === undefined ? undefined : seg(title as never));
  const wallTap = useCallback((node: string) => {
    const wall = wallAt(room, node);
    return wall && { label: t('shell.music_wall', { title: wall.title }), onPress: () => showScore(room, wall.score), light: () => wallLight(wall) };
  }, [room, t]);
  const wallPage = useWallPages(room);
  // Only the page on top shows her builds; a covered page plays its own when it is shown again (block world §5.10.1).
  const build = useMemo(() => (pageName && isTop ? pageBuild(room, pageName) : undefined), [room, pageName, isTop]);
  const meTap = useMemo(() => ({ onPress: shell.showDialog, label: t('shell.talk_to_her', { name: shell.herName }) }), [shell.showDialog, shell.herName, t]);
  const theme = useTheme();
  const herRoomAtNight = config?.kind === 'her' && kindBackground === theme.herRoom.night.bg;

  if (!exists) {
    return (
      <ScreenFrame>
        <Text>{t('shell.room_failed')}</Text>
      </ScreenFrame>
    );
  }

  // Native sheets have a grabber and no header row; on the web a sheet is a full page with the way back (§5.5).
  const header = nativeSheet ? undefined : (title: Segment[] | string | undefined, blocks: boolean) => (
        <HeaderRow spoken={spokenTitle(title)} profile={blocks || isBase} reserveBack={hasBack} onHeight={measureHeader}
          arranging={arranging} onArrange={blocks && isTop ? () => setArrangedKey(arranging ? undefined : route.key) : undefined} />
      );

  return (
    <View testID={isTop ? 'active-room-page' : undefined} style={{ flex: 1, backgroundColor: background }}>
      {isTop ? <StatusBar style={(blockChrome && statusStyle) || (herRoomAtNight ? 'light' : 'dark')} /> : null}
      {session && instance ? (
        <SpeedPlace.Provider value={place}>
        <PageView
          session={session}
          arrange={arrangement}
          instance={instance}
          kind={config.kind}
          insets={{ top: nativeSheet ? space.l : safe.top, bottom }}
          header={header}
          whenSuspended={<WayBack room={room} name={shell.herName} onDone={session.retry} />}
          blockChrome={blockChrome ? {
            insets: chrome,
            statusRows: Math.max(1, Math.ceil(safe.top / block) || chrome.top),
            onStatusStyle: setStatusStyle,
            overlay: (title) => <>
              <BlockTopBand spoken={spokenTitle(title)}
                width={width} top={chrome.top * block} safeTop={safe.top} block={block}
                back={hasBack} arranging={arranging} diary={config.kind === 'her' && rootPage}
                onArrange={isTop ? () => setArrangedKey(arranging ? undefined : route.key) : undefined} />
              <View testID="block-bottom-band" accessible={false} onStartShouldSetResponder={() => true}
                style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: chrome.bottom * block }} />
            </>,
          } : undefined}
          meTap={meTap}
          wallTap={wallTap}
          wallPage={wallPage}
          build={build}
          onScrollActivity={(active) => shell.setScrolling(route.key, active)}
          scrollTopToken={isBase ? shell.scrollTopToken : undefined}
          initialScrollY={isBase ? shell.rememberedScroll(room) : undefined}
          onScrollY={isBase ? (y) => shell.rememberScroll(room, y) : undefined}
        />
        </SpeedPlace.Provider>
      ) : null}
      {refusalText ? (
        <View testID="arrange-refusal" pointerEvents="none" accessibilityLiveRegion="polite"
          style={{ position: 'absolute', left: space.m, right: space.m, bottom: bottom + space.m, alignItems: 'center' }}>
          <View style={{ backgroundColor: theme.semantic['surface-raised'], borderRadius: radius.m, paddingVertical: space.s, paddingHorizontal: space.m }}>
            <Text>{refusalText}</Text>
          </View>
        </View>
      ) : null}
      {hasBack && !nativeSheet && !blockChrome ? <BackButton /> : null}
      {nativeSheet && Platform.OS === 'android' ? <Grabber /> : null}
    </View>
  );
}

function Arrival() {
  useArrival(true);
  return null;
}

export function ChatScreen() {
  const shell = useShell();
  const t = useT();
  const route = useRoute();
  const safe = useSafeAreaInsets();
  const messages = useShownMessages(shell.conversation);
  const isTop = shell.top?.key === route.key;
  const isBase = shell.onBase && isTop;
  const hasBack = shell.baseKey !== route.key;
  const bottom = useBottomInset(isBase);
  const s = useTheme().semantic;
  const scroll = useRef<ScrollViewInstance>(null);
  const lastId = lastShown(messages);
  const [more, setMore] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  const [kept, setKept] = useState<{ id: string; how: KeepResult } | null>(null);
  return (
    <KeyboardAvoidingView testID={isTop ? 'active-page-ready' : undefined}
      style={{ flex: 1, backgroundColor: s['surface-page'] }} behavior="padding">
      <View style={{ paddingTop: safe.top }}>
        <HeaderRow title={t('shell.chat')} profile={isBase} reserveBack={hasBack} />
      </View>
      <ScrollView
        ref={scroll}
        onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: false })}
        onLayout={() => { if (shell.keyboardUp) scroll.current?.scrollToEnd({ animated: false }); }}
        contentContainerStyle={{ padding: space.m, gap: space.s, flexGrow: 1, justifyContent: 'flex-end' }}
      >
        {more ? (
          <Button tone="ghost" size="small" onPress={() => void shell.conversation.loadEarlier().then(setMore)}>
            {t('shell.chat_load_earlier')}
          </Button>
        ) : null}
        {messages.length ? (
          messages.map((m, i) => (
            <View key={m.id} style={{ gap: space.xs }}>
              <TimeLine at={m.at} before={messages[i - 1]?.at} />
              <Pressable
                onLongPress={m.from === 'system' ? undefined : () => setSelected(m.id)}
                accessibilityActions={m.from === 'system' ? undefined : [{ name: 'delete', label: t('shell.chat_delete') }]}
                onAccessibilityAction={(e) => e.nativeEvent.actionName === 'delete' && setSelected(m.id)}
              >
                <MessageBubble m={m} last={m.id === lastId} onHold={() => setSelected(m.id)} />
              </Pressable>
              {selected === m.id ? (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s, alignSelf: m.from === 'user' ? 'flex-end' : 'flex-start' }}>
                  {canKeep(m) ? <Button size="small" tone="soft" onPress={() => { setSelected(null); void keepFrom(m).then((how) => setKept({ id: m.id, how })); }}>{t('shell.library_keep')}</Button> : null}
                  <Button size="small" tone="soft" onPress={() => { setSelected(null); void shell.conversation.delete([m.id]); }}>{t('shell.chat_delete')}</Button>
                  <Button size="small" tone="ghost" onPress={() => setSelected(null)}>{t('shell.chat_delete_cancel')}</Button>
                </View>
              ) : kept?.id === m.id ? (
                <View role="status"><Text role="caption" color="muted" align={m.from === 'user' ? 'end' : 'start'}>{t(`shell.library_${kept.how}`)}</Text></View>
              ) : null}
            </View>
          ))
        ) : (
          <View style={{ alignItems: 'center', gap: space.s }}>
            <Me size="m" />
            <Text role="caption" color="muted" align="center">
              {t('shell.chat_empty')}
            </Text>
          </View>
        )}
        <ActivityRow />
      </ScrollView>
      <View style={{ paddingHorizontal: space.m, paddingTop: space.s, paddingBottom: shell.keyboardUp ? space.s : bottom }}>
        <Composer onSend={(text, pictures, sticker) => shell.conversation.send(text, { room: 'chat', page: '' }, pictures, sticker)} />
      </View>
      {hasBack ? <BackButton /> : null}
      <SpeedPlace.Provider value="chat"><Arrival /></SpeedPlace.Provider>
    </KeyboardAvoidingView>
  );
}

export function ProfileScreen() {
  const { openSettings } = useShell();
  const t = useT();
  return (
    <ScreenFrame title={t('shell.profile_title')}>
      <Card padding="l">
        <Text role="headline">{t('shell.profile_you')}</Text>
      </Card>
      <Button tone="soft" onPress={openSettings}>
        {t('shell.settings')}
      </Button>
    </ScreenFrame>
  );
}

/** Every room in the registry, dock rooms first (navigation §4.2). */
export function RoomsScreen() {
  const shell = useShell();
  const t = useT();
  const s = useTheme().semantic;
  const { pack } = useBlockChromeLook();
  const { scale } = useWindowDimensions();
  useRegistry();
  const docked = dockRooms();
  return (
    <ScreenFrame title={t('shell.rooms_title')}>
      <Card padding="s">
        {registryRooms().map((room) => {
          const entry = ROOMS[room];
          const title = entry?.title ? shell.text(entry.title) : room;
          const art = roomIcon(room);
          const icon = DOCK.find((d) => d.room === room)?.icon ?? 'home';
          return (
            <Pressable key={room} role="button" aria-label={title} onPress={() => shell.openRoom(room)} testID={`rooms-${room}`}
              style={{ minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: space.m, paddingHorizontal: space.s }}>
              <View style={{ width: 32, height: 32, alignItems: 'center', justifyContent: 'center' }}>
                {art && pack ? <ChromeArt art={art} pack={pack} unit={halfPt(scale)} /> : <Icon name={icon} color={s['ink-muted']} />}
              </View>
              <View style={{ flex: 1 }}>
                <Text>{title}</Text>
                {docked.includes(room) ? <Text role="caption" color="muted">{t('shell.rooms_in_dock')}</Text> : null}
              </View>
            </Pressable>
          );
        })}
      </Card>
    </ScreenFrame>
  );
}

/** Her diary; the book in her room opens it (§5.10). */
export function DiaryScreen() {
  const { herName } = useShell();
  const t = useT();
  return <ScreenFrame title={t('shell.diary_title', { name: herName })}><DiaryPage /></ScreenFrame>;
}

/** What she remembers, in debug mode (design_agent §4.9). */
export function MemoryScreen() {
  const { herName } = useShell();
  const t = useT();
  return <ScreenFrame title={t('shell.memory_title', { name: herName })}><MemoryPage /></ScreenFrame>;
}

/** Her prompts, edited in debug mode (design_agent §4.9). */
export function PromptsScreen() {
  const { herName } = useShell();
  const t = useT();
  return <ScreenFrame title={t('shell.prompts_title', { name: herName })}><PromptsPage /></ScreenFrame>;
}

/** The shared-folder check, in debug mode (docs/in_process/plan_obsidian.md §9, O1). */
export function FolderScreen() {
  const t = useT();
  return <ScreenFrame title={t('shell.folder_title')}><FolderPage /></ScreenFrame>;
}

/** The speed test, in debug mode (docs/in_process/plan_feel.md §0). */
export function FeelScreen() {
  const t = useT();
  return <ScreenFrame title={t('shell.feel_title')}><FeelPage /></ScreenFrame>;
}

export function SettingsScreen() {
  const { barPreference, setBarPreference } = useShell();
  const router = useRouter();
  const t = useT();
  return (
    <ScreenFrame title={t('shell.settings_title')}>
      <CharacterSettingsCard />
      <NotificationSettingsCard />
      <MusicSettingsCard />
      <ModelSettingsCard />
      <DataSettingsCard />
      <DebugSettingsCard />
      {__DEV__ ? (
        <>
          <Card padding="m">
            <Text role="label">{t('shell.navigation_bar')}</Text>
            <View role="radiogroup" aria-label={t('shell.navigation_bar')} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s }}>
              {(['pack', 'pixel', 'smooth'] as const).map(value => (
                <Button key={value} tone={value === barPreference ? 'primary' : 'soft'}
                  checked={value === barPreference}
                  onPress={() => setBarPreference(value)}>
                  {t('shell.navigation_' + value)}
                </Button>
              ))}
            </View>
          </Card>
          <Button tone="soft" onPress={() => router.push('/dev')}>{t('shell.settings_dev')}</Button>
        </>
      ) : null}
    </ScreenFrame>
  );
}
