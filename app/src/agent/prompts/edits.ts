/**
 * The author's own wording of her prompts, tried on the phone. It counts only
 * while debug mode is on, and never leaves the device in an archive: a file
 * from someone else must not rewrite her. The floors are not editable.
 */
import AsyncStorage from '../../profile/storage';
import { debugOn, loadDebug } from '../debug';
import { BASE, FLOORS } from './constitution';
import { shippedTexts } from './index';
import { SHARED_FLOORS, SHARED_HABITS } from './shared';
import type { Character, PromptPart, PromptTexts } from './types';

export const PROMPT_PARTS: readonly PromptPart[] = ['card', 'shared', 'base'];

interface Edit {
  text: string;
  /** Hash of the shipped text when it was saved. */
  from: string;
}

const KEY = 'berrycubby.promptEdits';
const listeners = new Set<() => void>();
let edits: Readonly<Record<string, Edit>> = {};
let loaded: Promise<void> | null = null;
/** Saves run one after another: each writes every edit. */
let saving: Promise<unknown> = Promise.resolve();

const slot = (part: PromptPart, c: Character) => (part === 'card' ? `card:${c.id}` : part);

/** FNV-1a: tells two texts apart in the log. */
function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** The shipped text to edit, each paragraph on one line: the source's line breaks are for a wide screen. */
export function shippedText(part: PromptPart, c: Character): string {
  return (part === 'card' ? c.card : part === 'shared' ? SHARED_HABITS : BASE).trim().replace(/(\S)\n *(?=[^\s>#*-]|\*\*)/g, '$1 ');
}

/** The part of the layer the page shows but does not change. */
export const lockedText = (part: PromptPart) => (part === 'base' ? FLOORS : part === 'shared' ? SHARED_FLOORS.trim() : null);

export function loadPromptEdits(): Promise<void> {
  loaded ??= AsyncStorage.getItem(KEY)
    .then((saved) => {
      const raw = JSON.parse(saved ?? '{}') as Record<string, Partial<Edit> | null>;
      edits = Object.fromEntries(Object.entries(raw).filter((e): e is [string, Edit] => typeof e[1]?.text === 'string' && typeof e[1].from === 'string'));
      listeners.forEach((l) => l());
    })
    .catch(() => undefined);
  return loaded;
}

/** The saved text, or null when the part is as shipped. `outdated`: the shipped text changed since. */
export function promptEdit(part: PromptPart, c: Character): { text: string; outdated: boolean } | null {
  const edit = edits[slot(part, c)];
  return edit ? { text: edit.text, outdated: edit.from !== hash(shippedText(part, c)) } : null;
}

/** Null, or the shipped text itself, goes back to the shipped text. Rejects when it could not be kept. */
export function savePromptEdit(part: PromptPart, c: Character, text: string | null): Promise<void> {
  const saved = saving.then(() => write(part, c, text));
  saving = saved.catch(() => undefined);
  return saved;
}

async function write(part: PromptPart, c: Character, text: string | null): Promise<void> {
  await loadPromptEdits();
  const { [slot(part, c)]: _, ...rest } = edits;
  const shipped = shippedText(part, c);
  const own = text?.trim();
  const next = own && own !== shipped ? { ...rest, [slot(part, c)]: { text: own, from: hash(shipped) } } : rest;
  await AsyncStorage.setItem(KEY, JSON.stringify(next));
  edits = next;
  listeners.forEach((l) => l());
}

export const promptEdits = () => edits;
export const subscribePromptEdits = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** What she is given now: the shipped texts, or the edits while debug mode is on. */
export async function currentTexts(c: Character): Promise<PromptTexts> {
  await Promise.all([loadDebug(), loadPromptEdits()]);
  const out = shippedTexts(c);
  if (!debugOn()) return out;
  for (const part of PROMPT_PARTS) {
    const text = edits[slot(part, c)]?.text;
    if (text === undefined) continue;
    if (part === 'card') out.card = `${text}\n`;
    else if (part === 'shared') out.shared = `${SHARED_FLOORS}${text}\n`;
    else out.constitution = `${text}\n\n${FLOORS}`;
    out.edited = { ...out.edited, [part]: hash(text) };
  }
  return out;
}
