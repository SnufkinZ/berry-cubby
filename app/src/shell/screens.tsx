/**
 * The shell's screens (docs/ui/design_navigation.md §4.1, §5.5, §5.8): a
 * room page (root, sub-page or sheet), Chat, profile and settings.
 */
import { useNavigation, useRoute, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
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
import { createStatusBand, type ReadLightness } from '../render/blocks/statusBand';
import { pageBuild, useBuildMarks } from './builds';
import { PlacePage } from './PlacePageLoader';
import { PageView } from '../render/RoomView';
import { useSegments } from '../render/segments';
import { arrangeRoom } from './arrangeRoom';
import { roomHistory, roomUsesBlocks } from './roomHistory';
import { link } from './homeSource';
import { pageOf, type Entry } from './navigation';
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
import { HomeSettingsCard } from './homeSettings';
import { NewShapesCard } from './newShapes';
import { NotificationSettingsCard } from './notificationSettings';
import { MusicSettingsCard } from './ScoreSheet';
import { DiaryPage } from './diaryPage';
import { DebugSettingsCard, MemoryPage } from './memoryPage';
import { FeelPage } from './feelPage';
import { FolderPage } from './folderPage';
import { PromptsPage } from './promptsPage';
import { TroublePage } from './troublePage';
import { ModelSettingsCard } from './modelSettings';
import { useShell } from './ShellProvider';
import { SHEET_TOP, SheetFrame, sheetHeight } from './SheetFrame';
import { herOver } from './told';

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

/** The longest build of hers is over after this. */
const BUILD_MOST_MS = 12_000;
const never = () => () => undefined;

/** A room page above her home: a sub-page, a sheet, or a room reached by a jump. */
export function RoomScreen() {
  const route = useRoute();
  const entry = entryFromRoute(route.name, route.params as Record<string, string>);
  return <RoomPage entry={entry} itemKey={route.key} />;
}

/**
 * A page of a room drawn live: every page above her home, and in her home what the still picture
 * cannot do: arranging, watching her build, regions that scroll by themselves, a suspended room.
 */
export function RoomPage({ entry, itemKey, home, arranging: arrangingHome, onArrange, onReady, onBuilt }: {
  entry: Entry | null; itemKey: string;
  /** It lies in a place of her home, which has the band and the status bar. */
  home?: boolean;
  arranging?: boolean; onArrange?: () => void;
  /** Its first picture is there. */
  onReady?: () => void;
  /** Her build has been played. */
  onBuilt?: () => void;
}) {
  const shell = useShell();
  const t = useT();
  const seg = useSegments();
  const safe = useSafeAreaInsets();
  const room = entry?.kind === 'room' ? entry.room : '';
  const place = entry ? placeOf(entry) : '';
  const config = ROOMS[room];
  const exists = !!config && !!WORLD.rooms[room];
  const sheet = entry?.kind === 'room' && !!entry.sheet;
  // A place of her home is one whether the user is in it or on the way.
  const isBase = !!home || (shell.onBase && shell.top?.key === itemKey);
  const hasBack = !home && shell.baseKey !== itemKey;
  const isTop = shell.top?.key === itemKey;
  const [headerHeight, measureHeader] = useState(0);
  const bottom = useBottomInset(isBase);
  const session = exists ? shell.sessionFor(room) : null;
  const instance = shell.instanceFor(itemKey);
  const blocks = useRoomBlocks(session, roomUsesBlocks(room));
  const blockChrome = blocks && !sheet;
  const { width, height: window, scale } = useWindowDimensions();
  const block = blockPt(scale);
  const chrome = coveredBlocks(safe.top, safe.bottom, isBase, 0, block);
  const [statusStyle, setStatusStyle] = useState<'dark' | 'light'>();
  const { setHeaderHeight } = shell;
  useLayoutEffect(() => {
    if (isTop && !home) setHeaderHeight(blockChrome ? CHROME_BUTTON : headerHeight);
  }, [blockChrome, headerHeight, isTop, home, setHeaderHeight]);
  useLayoutEffect(() => {
    if (session && instance) session.setChrome(instance, blockChrome ? { top: chrome.top, bottom: chrome.bottom } : undefined);
  }, [session, instance, blockChrome, chrome.top, chrome.bottom]);
  const [arrangedKey, setArrangedKey] = useState<string>();
  if (!isTop && arrangedKey !== undefined) setArrangedKey(undefined);
  const arranging = home ? !!arrangingHome : isTop && arrangedKey === itemKey;
  const toggle = home ? onArrange : () => setArrangedKey(arranging ? undefined : itemKey);
  const paramsKey = JSON.stringify(entry?.kind === 'room' ? entry.params : {});
  const pageName = entry?.kind === 'room' && exists ? pageOf(WORLD, entry) : undefined;
  const [refusal, setRefusal] = useState<{ key: string; finding: Finding }>();
  const params = useMemo<Params>(() => JSON.parse(paramsKey), [paramsKey]);
  const arrangement = useMemo(() => arranging && pageName && instance && session
    ? arrangeRoom({ history: roomHistory, check: checkChange, room, page: pageName, params, instance,
      failed: reason => session.report({ code: 'arrange', detail: reason }),
      refused: finding => setRefusal(finding && { key: itemKey, finding }) })
    : undefined, [arranging, pageName, params, instance, session, room, itemKey]);
  const refusalText = arranging && refusal?.key === itemKey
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
  const build = useMemo(() => {
    if (!pageName || !isTop) return undefined;
    const mine = pageBuild(room, pageName);
    return { ...mine, focus: (at: Parameters<typeof mine.focus>[0]) => { mine.focus(at); if (!at) { onBuilt?.(); setBuilding(false); } } };
  }, [room, pageName, isTop, onBuilt]);
  const meTap = useMemo(() => ({ onPress: shell.showDialog, label: t('shell.talk_to_her', { name: shell.herName }) }), [shell.showDialog, shell.herName, t]);
  // Above her home a page is a place by itself (world engine §5.5), and live only for what a picture cannot do.
  const [failed, setFailed] = useState(false);
  const failedHere = useCallback(() => setFailed(true), []);
  const suspended = useSyncExternalStore(session?.subscribeStatus ?? never, () => !!session?.isSuspended(), () => false);
  const drawn = !home && blocks && !failed && !suspended && !!pageName;
  const marks = useBuildMarks();
  const [building, setBuilding] = useState(false);
  if (drawn && isTop && !building && marks.has(room) && pageBuild(room, pageName).peek()) setBuilding(true);
  useEffect(() => {
    if (!building) return;
    const timer = setTimeout(() => setBuilding(false), BUILD_MOST_MS);
    return () => clearTimeout(timer);
  }, [building]);
  const live = arranging || (building && isTop);
  const [liveReady, setLiveReady] = useState(false);
  if (liveReady && !live) setLiveReady(false);
  // A live page cannot draw her: then her figure stands over it.
  const over = !home && isTop && !!session && !!instance && (!drawn || (live && liveReady));
  useEffect(() => {
    if (!over) return;
    herOver.set(itemKey);
    return () => { if (herOver.get() === itemKey) herOver.set(null); };
  }, [over, itemKey]);
  const [tall, setTall] = useState(() => (sheet && pageName ? link.pages?.tall({ room, page: pageName, params, sheet }) ?? null : null));
  const navigation = useNavigation();
  /** It leaves the stack, and nothing else does: another page may have come above it meanwhile. */
  const sheetGone = useCallback(() => {
    const target = navigation.getState()?.key;
    navigation.dispatch({ type: 'POP', payload: { count: 1 }, source: itemKey, target } as never);
  }, [navigation, itemKey]);
  const readyHere = useCallback(() => setLiveReady(true), []);
  const pageTitle = useSyncExternalStore(session?.store.subscribeTree ?? never, () => {
    const root = instance && session?.store.getRoot(instance);
    return root ? session?.store.getNode(root)?.props.title as Segment[] | string | undefined : undefined;
  }, () => undefined);
  const statusRows = Math.max(1, Math.ceil(safe.top / block) || chrome.top);
  const readStatus = useCallback((read: ReadLightness, across: number) => {
    const band = createStatusBand();
    band.setSurface(undefined, read);
    band.setView({ row: 0, rows: statusRows, width: across, layers: [], offsets: new Map(), report: setStatusStyle });
  }, [statusRows]);
  const theme = useTheme();
  const herRoomAtNight = config?.kind === 'her' && kindBackground === theme.herRoom.night.bg;

  if (!exists) {
    return (
      <ScreenFrame>
        <Text>{t('shell.room_failed')}</Text>
      </ScreenFrame>
    );
  }

  const bands = (title: Segment[] | string | undefined) => (
    <>
      <BlockTopBand spoken={spokenTitle(title)}
        width={width} top={chrome.top * block} safeTop={safe.top} block={block}
        back={hasBack} arranging={arranging} diary={config.kind === 'her' && rootPage}
        onArrange={isTop ? toggle : undefined} />
      <View testID="block-bottom-band" accessible={false} onStartShouldSetResponder={() => true}
        style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: chrome.bottom * block }} />
    </>
  );
  // A sheet has a grabber and no header row (§5.5).
  const header = sheet ? undefined : (title: Segment[] | string | undefined, blocks: boolean) => (
        <HeaderRow spoken={spokenTitle(title)} profile={blocks || isBase} reserveBack={hasBack} onHeight={measureHeader}
          arranging={arranging} onArrange={blocks && isTop ? toggle : undefined} />
      );

  const page = (
    <View testID={isTop && !home ? 'active-room-page' : undefined} style={{ flex: 1, backgroundColor: sheet && blocks ? wall : background }}>
      {isTop && !home && !sheet ? <StatusBar style={(blockChrome && statusStyle) || (herRoomAtNight ? 'light' : 'dark')} /> : null}
      {drawn ? (
        <SpeedPlace.Provider value={place}>
          <PlacePage key={itemKey} room={room} page={pageName!} params={params} session={session} instance={instance} top={sheet ? SHEET_TOP : 0}
            first={{ width, height: sheet ? sheetHeight(tall, window) - SHEET_TOP : window }} onTall={sheet ? setTall : undefined}
            chrome={sheet ? { top: 0, bottom: Math.ceil(bottom / block) } : chrome} sheet={sheet} active={isTop} walls={wallPage}
            onFailed={failedHere} onLightness={readStatus} />
        </SpeedPlace.Provider>
      ) : null}
      {session && instance && (!drawn || live) ? (
        <View key="live" pointerEvents={!drawn || liveReady ? 'auto' : 'none'} style={drawn ? { position: 'absolute', inset: 0, opacity: liveReady ? 1 : 0 } : { flex: 1 }}>
        <SpeedPlace.Provider value={place}>
        <PageView
          session={session}
          arrange={arrangement}
          instance={instance}
          kind={config.kind}
          insets={{ top: sheet ? SHEET_TOP : safe.top, bottom }}
          header={header}
          whenSuspended={<WayBack room={room} name={shell.herName} onDone={session.retry} />}
          blockChrome={blockChrome ? {
            insets: chrome,
            statusRows,
            onStatusStyle: setStatusStyle,
            overlay: (title) => home || drawn ? null : bands(title),
          } : undefined}
          meTap={meTap}
          wallTap={wallTap}
          wallPage={wallPage}
          build={build}
          onReady={drawn ? readyHere : onReady}
          onScrollActivity={(active) => shell.setScrolling(itemKey, active)}
          scrollTopToken={isBase ? shell.scrollTopToken : undefined}
          initialScrollY={isBase ? shell.rememberedScroll(room) : undefined}
          onScrollY={isBase ? (y) => shell.rememberScroll(room, y) : undefined}
        />
        </SpeedPlace.Provider>
        </View>
      ) : null}
      {drawn && blockChrome ? bands(pageTitle) : null}
      {refusalText ? (
        <View testID="arrange-refusal" pointerEvents="none" accessibilityLiveRegion="polite"
          style={{ position: 'absolute', left: space.m, right: space.m, bottom: bottom + space.m, alignItems: 'center' }}>
          <View style={{ backgroundColor: theme.semantic['surface-raised'], borderRadius: radius.m, paddingVertical: space.s, paddingHorizontal: space.m }}>
            <Text>{refusalText}</Text>
          </View>
        </View>
      ) : null}
      {hasBack && !sheet && !blockChrome ? <BackButton /> : null}
    </View>
  );
  // One that is not drawn does not say how high it is, so it gets the room a page needs.
  return sheet ? <SheetFrame content={drawn ? tall : window} colour={blocks ? wall : background} top={isTop} onGone={sheetGone}>{page}</SheetFrame> : page;
}

function Arrival() {
  useArrival(true);
  return null;
}

/** Chat above another page: opened from the dialog, or by a notification. */
export function ChatScreen() {
  return <ChatPage itemKey={useRoute().key} />;
}

export function ChatPage({ itemKey, home }: { itemKey: string; /** It is the last place of her home. */ home?: boolean }) {
  const shell = useShell();
  const t = useT();
  const safe = useSafeAreaInsets();
  const messages = useShownMessages(shell.conversation);
  const isTop = shell.top?.key === itemKey;
  const isBase = !!home || (shell.onBase && isTop);
  const hasBack = !home && shell.baseKey !== itemKey;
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

/** How the app ran and what to take out of it, in debug mode (design_agent §4.9). */
export function TroubleScreen() {
  const t = useT();
  return <ScreenFrame title={t('shell.trouble_title')}><TroublePage /></ScreenFrame>;
}

/** The speed test, in debug mode (docs/in_process/plan_feel.md §0). */
export function FeelScreen() {
  const t = useT();
  return <ScreenFrame title={t('shell.feel_title')}><FeelPage /></ScreenFrame>;
}

export function SettingsScreen() {
  const router = useRouter();
  const t = useT();
  return (
    <ScreenFrame title={t('shell.settings_title')}>
      <CharacterSettingsCard />
      <HomeSettingsCard />
      <NewShapesCard />
      <NotificationSettingsCard />
      <MusicSettingsCard />
      <ModelSettingsCard />
      <DataSettingsCard />
      <DebugSettingsCard />
      {__DEV__ ? <Button tone="soft" onPress={() => router.push('/dev')}>{t('shell.settings_dev')}</Button> : null}
    </ScreenFrame>
  );
}
