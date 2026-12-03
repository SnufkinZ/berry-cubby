import { WARM_CABIN } from '../../blocks/packs/warmCabin';
import { DataStore } from '../../data/store';
import { testDatabase } from '../../data/__tests__/nodeSqlite';
import { createEngine } from '../../engine/host/layer';
import { wasmCore } from '../../engine/__tests__/wasmCore';
import { RoomHistory } from '../../history/RoomHistory';
import { openBlueprint, packageFromDocument } from '../../history/packages';
import type { Segment } from '../../protocol';
import type { Row } from '../../protocol/persistence';
import { rooms } from '../../rooms/generated';
import { createHerView, fit, VIEW_CAP } from '../herView';
import type { LabelContext, LabelProbe, Measurer } from '../measure';
import { RenderCache } from '../renderCache';
import { createTrialRender, variantFor, type Render } from '../trialRender';

/** Deterministic text metrics: 0.5em per character, 1.25em lines, wrapped at the width. */
function fakeMeasurer(column = 390): Measurer & { batches: number } {
  const ctx: LabelContext = {
    pack: WARM_CABIN, language: 'en-US', script: 'Latn', rtl: false, zoom: 1, density: 2, fontScale: 1, column, safe: { top: 0, bottom: 0 },
    format: v => (v == null ? '' : typeof v === 'string' ? v : v.map((s: Segment) => (typeof s === 'string' ? s
      : s.kind === 't' ? s.key : s.kind === 'number' ? String(s.value) : '?')).join('')),
  };
  const m = {
    batches: 0,
    context: () => ctx,
    async measure(probes: readonly LabelProbe[]) {
      m.batches++;
      return probes.map(({ label, maxWidth, fontScale }) => {
        const size = (label.size ?? 16) * (fontScale ?? 1);
        const full = Math.max(1, label.text.length) * size * 0.5;
        const lines = Math.max(1, Math.ceil(full / maxWidth));
        return { width: Math.min(full, maxWidth), height: Math.min(lines, label.maxLines ?? lines) * size * 1.25 };
      });
    },
  };
  return m;
}

function world() {
  const wasm = wasmCore(), db = testDatabase();
  const store = new DataStore(() => db.connection);
  const history = new RoomHistory(store);
  const engine = createEngine(wasm.core, {}, undefined, store);
  const m = fakeMeasurer();
  const trial = createTrialRender({ expand: r => engine.expand(r), measurer: async () => m, readArt: h => history.readArt(h) });
  const cache = new RenderCache();
  let renders = 0;
  const view = createHerView({
    head: room => history.head(room),
    history: room => history.history(room),
    provenance: (room, node) => history.provenance(room, node),
    pins: room => history.pins(room),
    render: ({ room, page, version, document }) => {
      const variant = variantFor('current', m.context());
      const instance = { page, params: {} };
      return cache.through({ room, version, instance, variant }, () => store.revisionKey(room), () => {
        renders++;
        return trial.render({ room, instance, document, variant });
      });
    },
    records: (room, document, type) => {
      const r = store.query(packageFromDocument(room, document), { type, limit: 5 });
      return r && 'items' in r ? r as { total: number; items: Row[] } : { total: 0, items: [] };
    },
    body: () => 'today, by the window',
  });
  for (const id of ['today', 'me'] as const) openBlueprint(history, rooms[id], id !== 'me');
  return { wasm, store, history, trial, view, m, renders: () => renders };
}

function addTask(store: DataStore, title: string, n: number) {
  const writer = { id: 'writer', hash: 'writer', data: { read: [], write: ['task' as const] } };
  store.commit(writer, { state: { n }, dates: [], random: 0 }, n > 1 ? { state: { n: n - 1 }, dates: [], random: 0 } : undefined,
    [{ op: 'insert', type: 'task', id: `w${n}-1`, fields: { title, done: false } }], '2026-12-01T09:00:00.000Z', `w${n}`, true);
}

describe('her view of the bundled rooms', () => {
  let w: ReturnType<typeof world>;
  beforeAll(() => { w = world(); });
  afterAll(() => w.wasm.close());

  it.each(['today', 'me'])('%s: units, map, relations and blocks', async room => {
    const text = await w.view.view({ room, parts: ['units', 'map', 'relations'] });
    expect(new TextEncoder().encode(text).length).toBeLessThanOrEqual(VIEW_CAP);
    expect(text.startsWith(`room:${room} page:main version:1 her:today, by the window`)).toBe(true);
    expect(text).not.toContain('cut at');
    expect(text).toMatchSnapshot();
    const region = await w.view.view({ room, parts: ['blocks'], region: { x: 0, y: 0, w: 40, h: 30 } });
    expect(region).toMatchSnapshot();
  });

  it('reads a named sub-page and a node\'s raw layers', async () => {
    const page = await w.view.view({ room: 'today', page: 'add', parts: ['units'] });
    expect(page).toContain('page:add');
    expect(page).toMatch(/draft {2}input/);
    const art = await w.view.view({ room: 'today', parts: ['blocks'], node: 'task-flow' });
    expect(art).toContain('task-flow has no art of its own');
    const doc = w.history.head('today').document;
    const [name, sheet] = Object.entries(doc.arts).map(([n, a]) => [n, a.base[0]] as const)[0];
    const withArt = (function find(n: { id: string; props?: Record<string, unknown>; children?: unknown[] }): string | undefined {
      if (n.props?.art === name || n.props?.skin === name) return n.id;
      for (const c of (n.children ?? []) as typeof n[]) { const f = find(c); if (f) return f; }
    })(doc.pages[0].tree);
    if (withArt) {
      const raw = await w.view.view({ room: 'today', parts: ['blocks'], node: withArt });
      expect(raw).toContain(`art "${name}"`);
      expect(raw).toContain(sheet.rows[0]);
    }
  });

  it('shows the data and the history', async () => {
    addTask(w.store, 'Report due Friday', 1);
    const text = await w.view.view({ room: 'today', parts: ['data', 'history'] });
    expect(text).toContain('task: 1');
    expect(text).toContain('"Report due Friday" (done=false)');
    expect(text).toContain('v1 system create');
  });

  it('reports a page or node that does not exist', async () => {
    await expect(w.view.view({ room: 'today', page: 'nope', parts: ['units'] })).rejects.toThrow('No page "nope"');
    await expect(w.view.view({ room: 'today', parts: ['blocks'], node: 'nope' })).rejects.toThrow('No node "nope"');
  });
});

it('a task updated on the same head shows in the next view at once', async () => {
  const w = world();
  try {
    const items = async () => (await w.view.view({ room: 'today', parts: ['units'] })).match(/of=tasks .*\((\d+) items?\)/)?.[1];
    expect(await items()).toBe('0');
    expect(await items()).toBe('0');
    expect(w.renders()).toBe(1);
    addTask(w.store, 'Buy milk', 1);
    expect(await items()).toBe('1');
    expect(w.renders()).toBe(2);
    const relations = await w.view.view({ room: 'today', parts: ['relations'] });
    expect(relations).toContain('grows with tasks (1 items now)');
  } finally {
    w.wasm.close();
  }
});

it('lays the narrow variant out at column 320 and text scale 2', async () => {
  const w = world();
  try {
    const { document } = w.history.head('today');
    const ctx = w.m.context();
    const at = (name: 'current' | 'narrow') => w.trial.render({ room: 'today', instance: { page: 'main', params: {} }, document, variant: variantFor(name, ctx) });
    const [current, narrow]: Render[] = [await at('current'), await at('narrow')];
    expect(narrow.variant).toMatchObject({ column: 320, textScale: 2 });
    expect(narrow.boxes[0].w).toBeLessThan(current.boxes[0].w);
    const title = [...current.labels].find(([, l]) => l.size && l.text === 'rooms.today.focus_title')![0];
    const box = (r: Render) => r.boxes.find(b => b.id === title)!;
    expect(box(narrow).h).toBeGreaterThanOrEqual(box(current).h);
    expect(current.problems).toEqual([]);
    // Every label was measured in one batch per pass, not one at a time.
    expect(w.m.batches).toBeLessThanOrEqual(6);
  } finally {
    w.wasm.close();
  }
});

it('cuts later parts whole and says which', () => {
  const big = 'x'.repeat(3000);
  const text = fit('room:r page:main version:1', [{ part: 'units', text: big }, { part: 'map', text: big }, { part: 'data', text: 'd' }]);
  expect(text).toContain('[units]');
  expect(text).not.toContain('[map]');
  expect(text).toContain('cut at 4096 bytes: map, data');
});
