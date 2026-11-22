import { LOCALES, type Messages } from '../registry';

/** Flatten nested messages to dot keys. */
function flatten(m: Messages, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(m)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'string') out[key] = v;
    else Object.assign(out, flatten(v, key));
  }
  return out;
}

const PLURAL = /_(zero|one|two|few|many|other)$/;
const logicalKey = (k: string) => k.replace(PLURAL, '');
const varsIn = (s: string) => [...s.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]);

async function loadAll() {
  const out: Record<string, Record<string, string>> = {};
  for (const l of LOCALES) out[l.tag] = flatten(await l.messages());
  return out;
}

describe('translation files (design_i18n invariant 2)', () => {
  it('have exactly the logical key set of en.json', async () => {
    const files = await loadAll();
    const keysOf = (msgs: Record<string, string>) => [...new Set(Object.keys(msgs).map(logicalKey))].sort();
    const en = keysOf(files.en);
    for (const [tag, msgs] of Object.entries(files)) expect([tag, keysOf(msgs)]).toEqual([tag, en]);
  });

  it('have exactly the plural categories each language requires', async () => {
    const files = await loadAll();
    for (const [tag, msgs] of Object.entries(files)) {
      const required = [...new Intl.PluralRules(tag).resolvedOptions().pluralCategories].sort();
      const plural: Record<string, string[]> = {};
      for (const k of Object.keys(msgs)) {
        const m = PLURAL.exec(k);
        if (m) (plural[logicalKey(k)] ??= []).push(m[1]);
      }
      for (const [key, cats] of Object.entries(plural)) expect([tag, key, cats.sort()]).toEqual([tag, key, required]);
    }
  });

  it('use the same interpolation variables for each key in every file', async () => {
    const files = await loadAll();
    const varsOf = (msgs: Record<string, string>) => {
      const out: Record<string, string[]> = {};
      for (const [k, v] of Object.entries(msgs)) {
        const lk = logicalKey(k);
        out[lk] = [...new Set([...(out[lk] ?? []), ...varsIn(v)])].sort();
      }
      return out;
    };
    const en = varsOf(files.en);
    for (const [tag, msgs] of Object.entries(files)) expect([tag, varsOf(msgs)]).toEqual([tag, en]);
  });

  it('have no empty strings', async () => {
    const files = await loadAll();
    for (const [tag, msgs] of Object.entries(files)) {
      const empty = Object.entries(msgs)
        .filter(([, v]) => v.trim() === '')
        .map(([k]) => k);
      expect([tag, empty]).toEqual([tag, []]);
    }
  });
});
