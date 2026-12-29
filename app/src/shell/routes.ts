/**
 * Stack entries ↔ routes (docs/ui/design_navigation.md §4.1). Route params
 * arrive from URLs as strings; keys starting with `_` are the platform's:
 * `_go` marks a cross-room jump (a new visit) and `_t` lists the params that
 * were numbers or booleans (`count:n,done:b`), so their types survive the URL.
 */
import type { Params } from '../protocol/index.ts';
import { HOME_ROOM } from './config';
import type { Entry } from './navigation';

export const ROUTE = {
  /** Her home: the dock rooms and Chat side by side. `at` names the one in front. */
  home: 'index',
  root: 'room/[roomId]/index',
  page: 'room/[roomId]/[page]',
  sheet: 'room/[roomId]/sheet/[page]',
  chat: 'chat',
  profile: 'profile',
  settings: 'settings',
  rooms: 'rooms',
  memory: 'memory',
  prompts: 'prompts',
  folder: 'folder',
  trouble: 'trouble',
  feel: 'feel',
  diary: 'diary',
  dev: 'dev',
} as const;

type RawParams = Record<string, string | string[] | undefined> | undefined;

function pageParams(raw: RawParams): Params {
  const types = new Map<string, string>();
  const t = raw?._t;
  if (typeof t === 'string') {
    for (const pair of t.split(',')) {
      const [k, kind] = pair.split(':');
      if (k && (kind === 'n' || kind === 'b')) {
        try { types.set(decodeURIComponent(k), kind); } catch { /* Ignore malformed URL metadata. */ }
      }
    }
  }
  const out: Params = {};
  for (const [k, v] of Object.entries(raw ?? {})) {
    if (k === 'roomId' || k === 'page' || k.startsWith('_') || typeof v !== 'string') continue;
    const kind = types.get(k);
    if (kind === 'n' && v.trim() !== '' && Number.isFinite(Number(v))) out[k] = Number(v);
    else if (kind === 'b' && (v === 'true' || v === 'false')) out[k] = v === 'true';
    else out[k] = v;
  }
  return out;
}

/** The place in front of her home. */
export function homeEntry(at: unknown): Entry {
  if (at === 'chat') return { kind: 'chat' };
  return { kind: 'room', room: typeof at === 'string' && at ? at : HOME_ROOM, page: null, params: {} };
}
/** The base entry as the route of her home names it. */
export const homeAt = (e: Entry): string => (e.kind === 'chat' ? 'chat' : e.kind === 'room' ? e.room : HOME_ROOM);
/** A dock place is one place for the app session, however often the user comes and goes. */
export const dockKey = (e: Entry): string => `dock:${homeAt(e)}`;

/** The stack entry a route shows, or null for routes outside the stack model (e.g. the launch redirect). */
export function entryFromRoute(name: string, raw: RawParams): Entry | null {
  const room = typeof raw?.roomId === 'string' ? raw.roomId : '';
  const page = typeof raw?.page === 'string' ? raw.page : '';
  const go = raw?._go === '1';
  switch (name) {
    case ROUTE.home:
      return homeEntry(raw?.at);
    case ROUTE.root:
      return { kind: 'room', room, page: null, params: pageParams(raw), ...(go ? { visitStart: true as const } : {}) };
    case ROUTE.page:
      return { kind: 'room', room, page, params: pageParams(raw), ...(go ? { visitStart: true as const } : {}) };
    case ROUTE.sheet:
      return { kind: 'room', room, page, params: pageParams(raw), sheet: true };
    case ROUTE.chat:
      return { kind: 'chat' };
    case ROUTE.profile:
    case ROUTE.settings:
    case ROUTE.rooms:
    case ROUTE.memory:
    case ROUTE.prompts:
    case ROUTE.folder:
    case ROUTE.trouble:
    case ROUTE.feel:
    case ROUTE.diary:
    case ROUTE.dev:
      return { kind: 'screen', name };
    default:
      return null;
  }
}

/** The place an entry shows, whatever its params: what the speed test tells apart. */
export const placeOf = (e: Entry): string => (e.kind === 'room' ? `${e.room}/${e.page ?? ''}` : e.kind === 'chat' ? 'chat' : `screen:${e.name}`);

export interface Href {
  pathname: string;
  params?: Record<string, string>;
}

/** Page params as URL strings, with `_t` naming the ones that were not strings. Reserved names never reach the URL. */
function encode(p: Params): Record<string, string> {
  const out: Record<string, string> = {};
  const types: string[] = [];
  for (const [k, v] of Object.entries(p)) {
    if (k === 'roomId' || k === 'page' || k.startsWith('_')) continue;
    out[k] = String(v);
    if (typeof v === 'number') types.push(`${encodeURIComponent(k)}:n`);
    if (typeof v === 'boolean') types.push(`${encodeURIComponent(k)}:b`);
  }
  if (types.length) out._t = types.join(',');
  return out;
}

/** `base`: as a place of her home, and not above it. */
export function hrefFor(e: Entry, base = false): Href {
  if (base) return { pathname: '/', params: { at: homeAt(e) } };
  if (e.kind === 'chat') return { pathname: '/chat' };
  if (e.kind === 'screen') return { pathname: `/${e.name}` };
  const params = { ...encode(e.params), roomId: e.room, ...(e.visitStart ? { _go: '1' } : {}) };
  if (e.sheet) return { pathname: '/room/[roomId]/sheet/[page]', params: { ...params, page: e.page ?? '' } };
  if (e.page === null) return { pathname: '/room/[roomId]', params };
  return { pathname: '/room/[roomId]/[page]', params: { ...params, page: e.page } };
}
