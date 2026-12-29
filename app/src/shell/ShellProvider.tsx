/**
 * The navigation shell's state (docs/ui/design_navigation.md §3, §5): reads
 * the page stack from the router, keeps the room host in line with it,
 * decides script requests, dock taps and system back with the stack rules,
 * and holds the dialog, the conversation and the problem log.
 */
import { useRootNavigationState, useRouter } from 'expo-router';
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { AppState, BackHandler, Keyboard, Platform, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { blockPt } from '../blocks/grid';

import { useLocale, useT } from '../i18n';
import type { NavigateRequest, Problem } from '../protocol/index.ts';
import type { TypeName } from '../protocol/persistence';
import type { RoomSession } from '../render/session';
import { coveredBlocks } from './chromeGeometry';
import { RoomBodies } from './body';
import { DEFAULT_BODY, ROOM_PACKAGES, ROOMS, WORLD, type Text } from './config';
import { chooseCharacter, currentCharacter, followNotificationSettings, leaving, loadCharacter, mindFor, newMessageId, notificationTapped, subscribeCharacter, syncNotifications } from '../agent/appMind';
import { allowNotifications, notifications, onNotificationOffer } from '../agent/wakes/wakeNotifications';
import { pacingFor } from '../agent/prompts';
import { getState as getI18nState } from '../i18n/store';
import { createMindConversation, type Conversation } from './conversation';
import { createDialogHistory } from './dialogHistory';
import { loadRegistry, subscribeRegistry, useRegistry } from './registry';
import { link } from './homeSource';
import { coldStart, dockTap, isBase, openChat, openRoom as wayToRoom, pageGone, pageOf, roomRoot, scriptRequest, systemBack, type Decision, type Entry, type Op } from './navigation';
import { RoomHost, type HostedEntry } from './RoomHost';
import { sameTop, stackAhead } from './onItsWay';
import { dockKey, entryFromRoute, homeAt, hrefFor, placeOf, ROUTE } from './routes';
import { step, watchRun } from './blackBox';
import { useUnread } from './unread';
import { speed } from '../render/speed';
import { standardRunning } from './speedRun';
import { finishPageTransition, transitionPage } from './pageTransition';
import { pageComing, sheet } from './told';

import { isHerScript, onCatalogChange, prepareRoomCatalog, roomHistory, roomUsesBlocks } from './roomHistory';
import { backups, deviceStore } from '../data/sqlite';
import { AfreshNotice } from './WayBack';
import { takeCalledOver } from './oneHome';
import { setPresence } from '../agent/tools/presence';
import { logic } from './engine';
import { loadMusicSwitch, musicState, playMusic, scoreChanged, showScore, stopMusic } from '../music/music';
import { demoPacing } from '../demo/recording';
import { demoCharacter, subscribeDemo } from '../demo/session';
import { DEMO, OPEN_KEY_FIELD } from '../profile/profile';
import { clearOldDemoKeys } from '../profile/storage';
import { appClock } from '../time/appClock';

export type StackItem = HostedEntry;

export interface LoggedProblem {
  room: string;
  problem: Problem;
}

interface ShellValue {
  body: RoomBodies;
  headerHeight: number;
  setHeaderHeight(height: number): void;
  stack: StackItem[];
  top: StackItem | undefined;
  /** The dock shows: a base is the only entry. */
  onBase: boolean;
  /** The bottom page's key when it is a base: it stays a base, with no way back, while something covers it. */
  baseKey: string | undefined;
  /** The rooms can be opened: what the user and she made of them is known. */
  ready: boolean;
  /** A dock room goes live, and stays so for the session (§5.3). */
  openDock(room: string): void;
  report(room: string, problem: Problem): void;
  sessionFor(room: string): RoomSession | null;
  instanceFor(routeKey: string): string | null;
  dockTap(target: string): void;
  /** The camera of her home came to rest there (`'chat'` or a room id). False while a page lies above. */
  cameTo(target: string): boolean;
  back(): void;
  openProfile(): void;
  /** The rooms list (navigation §4.2). */
  openRooms(): void;
  openDiary(): void;
  /** Pushes a room's root page (the rooms list). */
  openRoom(room: string): void;
  openSettings(): void;
  openChat(): void;
  dialogOpen: boolean;
  /** She wrote something the user has not seen. */
  unread: boolean;
  showDialog(): void;
  hideDialog(): void;
  conversation: Conversation;
  herName: string;
  text(t: Text): string;
  scrolling: boolean;
  setScrolling(routeKey: string, active: boolean): void;
  keyboardUp: boolean;
  scrollTopToken: number;
  /** A dock room's base page remembers where it was scrolled, for the session (§5.3). */
  rememberScroll(room: string, y: number): void;
  rememberedScroll(room: string): number;
  problems: LoggedProblem[];
}

const ShellContext = createContext<ShellValue | null>(null);

export function useShell(): ShellValue {
  const v = useContext(ShellContext);
  if (!v) throw new Error('useShell outside ShellProvider');
  return v;
}

type NavRoute = { key: string; name: string; params?: Record<string, unknown>; state?: NavState };
type NavState = { routes: NavRoute[]; index?: number };

const KNOWN = new Set<string>(Object.values(ROUTE));

/** The routes of the navigator that holds our screens (the router may wrap it). */
function ourRoutes(state: NavState | undefined): NavRoute[] {
  let s = state;
  for (let depth = 0; s && depth < 4; depth++) {
    if (s.routes.some((r) => KNOWN.has(r.name))) return s.routes;
    s = s.routes[s.index ?? s.routes.length - 1]?.state;
  }
  return [];
}

function readStack(state: NavState | undefined): StackItem[] {
  const out: StackItem[] = [];
  for (const r of ourRoutes(state)) {
    const entry = entryFromRoute(r.name, r.params as Record<string, string>);
    if (entry) out.push({ key: r.name === ROUTE.home ? dockKey(entry) : r.key, entry });
  }
  return out;
}

/** A page is waited for no longer than this; then it comes in and is filled as soon as it can be. */
const COME_MOST_MS = 700;
const FAULT = /^(engine_|data_(denied|rejected|limit)$)/;
/** Tells her that her code failed, once per version (design_isolated_engine §5.4). */
function tellHer(room: string, detail: string, told: Set<string>) {
  try {
    const { version, document } = roomHistory.head(room);
    const key = `${room}@${version}`;
    if (told.has(key) || !isHerScript(room, document.script)) return;
    told.add(key);
    mindFor(currentCharacter(), () => getI18nState().locale.tag).perceive({ kind: 'room-fault', room, version, detail: detail.slice(0, 300), at: appClock.iso() });
  } catch {
    // The history cannot be read; the room's own problem says so.
  }
}

export function ShellProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const t = useT();
  const navState = useRootNavigationState() as unknown as NavState | undefined;
  const stack = useMemo(() => readStack(navState), [navState]);
  const stackRef = useRef(stack);
  const [way] = useState(() => stackAhead());
  const topKey = stack[stack.length - 1]?.key;
  const { top: safeTop, bottom: safeBottom } = useSafeAreaInsets();
  const { scale } = useWindowDimensions();
  const getInitialChrome = useCallback((entry: Entry) => {
    if (entry.kind !== 'room' || entry.sheet) return;
    if (!roomUsesBlocks(entry.room)) return;
    return coveredBlocks(safeTop, safeBottom, stack.length === 1 && isBase(WORLD, entry), 0, blockPt(scale));
  }, [safeTop, safeBottom, scale, stack.length]);

  const [body] = useState(() => new RoomBodies((room) => ROOMS[room]?.body ?? DEFAULT_BODY));
  const [headerHeight, setHeaderHeight] = useState(0);
  const character = useSyncExternalStore(subscribeCharacter, currentCharacter, currentCharacter);
  useEffect(() => void loadCharacter(), []);
  const localeTag = useLocale().tag;
  const herName = character.name[localeTag.startsWith('zh') ? 'zh-Hans' : 'en'];
  const conversation = useMemo(() => {
    const locale = () => getI18nState().locale.tag;
    return createMindConversation({
      mind: mindFor(character, locale),
      pacing: () => (DEMO ? demoPacing(pacingFor(character, locale())) : pacingFor(character, locale())),
      newId: newMessageId,
      notifications: { onOffer: onNotificationOffer, allow: allowNotifications },
    });
  }, [character]);
  useEffect(() => () => conversation.dispose(), [conversation]);
  // In the background nothing is on time (Android stops timers): what she had yet to send is there on return.
  useEffect(() => {
    let since: number | null = null;
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        since = Date.now();
        leaving();
      } else if (state === 'active' && since !== null) {
        conversation.catchUp(Date.now() - since);
        since = null;
      }
    });
    return () => sub.remove();
  }, [conversation]);
  // A tapped notification's wake goes before the others that opening fires, so this comes first.
  const [taps, setTaps] = useState(0);
  useEffect(() => notifications.onTap(({ id }) => {
    notificationTapped(id);
    setTaps((n) => n + 1);
  }), []);
  useEffect(() => void clearOldDemoKeys(), []);
  // The demo plays with the character it was recorded with (design_agent §4.10).
  useEffect(() => {
    if (!DEMO) return;
    const follow = () => {
      const id = demoCharacter();
      if (id) void chooseCharacter(id as Parameters<typeof chooseCharacter>[0]);
    };
    follow();
    return subscribeDemo(follow);
  }, []);
  useEffect(() => followNotificationSettings(() => getI18nState().locale.tag), []);
  // Titles carry her name in the UI language.
  useEffect(() => void syncNotifications(localeTag), [localeTag, character]);
  useEffect(() => {
    const opened = (kind: 'app-opened' | 'called-over') => {
      mindFor(character, () => getI18nState().locale.tag).perceive({ kind, at: appClock.iso() });
      if (!DEMO) void backups.periodic();
    };
    opened(takeCalledOver() ? 'called-over' : 'app-opened');
    // Coming back from the background is opening it again (design_agent §4.11).
    let away = false;
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background') away = true;
      if (state === 'active' && away) {
        away = false;
        opened('app-opened');
      }
    });
    return () => sub.remove();
  }, [character]);
  // What she is told about her body and her work in rooms (design_agent §4.1).
  useEffect(() => {
    const mind = mindFor(character, () => getI18nState().locale.tag);
    const at = () => appClock.iso();
    const offBody = body.onEvent((event) => mind.perceive({ kind: 'body', event, at: at() }));
    const offRooms = roomHistory.onChange((room, entry) => {
      if (entry.actor === 'user' && entry.affectsHers) mind.perceive({ kind: 'room-changed', room, entry, at: at() });
    });
    const changed = ({ type, id }: { type: TypeName; id: string }) => mind.perceive({ kind: 'record-changed', type, id, by: 'user', at: at() });
    deviceStore.recordListeners.add(changed);
    return () => {
      offBody();
      offRooms();
      deviceStore.recordListeners.delete(changed);
    };
  }, [character, body]);
  // Music plays on across rooms; it stops when its score changes or its room is removed (design_music §4.6).
  useEffect(() => {
    loadMusicSwitch().catch(() => undefined);
    const offChange = roomHistory.onChange((room) => scoreChanged(room, roomHistory.existingHead(room)?.document.scores));
    const offRooms = roomHistory.onRooms(() => {
      const room = musicState().room;
      if (room !== undefined && !Object.hasOwn(ROOM_PACKAGES, room) && !roomHistory.herRooms().some((r) => r.room === room)) stopMusic(room);
    });
    return () => {
      offChange();
      offRooms();
    };
  }, []);
  const topEntry = stack[stack.length - 1]?.entry;
  useEffect(() => {
    const page = topEntry?.kind === 'room' ? pageOf(WORLD, topEntry) : undefined;
    const place = topEntry?.kind === 'chat' ? 'the chat' : topEntry?.kind === 'screen' ? `the ${topEntry.name} screen` : undefined;
    setPresence({ body, place, ...(topEntry?.kind === 'room' && page && { here: { room: topEntry.room, page, params: topEntry.params ?? {} } }) });
  }, [topEntry, body]);
  useEffect(() => watchRun(), []);
  const where = topEntry ? placeOf(topEntry) + (topEntry.kind === 'room' && topEntry.sheet ? ' (sheet)' : '') : null;
  useEffect(() => { if (where) step(where); }, [where]);
  const openRoom = topEntry?.kind === 'room' ? topEntry.room : null;
  useEffect(() => {
    // The speed test walks through the rooms by itself; the user opened none of them.
    if (openRoom && !standardRunning()) mindFor(character, () => getI18nState().locale.tag).perceive({ kind: 'room-opened', room: openRoom, at: appClock.iso() });
  }, [openRoom, character]);
  // The dialog and the ducking belong to the page they started on, so they end when it changes.
  const [dialogFor, setDialogFor] = useState<string | null>(null);
  const [scrollingFor, setScrollingFor] = useState<string | null>(null);
  const [keyboardUp, setKeyboardUp] = useState(false);
  const [scrollTopToken, setScrollTopToken] = useState(0);
  const [problems, setProblems] = useState<LoggedProblem[]>([]);
  const dialogOpen = dialogFor !== null && dialogFor === topKey;
  const unread = useUnread(conversation, character.id, dialogOpen || topEntry?.kind === 'chat');
  const [dialogHistory] = useState(() => createDialogHistory(() => setDialogFor(null)));
  useEffect(() => dialogHistory.attach(), [dialogHistory]);
  const [scrollMemory] = useState(() => new Map<string, number>());
  const [catalogReady, setCatalogReady] = useState(false);
  useEffect(() => {
    let mounted = true;
    // A failed read is retried by the connection, which owns suspension and Retry.
    prepareRoomCatalog().then(loadRegistry).catch(() => {}).finally(() => { if (mounted) setCatalogReady(true); });
    return () => { mounted = false; };
  }, []);

  /** A room that had to start afresh (data layer §5.3), until the user has read it. */
  const [afresh, setAfresh] = useState(false);
  const [told] = useState(() => new Set<string>());
  const log = useCallback((room: string, problem: Problem) => {
    if (problem.code === 'state_set_aside') setAfresh(true);
    else if (FAULT.test(problem.code)) tellHer(room, problem.detail, told);
    step(`problem in ${room}: ${problem.code}`);
    if (__DEV__) console.warn(`[room ${room}] ${problem.code}: ${problem.detail}`);
    setProblems((p) => [...p.slice(-49), { room, problem }]);
  }, [told]);

  // ── carrying out decisions ───────────────────────────────────────────────
  /** A page comes in with what is on it: it is made first, if it is not there yet. Nobody waits long for that. */
  const comeIn = useCallback(async (entry: Extract<Entry, { kind: 'room' }>, go: () => void) => {
    const page = pageOf(WORLD, entry), { pages } = link;
    if (!pages || !page || !roomUsesBlocks(entry.room)) return go();
    // A second tap asks for the page that is on its way.
    if (pageComing.get()) return;
    const from = way.ahead();
    pageComing.set(true);
    try {
      await Promise.race([pages.ready({ room: entry.room, page, params: entry.params, sheet: !!entry.sheet }), new Promise((go) => setTimeout(go, COME_MOST_MS))]);
    } catch { /* It is opened as it is. */ }
    // The user has gone somewhere else meanwhile.
    if (sameTop(way.ahead(), from)) go();
    pageComing.set(false);
  }, [way]);
  const execute = useCallback(
    (op: Op) => {
      setDialogFor(null);
      // On the web the dialog's extra history entry goes first, so the router navigates from the page's own entry.
      dialogHistory.closed(() => {
        switch (op.type) {
          case 'push': {
            const { entry } = op, open = () => router.push(hrefFor(entry) as never);
            const push = () => {
              way.push(entry);
              if (entry.kind === 'room' && entry.sheet) open();
              else transitionPage(open, 'push');
            };
            if (entry.kind !== 'screen') speed.leaving(entry.kind === 'room' && entry.sheet ? 'sheet' : 'page', placeOf(entry));
            // A sheet moves by itself; the page below stays.
            if (entry.kind === 'room') void comeIn(entry, push);
            else push();
            return;
          }
          case 'pop':
            if (sheet.close) return sheet.close();
            way.cut(way.ahead().length - 1);
            transitionPage(() => router.back(), 'pop');
            return;
          case 'backTo': {
            const { index, entry } = op, count = way.ahead().length - 1 - index;
            if (count < 1) return;
            way.cut(index + 1);
            transitionPage(() => {
              if (index === 0 && stackRef.current[0]?.key.startsWith('dock:')) router.dismissTo(hrefFor(entry, true) as never);
              else router.dismiss(count);
            }, 'pop');
            return;
          }
          case 'replaceBase': {
            // Her home stays; only the place in front is another one. The camera goes there.
            if (stackRef.current[0]?.key.startsWith('dock:')) {
              // Params go to the page on top, and that may be one that is just leaving.
              if (stackRef.current.length === 1) router.setParams({ at: homeAt(op.entry) } as never);
              else {
                way.cut(1);
                router.dismissTo(hrefFor(op.entry, true) as never);
              }
            } else {
              finishPageTransition();
              router.replace(hrefFor(op.entry, true) as never);
            }
            return;
          }
          case 'scrollTop':
            setScrollTopToken((n) => n + 1);
            return;
          case 'exitApp':
            if (Platform.OS === 'android') BackHandler.exitApp();
            return;
          case 'none':
            return;
        }
      });
    },
    [dialogHistory, router, comeIn, way],
  );
  // Leaving the demo for the user's own key opens the settings (design_agent §4.10).
  useEffect(() => {
    if (!OPEN_KEY_FIELD) return;
    // After the first render, once the router stands.
    const timer = setTimeout(() => execute({ type: 'push', entry: { kind: 'screen', name: 'settings' } }), 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const apply = useCallback(
    (room: string, d: Decision, what: string) => {
      if (d.ok) execute(d.op);
      else log(room, { code: 'nav_refused', detail: `${what}: ${d.reason}` });
    },
    [execute, log],
  );

  // ── rooms (§4.4, §5.3) ───────────────────────────────────────────────────
  const [host] = useState(() => new RoomHost(logic, WORLD, (room, p) => log(room, p)));
  const hostVersion = useSyncExternalStore(host.subscribe, host.getVersion);
  /** Dock rooms the user has been to this session. Each has one page there, in front or not. */
  const [opened, setOpened] = useState<readonly string[]>([]);
  const openDock = useCallback((room: string) => setOpened((old) => (old.includes(room) ? old : [...old, room])), []);
  const openedRef = useRef(opened);
  const hosted = useCallback(() => {
    const docked = openedRef.current.filter((room) => WORLD.dock.includes(room)).map((room): StackItem => {
      const entry = roomRoot(room);
      return { key: dockKey(entry), entry };
    });
    return [...docked, ...stackRef.current.filter((x) => !docked.some((d) => d.key === x.key))];
  }, []);
  const leaveGone = useCallback(() => {
    const gone = pageGone(stackRef.current.map((x) => x.entry), WORLD);
    if (gone?.ok) execute(gone.op);
  }, [execute]);
  useEffect(() => onCatalogChange(() => {
    host.sync(hosted(), getInitialChrome);
    leaveGone();
  }), [host, hosted, getInitialChrome, leaveGone]);
  // Her rooms come and go, and the dock changes (navigation §4.2).
  const registry = useRegistry();
  useEffect(() => subscribeRegistry(() => {
    host.sync(hosted(), getInitialChrome);
    leaveGone();
  }), [host, hosted, getInitialChrome, leaveGone]);

  // Before the effects of any page: her home asks at once whether it is in front again.
  useLayoutEffect(() => {
    stackRef.current = stack;
    way.arrive(stack);
  }, [stack, way]);
  useEffect(() => {
    openedRef.current = opened;
    speed.open(stack.map((x) => placeOf(x.entry)));
    if (catalogReady) {
      host.sync(hosted(), getInitialChrome);
      leaveGone();
    }
  }, [stack, opened, host, hosted, catalogReady, getInitialChrome, leaveGone]);

  useEffect(() => () => host.close(), [host]);

  useEffect(() => {
    host.setRequestHandler((room: string, r: NavigateRequest) => {
      if (r.action === 'music') {
        musicCall(room, r);
        return;
      }
      const st = stackRef.current;
      const top = st[st.length - 1];
      const fromIsTop = !!top && top.entry.kind === 'room' && top.entry.room === room && host.instance(top.key) === r.from;
      apply(
        room,
        scriptRequest(
          // Its code may ask for the next thing before the last one is done.
          way.ahead().map((x) => x.entry),
          WORLD,
          room,
          r,
          fromIsTop,
        ),
        r.action,
      );
    });
  }, [apply, host, way]);

  // ── launch (§5.1): external targets open above Today ────────────────────
  const launched = useRef(false);
  useEffect(() => {
    if (!catalogReady || launched.current || !stack.length) return;
    launched.current = true;
    if (stack.length !== 1) return;
    const first = stack[0].entry;
    if (stack[0].key.startsWith('dock:') && (first.kind === 'chat' || WORLD.dock.includes((first as Extract<Entry, { kind: 'room' }>).room))) return;
    const [home, target] = coldStart(WORLD, stack[0].entry);
    // The router accepts navigation only after its first render has finished.
    setTimeout(() => {
      router.replace(hrefFor(home, true) as never);
      if (target) router.push(hrefFor(target) as never);
    }, 0);
  }, [stack, router, catalogReady]);

  // ── a tapped notification opens Chat, above Today on a cold start (§5.1) ─
  const handledTaps = useRef(0);
  useEffect(() => {
    if (!catalogReady || !launched.current || !stack.length || handledTaps.current === taps) return;
    handledTaps.current = taps;
    setTimeout(() => apply('', openChat(stackRef.current.map((x) => x.entry)), 'notification'), 0);
  }, [taps, stack, catalogReady, apply]);

  // ── Android back (§5.2): the dialog first, then the stack rules at a base ─
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (dialogOpen) {
        setDialogFor(null);
        return true;
      }
      const st = stackRef.current;
      if (st.length !== 1) return false; // the native stack pops
      const d = systemBack(
        st.map((x) => x.entry),
        WORLD,
      );
      if (d.ok && d.op.type === 'replaceBase') {
        execute(d.op);
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [dialogOpen, execute]);

  useEffect(() => {
    const a = Keyboard.addListener('keyboardDidShow', () => setKeyboardUp(true));
    const b = Keyboard.addListener('keyboardDidHide', () => setKeyboardUp(false));
    return () => {
      a.remove();
      b.remove();
    };
  }, []);

  const value = useMemo<ShellValue>(() => {
    const entries: Entry[] = stack.map((x) => x.entry);
    return {
      stack,
      top: stack[stack.length - 1],
      body, headerHeight, setHeaderHeight,
      // The dock may change under the same stack.
      onBase: registry >= 0 && stack.length === 1 && isBase(WORLD, stack[0].entry),
      baseKey: registry >= 0 && stack[0] && isBase(WORLD, stack[0].entry) ? stack[0].key : undefined,
      ready: catalogReady, openDock, report: log,
      sessionFor: (room) => (hostVersion >= 0 ? host.session(room) : null),
      instanceFor: (key) => host.instance(key),
      dockTap: (target) => apply(target, dockTap(entries, WORLD, target), 'dock'),
      cameTo: (target) => {
        // With a page on its way this would become that page's.
        if (stackRef.current.length !== 1 || way.moving() || (target !== 'chat' && !WORLD.rooms[target])) return false;
        execute({ type: 'replaceBase', entry: target === 'chat' ? { kind: 'chat' } : roomRoot(target) });
        return true;
      },
      back: () => {
        if (entries.length > 1) execute({ type: 'pop' });
        else apply('', systemBack(entries, WORLD), 'back');
      },
      openProfile: () => execute({ type: 'push', entry: { kind: 'screen', name: 'profile' } }),
      openRooms: () => execute({ type: 'push', entry: { kind: 'screen', name: 'rooms' } }),
      openDiary: () => execute({ type: 'push', entry: { kind: 'screen', name: 'diary' } }),
      openRoom: (room) => apply(room, wayToRoom(entries, WORLD, room), 'rooms'),
      openSettings: () => {
        setDialogFor(null);
        execute({ type: 'push', entry: { kind: 'screen', name: 'settings' } });
      },
      openChat: () => apply('', openChat(entries), 'chat'),
      dialogOpen,
      unread,
      showDialog: () => {
        setDialogFor(topKey ?? null);
        dialogHistory.opened();
      },
      hideDialog: () => {
        setDialogFor(null);
        dialogHistory.closed();
      },
      conversation,
      herName,
      text: (x) => ('text' in x ? x.text : t(x.key, x.vars === 'herName' ? { name: herName } : undefined)),
      scrolling: scrollingFor !== null && scrollingFor === topKey,
      setScrolling: (key, active) => setScrollingFor((cur) => (active ? key : cur === key ? null : cur)),
      keyboardUp,
      scrollTopToken,
      rememberScroll: (room, y) => {
        scrollMemory.set(room, y);
      },
      rememberedScroll: (room) => scrollMemory.get(room) ?? 0,
      problems,
    };
  }, [stack, body, headerHeight, host, hostVersion, apply, execute, dialogOpen, unread, dialogHistory, topKey, conversation, herName, t, scrollingFor, keyboardUp, scrollTopToken, scrollMemory, problems, registry, catalogReady, openDock, log, way]);

  return <ShellContext.Provider value={value}>
    {children}
    {afresh ? <AfreshNotice onRead={() => setAfresh(false)} /> : null}
  </ShellContext.Provider>;
}

/** A call on her room's music socket, after its turn committed (design_music §4.6). */
function musicCall(room: string, r: NavigateRequest) {
  const call = r.music;
  if (!call) return;
  if (call.do === 'stop') {
    stopMusic(room);
    return;
  }
  const text = roomHistory.existingHead(room)?.document.scores?.[call.name];
  if (text === undefined) return;
  if (call.do === 'play') playMusic(room, call.name, text, !!call.loop).catch(() => undefined);
  else showScore(room, call.name);
}
