/** Her diary, for the user to read (design_agent §4.8), and the book in her room that opens it. */
import { useEffect, useState } from 'react';

import { loadDiary } from '../agent/appMind';
import type { Art, StylePack } from '../blocks/types';
import { Button, Card, Text } from '../design/components';
import { useFormat, useT } from '../i18n';
import { appClock } from '../time/appClock';
import { ChromeArt } from './ChromeArt';
import { useShell } from './ShellProvider';

/** Half blocks. The room itself is hers to change, so the book is the platform's and cannot be lost with it. */
const BOOK: Art = {
  grain: 'half',
  base: [{
    w: 22, h: 24,
    legend: { o: 'leather:cocoa', a: 'leather:wine', y: 'leather:honey', p: 'paint:cream' },
    rows: [
      '.oooooooooooooooooooo.',
      'oaaaaoaaaaaaaaaaaaaaao',
      'oaaaaoaaaaaaaaaaaaaaao',
      ...Array.from({ length: 3 }, () => 'oaaaaoaaaaaaaaaaaaaaao'),
      'oaaaaoaaayyyaayyyaaaao',
      'oaaaaoaayyyyyyyyyyaaao',
      'oaaaaoaayyyyyyyyyyaaao',
      'oaaaaoaayyyyyyyyyyaaao',
      'oaaaaoaaayyyyyyyyaaaao',
      'oaaaaoaaaayyyyyyaaaaao',
      'oaaaaoaaaaayyyyaaaaaao',
      'oaaaaoaaaaaayyaaaaaaao',
      ...Array.from({ length: 5 }, () => 'oaaaaoaaaaaaaaaaaaaaao'),
      'oooooooooooooooooooooo',
      'oapppppppppppppppppppo',
      'oapppppppppppppppppppo',
      'oaaaaaaaaaaaaaaaaaaaao',
      '.oooooooooooooooooooo.',
    ],
  }],
};

export const DiaryBook = ({ pack, unit }: { pack: StylePack; unit: number }) => <ChromeArt art={BOOK} pack={pack} unit={unit} />;

const PAGE = 10;

export function DiaryPage() {
  const t = useT();
  const { herName } = useShell();
  const format = useFormat();
  const [entries, setEntries] = useState<{ day: string; text: string }[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [shown, setShown] = useState(PAGE);
  useEffect(() => {
    let mounted = true;
    loadDiary().then((d) => mounted && setEntries(d), () => mounted && setFailed(true));
    return () => { mounted = false; };
  }, []);
  if (failed) return <Text>{t('shell.diary_unreadable')}</Text>;
  if (!entries) return null;
  if (!entries.length) return <Card padding="l"><Text color="muted">{t('shell.diary_empty', { name: herName })}</Text></Card>;
  const title = (day: string) => {
    const [y, m, d] = day.split('-').map(Number);
    const date = format.formatDate(new Date(y, m - 1, d, 12), 'weekday-day');
    return y === appClock.date().getFullYear() ? date : `${date} · ${y}`;
  };
  return (
    <>
      {entries.slice(0, shown).map((e) => (
        <Card key={e.day} padding="l" gap="s">
          <Text role="label" color="muted">{title(e.day)}</Text>
          <Text>{e.text}</Text>
        </Card>
      ))}
      {entries.length > shown ? <Button tone="ghost" onPress={() => setShown(shown + PAGE)}>{t('shell.diary_more')}</Button> : null}
    </>
  );
}
