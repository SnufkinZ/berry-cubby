/**
 * Stack entries ↔ routes (docs/ui/design_navigation.md §4.1). Route params
 * arrive from URLs as strings; keys starting with `_` are the platform's
 * (`_go` marks a cross-room jump, which starts a new visit).
 */
import type { Params } from '../protocol/index.ts';
import type { Entry } from './navigation';

export const ROUTE = {
  root: 'room/[roomId]/index',
  page: 'room/[roomId]/[page]',
  sheet: 'room/[roomId]/sheet/[page]',
  chat: 'chat',
  profile: 'profile',
  settings: 'settings',
  dev: 'dev',
} as const;

type RawParams = Record<string, string | string[] | undefined> | undefined;

function pageParams(raw: RawParams): Params {
  const out: Params = {};
  for (const [k, v] of Object.entries(raw ?? {})) {
    if (k === 'roomId' || k === 'page' || k.startsWith('_') || typeof v !== 'string') continue;
    out[k] = v;
  }
  return out;
}

/** The stack entry a route shows, or null for routes outside the stack model (e.g. the launch redirect). */
export function entryFromRoute(name: string, raw: RawParams): Entry | null {
  const room = typeof raw?.roomId === 'string' ? raw.roomId : '';
  const page = typeof raw?.page === 'string' ? raw.page : '';
  const go = raw?._go === '1';
  switch (name) {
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
    case ROUTE.dev:
      return { kind: 'screen', name };
    default:
      return null;
  }
}

export interface Href {
  pathname: string;
  params?: Record<string, string>;
}

const strings = (p: Params) => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, String(v)]));

export function hrefFor(e: Entry): Href {
  if (e.kind === 'chat') return { pathname: '/chat' };
  if (e.kind === 'screen') return { pathname: `/${e.name}` };
  const params = { roomId: e.room, ...strings(e.params), ...(e.visitStart ? { _go: '1' } : {}) };
  if (e.sheet) return { pathname: '/room/[roomId]/sheet/[page]', params: { ...params, page: e.page ?? '' } };
  if (e.page === null) return { pathname: '/room/[roomId]', params };
  return { pathname: '/room/[roomId]/[page]', params: { ...params, page: e.page } };
}
