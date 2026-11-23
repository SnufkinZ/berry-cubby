import type { LogicLayer, LogicMessage, RenderMessage, RenderNode } from '../../protocol';
import { NodeStore } from '../../render/store';

/** Drives the public connection exactly as a renderer would. Record one wire result per click. */
export async function playFlashcards(layer: LogicLayer) {
  const connection = layer.open({ id: 'flashcards' });
  const transcript: LogicMessage[] = [];
  const nodes = new Map<string, RenderNode>();
  const store = new NodeStore();
  let receive: ((message: LogicMessage) => void) | undefined;
  const unsubscribe = connection.subscribe(message => {
    transcript.push(message);
    if (message.type === 'snapshot') {
      expect(store.applySnapshot(message)).toEqual({ ok: true });
      nodes.clear();
      for (const node of message.nodes) nodes.set(node.id, node);
    } else if (message.type === 'patch') {
      expect(store.applyPatch(message)).toEqual({ ok: true });
      for (const id of message.remove) nodes.delete(id);
      for (const node of message.upsert) nodes.set(node.id, node);
    }
    receive?.(message);
  });
  async function turn(msg: RenderMessage) {
    const next = new Promise<LogicMessage>(resolve => { receive = resolve; });
    connection.send(msg);
    const message = await next;
    receive = undefined;
    expect(message.type).toBe(msg.type === 'pages' || msg.type === 'resync' ? 'snapshot' : 'patch');
  }
  function view() {
    const visible: RenderNode[] = [];
    function visit(id: string) {
      const node = nodes.get(id)!;
      visible.push(node);
      node.children?.forEach(visit);
    }
    visit(store.getRoot('p1')!);
    return visible;
  }
  function button(name: string) {
    return view().find(node => node.type === 'button' && node.text?.some(
      part => typeof part === 'object' && part.kind === 't' && part.key === 'rooms.flash.' + name));
  }
  function face(word: string, done: number, max: number, showingAnswer = false) {
    expect(view().find(node => node.props.role === 'display')?.text).toEqual([word]);
    expect(view().find(node => node.type === 'progress')?.props).toMatchObject({ value: done, max });
    expect(!!button('got')).toBe(showingAnswer);
    expect(!!button('forgot')).toBe(showingAnswer);
  }
  function click(node: string) {
    expect(view().find(n => n.id === node)?.events).toContain('click');
    return turn({ type: 'event', node, event: 'click' });
  }
  const cards = [
    ['serendipity', 'finding something good by chance'],
    ['meticulous', 'very careful about small details'],
    ['resilient', 'able to recover quickly'],
    ['candid', 'honest and direct'],
  ];
  try {
    await turn({ type: 'pages', open: [{ instance: 'p1', page: 'main', params: {} }] });
    for (const [index, [front, back]] of cards.entries()) {
      face(front, index, 4);
      await click('p1/card');
      face(back, index, 4, true);
      if (index === 0) {
        await click('p1/card');
        face(front, index, 4);
        await click('p1/card');
      }
      if (index === 1) {
        await turn({ type: 'resync' });
        face(back, index, 4, true);
      }
      await click(button(index % 2 ? 'forgot' : 'got')!.id);
    }
    expect(nodes.has('p1/card')).toBe(false);
    const finished = view().flatMap(node => node.text ?? []).find(part =>
      typeof part === 'object' && part.kind === 't' && part.key === 'rooms.flash.finished');
    expect(finished).toMatchObject({ vars: { count: { kind: 'number', value: 2 } } });
    await click(button('again')!.id);
    for (const [done, idx] of [1, 3].entries()) {
      face(cards[idx][0], done, 2);
      await click('p1/card');
      face(cards[idx][1], done, 2, true);
      await click(button('got')!.id);
    }
    await click(button('again')!.id);
    await turn({ type: 'resync' });
    face(cards[0][0], 0, 4);
    await click('p1/card');
    await click(button('got')!.id);
    face(cards[1][0], 1, 4);
    return transcript;
  } finally {
    unsubscribe();
    connection.close();
  }
}
