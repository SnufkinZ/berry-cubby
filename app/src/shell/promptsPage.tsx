/** Her prompts, reworded on the phone in debug mode (design_agent §4.9). */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { View } from 'react-native';

import { currentCharacter } from '../agent/appMind';
import { loadPromptEdits, lockedText, PROMPT_PARTS, promptEdit, promptEdits, savePromptEdit, shippedText, subscribePromptEdits } from '../agent/prompts/edits';
import type { PromptPart } from '../agent/prompts/types';
import { Button, Card, Input, Text } from '../design/components';
import { space } from '../design/tokens';
import { useT } from '../i18n';
import { useDebugMode } from './debugMode';
import { shareText } from './shareText';
import { useShell } from './ShellProvider';

/** Unsaved text outlives the page: Back must not lose it. Only a restart does. */
const drafts = new Map<string, string>();

export function PromptsPage() {
  const t = useT();
  const { herName } = useShell();
  const on = useDebugMode();
  const [ready, setReady] = useState(false);
  const [part, setPart] = useState<PromptPart>('card');
  useSyncExternalStore(subscribePromptEdits, promptEdits, promptEdits);
  useEffect(() => void loadPromptEdits().then(() => setReady(true)), []);
  if (!on) return <Text>{t('shell.memory_locked')}</Text>;
  if (!ready) return null;
  return (
    <>
      <Text role="caption" color="muted">{t('shell.prompts_note', { name: herName })}</Text>
      <View role="radiogroup" aria-label={t('shell.prompts_title', { name: herName })} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s }}>
        {PROMPT_PARTS.map((id) => (
          <Button key={id} size="small" tone={id === part ? 'primary' : 'soft'} checked={id === part} onPress={() => setPart(id)}>
            {t(`shell.prompts_tab_${id}`)}
          </Button>
        ))}
      </View>
      <PartEditor key={`${currentCharacter().id}:${part}`} part={part} />
    </>
  );
}

function PartEditor({ part }: { part: PromptPart }) {
  const t = useT();
  const { herName } = useShell();
  const character = currentCharacter();
  const id = `${character.id}:${part}`;
  const edit = promptEdit(part, character);
  const saved = edit?.text ?? shippedText(part, character);
  const [text, setText] = useState(drafts.get(id) ?? saved);
  const [sure, setSure] = useState(false);
  const [note, setNote] = useState<'copied' | 'failed' | null>(null);
  const unsaved = text.trim() !== saved;
  const locked = lockedText(part);

  const change = (next: string) => {
    drafts.set(id, next);
    setText(next);
    setSure(false);
    setNote(null);
  };
  const save = async (next: string | null) => {
    const draft = drafts.get(id);
    try {
      await savePromptEdit(part, character, next);
      setNote(null);
      // What was typed while it saved is newer: it stays, not saved yet.
      if (drafts.get(id) !== draft) return;
      drafts.delete(id);
      setText(promptEdit(part, character)?.text ?? shippedText(part, character));
    } catch {
      setNote('failed');
    }
    setSure(false);
  };
  const share = async () => {
    try {
      setNote((await shareText(text)) ? 'copied' : null);
    } catch {
      setNote('failed');
    }
  };

  return (
    <>
      <Card padding="m" gap="s">
        <Text role="caption" color="muted">{t(`shell.prompts_about_${part}`, { name: herName })}</Text>
        <Text role="caption">{t(unsaved ? 'shell.prompts_unsaved' : edit ? 'shell.prompts_edited' : 'shell.prompts_shipped')}</Text>
        {edit?.outdated ? <Text role="caption" color="danger">{t('shell.prompts_outdated')}</Text> : null}
        <Input label={t(`shell.prompts_tab_${part}`)} height={360} value={text} onChangeText={change} />
        {note ? <Text role="caption" color={note === 'failed' ? 'danger' : 'muted'}>{t(`shell.prompts_${note}`)}</Text> : null}
        <Button disabled={!unsaved || !text.trim()} onPress={() => void save(text)}>{t('shell.prompts_save')}</Button>
        <Button tone="soft" disabled={!text.trim()} onPress={() => void share()}>{t('shell.prompts_copy')}</Button>
        {edit || unsaved ? (
          <Button tone="ghost" onPress={() => (sure ? void save(null) : setSure(true))}>{t(sure ? 'shell.prompts_reset_sure' : 'shell.prompts_reset')}</Button>
        ) : null}
      </Card>
      {locked ? (
        <Card padding="m" gap="s">
          <Text role="label">{t('shell.prompts_locked')}</Text>
          <Text color="muted">{locked}</Text>
        </Card>
      ) : null}
    </>
  );
}
