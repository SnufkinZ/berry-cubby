import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { deviceStore } from '../data/sqlite';
import { Button, Card, Input, Text } from '../design/components';
import { space } from '../design/tokens';
import { hashObject } from '../history/objects';
import type { Actor } from '../history/types';
import { useT } from '../i18n';
import { ROOM_PACKAGES } from '../shell/config';
import { roomHistory as h, roomSource } from '../shell/roomHistory';
import { runHistoryChecks } from './historyChecks';
import type { TreeNode } from '../template/ast';

function findNode(tree: TreeNode, id: string): TreeNode | undefined {
  if (tree.id === id) return tree;
  for (const child of tree.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
}

export function HistoryPanel() {
  const t = useT(),
    router = useRouter();
  const [room, setRoom] = useState<'today' | 'me'>('today');
  const [ready, setReady] = useState(''),
    [, refresh] = useState(0);
  const [actor, setActor] = useState<Actor>('user'),
    [target, setTarget] = useState(''),
    [to, setTo] = useState('1');
  const [name, setName] = useState('calm'),
    [message, setMessage] = useState(''),
    [running, setRunning] = useState(false);
  const [visibleEntries, setVisibleEntries] = useState(12);
  useEffect(() => {
    let live = true;
    const off = h.onChange((id) => {
      if (live && id === room) refresh((n) => n + 1);
    });
    Promise.resolve(deviceStore.prepare?.())
      .then(() => {
        if (!live) return;
        const pkg = roomSource.resolve(ROOM_PACKAGES[room]);
        setTarget(pkg.pages[0].tree.children?.[0].id ?? pkg.pages[0].tree.id);
        setReady(room);
        setVisibleEntries(12);
        setMessage('');
      })
      .catch((e) => {
        if (live) setMessage(String(e));
      });
    return () => {
      live = false;
      off();
    };
  }, [room]);
  const view = ready === room;
  const entries = view ? h.history(room) : [],
    layouts = view ? h.layouts(room) : [];
  const head = entries.at(-1)?.version ?? 0;
  const undo = view ? h.canUndo(room) : null,
    redo = view ? h.canRedo(room) : null;
  const status = (job: () => unknown) => {
    try {
      setMessage(JSON.stringify(job()) ?? 'OK');
      refresh((n) => n + 1);
    } catch (e) {
      setMessage(String(e));
    }
  };
  const button = (key: string, fn: () => void, selected = false) => (
    <Button key={key} size="small" tone={selected ? 'primary' : 'soft'} disabled={running} onPress={fn}>
      {t('history.' + key)}
    </Button>
  );
  const step = { room, actor, base: head, size: 'small' as const };
  const document = view ? h.head(room).document : undefined;
  const stacks = view
    ? deviceStore.read((db) =>
        db.getFirstSync<{ undo: string; redo: string }>('SELECT undo,redo FROM rooms WHERE room=?', room),
      )
    : null;
  const selected = document?.pages.map((p) => findNode(p.tree, target)).find(Boolean);
  function startTypingTest() {
    const today = roomSource.resolve(ROOM_PACKAGES.today);
    const id = h.requestId(),
      skin = 'u.' + id + '.1';
    const added = h.change({
      room: today.id,
      base: h.head(today.id).version,
      actor: 'user',
      size: 'small',
      reason: 'Typing test skin',
      patch: {
        id,
        ops: [
          {
            op: 'art.put',
            name: skin,
            art: { grain: 'block', base: [{ w: 1, h: 1, legend: { p: 'paint:ink' }, rows: ['p'] }] },
          },
        ],
      },
    });
    if (!added.ok) throw Error(added.reason);
    router.push({
      pathname: '/room/[roomId]/sheet/[page]',
      params: { roomId: 'today', page: 'add', _historyTest: '1', _historySkin: skin },
    });
  }
  const checks = async () => {
    setRunning(true);
    setMessage('');
    try {
      await runHistoryChecks((line) => setMessage((prev) => [prev, line].filter(Boolean).join(' · ')));
      setMessage((prev) => prev + ' · CHECKS COMPLETE');
    } catch (e) {
      setMessage((prev) => prev + ' · CHECKS FAILED · ' + String(e));
    } finally {
      setRunning(false);
    }
  };
  return (
    <Card>
      <Text role="headline">{t('history.title')}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s }}>
        {button('today', () => setRoom('today'), room === 'today')}
        {button('home', () => setRoom('me'), room === 'me')}
      </View>
      {view && (
        <>
          <Text>{t('history.head', { head, undo: undo ?? '–', redo: redo ?? '–' })}</Text>
          <View style={{ flexDirection: 'row', gap: space.s }}>
            {button('user', () => setActor('user'), actor === 'user')}
            {button('her', () => setActor('her'), actor === 'her')}
          </View>
          <Input label={t('history.node')} value={target} onChangeText={setTarget} />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s }}>
            {button('apply', () =>
              status(() =>
                h.change({
                  ...step,
                  patch: {
                    id: h.requestId(),
                    ops: [
                      {
                        op: 'set',
                        node: target,
                        props: { color: selected?.props?.color === 'sky' ? 'lavender' : 'sky' },
                      },
                    ],
                  },
                  reason: 'Development sample',
                }),
              ),
            )}
            {button('undo', () =>
              status(() => h.undo({ ...step, expect: undo ?? 0, request: h.requestId() })),
            )}
            {button('redo', () =>
              status(() => h.redo({ ...step, expect: redo ?? 0, request: h.requestId() })),
            )}
            {button('pin', () => status(() => h.pin({ room, node: target, pinned: true })))}
            {button('unpin', () => status(() => h.pin({ room, node: target, pinned: false })))}
          </View>
          <Text role="label">{t('history.provenance')}</Text>
          <Text>{JSON.stringify(h.provenance(room, target))}</Text>
          <Input label={t('history.version')} value={to} onChangeText={setTo} />
          {button('restore', () =>
            status(() => h.restore({ room, request: h.requestId(), to: { version: Number(to) } })),
          )}
          <Input label={t('history.name')} value={name} onChangeText={setName} />
          {button('save', () => status(() => h.saveLayout({ room, name })))}
          {layouts.map((l) => (
            <Button
              key={l.id}
              size="small"
              onPress={() => status(() => h.restore({ room, request: h.requestId(), to: { layout: l.id } }))}
            >
              {t('history.layout', { name: l.name, n: l.version })}
            </Button>
          ))}
          <Text role="label">{t('history.entries')}</Text>
          {entries
            .slice(-visibleEntries)
            .reverse()
            .map((e) => (
              <Text key={e.version} role="caption">
                {'v' +
                  e.version +
                  ' · ' +
                  e.actor +
                  ' · ' +
                  e.kind +
                  ' · ' +
                  (e.reason ?? e.source ?? e.time)}
              </Text>
            ))}
          {entries.length > visibleEntries && button('earlier', () => setVisibleEntries((n) => n + 12))}
          <Text role="caption">{'Document SHA-256 ' + hashObject(document)}</Text>
          <Text role="caption">{'SHA-256 ' + hashObject({ head, document, entries, layouts, stacks })}</Text>
          {button('typing', () => status(startTypingTest))}
          {button('checks', () => void checks())}
        </>
      )}
      {!!message && <Text role="caption">{message}</Text>}
    </Card>
  );
}
