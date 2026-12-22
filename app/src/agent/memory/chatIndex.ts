/**
 * The chat index behind `chat.search` (design_agent §4.7): user and her
 * messages across sessions, through the read filter. Ended sessions are
 * cached; the current one is re-read on every search.
 */
import { inWords, readMessages, type LoggedMessage, type SessionLog, type SessionRef } from '../log/sessionLog';

export interface ChatHit {
  id: string;
  session: string;
  from: 'user' | 'her';
  text: string;
  at: string;
}

export class ChatIndex {
  private readonly cache = new Map<string, ChatHit[]>();

  constructor(private readonly log: SessionLog, private readonly current: () => string | null) {}

  /** Forget cached sessions, e.g. after a deletion. */
  invalidate(session?: string) {
    if (session) this.cache.delete(session);
    else this.cache.clear();
  }

  async search(query: string, options: { before?: string; after?: string; limit?: number } = {}): Promise<ChatHit[]> {
    const terms = tokens(query);
    if (!terms.length) return [];
    const limit = Math.min(Math.max(options.limit ?? 10, 1), 30);
    const before = options.before ? Date.parse(options.before) : Infinity;
    const after = options.after ? Date.parse(options.after) : -Infinity;
    const scored: { hit: ChatHit; score: number }[] = [];
    for (const ref of await this.log.sessions()) {
      for (const hit of await this.messages(ref)) {
        const at = Date.parse(hit.at);
        if (!(at < before && at > after)) continue;
        const words = new Set(tokens(hit.text));
        const text = hit.text.toLowerCase();
        const score = terms.reduce((n, term) => n + (words.has(term) ? 2 : text.includes(term) ? 1 : 0), 0);
        if (score > 0) scored.push({ hit, score });
      }
    }
    scored.sort((a, b) => b.score - a.score || Date.parse(b.hit.at) - Date.parse(a.hit.at));
    return scored.slice(0, limit).map((s) => s.hit);
  }

  private async messages(ref: SessionRef): Promise<ChatHit[]> {
    const live = ref.session === this.current();
    const cached = !live && this.cache.get(ref.session);
    if (cached) return cached;
    const hits = readMessages(await this.log.read(ref)).flatMap((m: LoggedMessage) =>
      m.from === 'system' ? [] : [{ id: m.id, session: ref.session, from: m.from, text: inWords(m), at: m.at }],
    );
    if (!live) this.cache.set(ref.session, hits);
    return hits;
  }
}

/** Lowercased words; CJK text is split into single characters so substring search still works. */
export function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .flatMap((w) => (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(w) ? Array.from(w) : [w]))
    .filter(Boolean);
}
