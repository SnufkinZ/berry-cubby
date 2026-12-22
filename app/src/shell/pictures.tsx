/** Pictures in the chat: choosing them, the row above the input, and what was sent (navigation §4.7). */
import { Image } from 'expo-image';
import { useEffect, useRef, useState } from 'react';
import { Modal, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { picturesOf, seesPictures } from '../agent/appMind';
import { MAX_PICTURES, type PictureData, type PictureRef } from '../agent/pictures/pictures';
import { Button, Text } from '../design/components';
import { Icon } from '../design/icons';
import { useTheme } from '../design/theme';
import { chrome, radius, space, withAlpha } from '../design/tokens';
import { useT } from '../i18n';
import type { Kept } from '../agent/stickers/library';
import { StickerShelf } from './StickerShelf';
import { keepPictures, pickPictures, preparePicture } from './sendPicture';
import { letGo, sweepCopies } from './pictureBytes';
import { useShell } from './ShellProvider';

type Trouble = 'unusable' | 'keep_failed' | 'limit' | 'no_camera';

export interface PictureDrafts {
  drafts: PictureData[];
  /** The choice of where from is open. */
  choosing: boolean;
  busy: boolean;
  trouble: Trouble | null;
  toggle(): void;
  pick(from: 'album' | 'camera'): Promise<void>;
  add(uris: string[]): Promise<void>;
  remove(draft: PictureData): void;
  /** Saves them for sending and empties the row; null when that failed. */
  keep(): Promise<PictureRef[] | null>;
}

export function usePictureDrafts(): PictureDrafts {
  const [drafts, setDrafts] = useState<PictureData[]>([]);
  const [choosing, setChoosing] = useState(false);
  const [working, setWorking] = useState(0);
  const [trouble, setTrouble] = useState<Trouble | null>(null);
  /** What `drafts` shows, and how many more are being made ready: known at once, before the screen follows. */
  const held = useRef<PictureData[]>([]);
  const coming = useRef(0);
  const show = (next: PictureData[]) => {
    held.current = next;
    setDrafts(next);
  };
  const room = () => MAX_PICTURES - held.current.length - coming.current;
  useEffect(sweepCopies, []);
  const during = async <T,>(work: () => Promise<T>): Promise<T> => {
    setTrouble(null);
    setWorking((n) => n + 1);
    try {
      return await work();
    } finally {
      setWorking((n) => n - 1);
    }
  };
  const add = (uris: string[]) => during(async () => {
    const free = Math.max(0, room());
    if (uris.length > free) setTrouble('limit');
    uris.slice(free).forEach(letGo);
    const taken = uris.slice(0, free);
    // Counted at once: the next sticker may come while this one is made ready.
    coming.current += taken.length;
    for (const uri of taken) {
      try {
        const ready = await preparePicture(uri);
        show([...held.current, ready]);
      } catch (error) {
        console.warn('[pictures] not usable', error);
        setTrouble('unusable');
      } finally {
        coming.current--;
      }
    }
  });
  return {
    drafts, choosing, trouble, busy: working > 0, add,
    toggle: () => { setTrouble(null); setChoosing((now) => !now); },
    async pick(from) {
      setChoosing(false);
      // The browser opens its picker only straight from the tap, so nothing waits before it.
      const uris = await pickPictures(from, Math.max(1, room())).catch(() => undefined);
      if (uris === undefined) setTrouble('unusable');
      else if (uris === null) setTrouble('no_camera');
      else if (uris.length) await add(uris);
    },
    remove: (draft) => show(held.current.filter((d) => d !== draft)),
    keep: () => during(async () => {
      try {
        const refs = await keepPictures(drafts);
        show(held.current.filter((d) => !drafts.includes(d)));
        setChoosing(false);
        return refs;
      } catch (error) {
        console.warn('[pictures] not kept', error);
        setTrouble('keep_failed');
        return null;
      }
    }),
  };
}

// Every picture is drawn with `cachePolicy="memory"`: a copy on disk would outlive its deletion.
const THUMB = 64;

/** On a surface of its own: her dialog stands on a dark scrim. */
function Warning({ children }: { children: string }) {
  const s = useTheme().semantic;
  return (
    <View role="status" style={{ alignSelf: 'flex-start', backgroundColor: s['surface-raised'], borderRadius: radius.m, paddingHorizontal: space.m, paddingVertical: space.s }}>
      <Text role="caption" color="danger">{children}</Text>
    </View>
  );
}

/** Above the input: where to take a picture from, and what goes with the next message. */
export function Attachments({ pictures: p, onSticker }: { pictures: PictureDrafts; onSticker: (kept: Kept) => void }) {
  const t = useT();
  const s = useTheme().semantic;
  const { herName } = useShell();
  const [shelf, setShelf] = useState(false);
  if (!p.choosing && !p.drafts.length && !p.trouble && !p.busy) return null;
  const blind = (p.choosing || p.drafts.length > 0) && !seesPictures();
  return (
    <View style={{ gap: space.s }}>
      {blind ? <Warning>{t('shell.picture_blind', { name: herName })}</Warning> : null}
      {p.trouble ? <Warning>{t(`shell.picture_${p.trouble}`, { max: MAX_PICTURES })}</Warning> : null}
      {p.drafts.length || p.busy ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s }}>
          {p.drafts.map((d, i) => (
            <View key={d.url.length + ':' + i}>
              <Image cachePolicy="memory" source={{ uri: d.url }} style={{ width: THUMB, height: THUMB, borderRadius: radius.m, backgroundColor: s['surface-sunken'] }} contentFit="cover" />
              <Pressable role="button" aria-label={t('shell.picture_remove')} onPress={() => p.remove(d)} hitSlop={space.s}
                style={{ position: 'absolute', top: -space.xs, end: -space.xs, width: 24, height: 24, borderRadius: 12, backgroundColor: s['surface-raised'], alignItems: 'center', justifyContent: 'center' }}>
                <Icon name="close" size={14} color={s.ink} />
              </Pressable>
            </View>
          ))}
          {p.busy ? <View style={{ width: THUMB, height: THUMB, borderRadius: radius.m, backgroundColor: s['surface-sunken'] }} /> : null}
        </View>
      ) : null}
      {p.choosing ? (
        <View style={{ flexDirection: 'row', gap: space.s }}>
          <Button size="small" tone="soft" onPress={() => void p.pick('album')}>{t('shell.picture_album')}</Button>
          <Button size="small" tone="soft" onPress={() => void p.pick('camera')}>{t('shell.picture_camera')}</Button>
          <Button size="small" tone="soft" onPress={() => setShelf((now) => !now)}>{t('shell.library')}</Button>
        </View>
      ) : null}
      {p.choosing && shelf ? <StickerShelf onSend={onSticker} /> : null}
    </View>
  );
}

const ONE = 220;
const SOME = 120;

/** `onHold`: a long press, which the picture would otherwise keep from the message around it. */
export function SentPictures({ pictures, onHold }: { pictures: PictureRef[]; onHold?: () => void }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: space.xs }}>
      {pictures.map((p) => <SentPicture key={p.id} picture={p} side={pictures.length > 1 ? SOME : ONE} onOpen={setOpen} onHold={onHold} />)}
      {open ? <Viewer url={open} onClose={() => setOpen(null)} /> : null}
    </View>
  );
}

function SentPicture({ picture, side, onOpen, onHold }: { picture: PictureRef; side: number; onOpen: (url: string) => void; onHold?: () => void }) {
  const t = useT();
  const s = useTheme().semantic;
  /** null: its file is gone. */
  const [url, setUrl] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let mounted = true;
    void picturesOf().read(picture.id).then((data) => mounted && setUrl(data?.url ?? null));
    return () => { mounted = false; };
  }, [picture.id]);
  const scale = side / Math.max(picture.w, picture.h, 1);
  // A small sticker keeps its size; a very long picture stays wide enough to tap.
  const size = side === SOME ? { width: SOME, height: SOME }
    : { width: Math.max(48, picture.w * Math.min(1, scale)), height: Math.max(48, picture.h * Math.min(1, scale)) };
  const frame = { ...size, borderRadius: radius.m, backgroundColor: url ? undefined : s['surface-sunken'] };
  if (url === null) return <View style={{ ...frame, justifyContent: 'center', padding: space.xs }}><Text role="caption" color="muted" align="center">{t('shell.picture_gone')}</Text></View>;
  return (
    <Pressable role="button" aria-label={`${t('shell.picture_sent')}. ${t('shell.picture_open')}`} disabled={!url} onPress={() => url && onOpen(url)} onLongPress={onHold} style={frame}>
      {url ? <Image cachePolicy="memory" source={{ uri: url }} style={{ ...size, borderRadius: radius.m }} contentFit={side === SOME ? 'cover' : 'contain'} /> : null}
    </Pressable>
  );
}

function Viewer({ url, onClose }: { url: string; onClose: () => void }) {
  const t = useT();
  const s = useTheme().semantic;
  const safe = useSafeAreaInsets();
  return (
    <Modal transparent visible animationType="fade" onRequestClose={onClose}>
      <Pressable role="button" aria-label={t('shell.picture_close')} onPress={onClose}
        style={{ flex: 1, backgroundColor: withAlpha(s[chrome.scrim.color], 0.9), paddingTop: safe.top, paddingBottom: safe.bottom }}>
        <Image cachePolicy="memory" source={{ uri: url }} style={{ flex: 1 }} contentFit="contain" />
      </Pressable>
    </Modal>
  );
}
