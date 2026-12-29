# General Agent Changelog

Source: [design_agent.md](../design_agent.md)

## 0.14.0

- §4.9: debug mode opens "Crashes and code": how earlier runs ended, a report for whoever repairs the app, and the code of the rooms. Every run keeps a small record on the device for it.

## 0.13.1

- §5.2: a retry tells her which words of hers already arrived, so she does not start over.

## 0.13.0

- §4.16: the user keeps stickers, hers and their own pictures and GIFs, in one library for every character, and sends them again. She is told by name which one it was and whose.
- §4.7: a copy that leaves the device carries no sticker of a deleted message.

## 0.12.0

- §4.14: the user sends pictures, GIFs and keyboard stickers; she sees them, notes what they show and can look again. §4.15: she draws stickers in blocks, keeps a book of them and sends them.
- §5.2: she reads messages in a row as one, finishes a step at work before she reads a new message, and may leave one on read (`me.quiet`; the author's decision, SPEC §7). She learns why an answer failed. `Mind` emits `read`, `reconnecting`, `working`, `doing` and `sticker`.
- §4.3.4: requests fail on silence; retries go on for up to 90 s without a word, and an answer broken halfway starts again. A busy provider has its own notice, `provider-busy`.
- §4.12: the greeting is an ordinary turn on the main model, after her memory has caught up. Before, it saw no history and had no tools.
- §5.6: a conversation reaches her memory once it goes quiet or the app is left, not only when its session ends.
- §4.7: deleting a message also takes it, its pictures and her notes of them out of the session that carried a copy over; one bubble can be deleted alone. Carried-over copies are no longer shown or learned from twice.
- §4.4: the prompts ask for warmth in short replies, with an emoji, a kaomoji or a sticker now and then.

## 0.11.0

- §4.9: debug mode has a page that rewords her prompts: the character card, the shared rules and the constitution's basics. The floors stay fixed. An edit counts from the next turn while debug mode is on, and stays on the device.
- §4.4, §4.7: the prompt texts are read once per turn, and `turn-start` names the reworded parts by hash.

## 0.10.0

- §5.6: deleting chat messages no longer removes what she remembers from them (the author's decision, 2026-12-21). Before, their claims, accounts and lines in the summary were taken out. A message deleted before consolidation is still never learned.
- §5.6: a consolidation that fails is finished by the next run, and missed diary days are caught up, 3 a run.
- §4.9: debug mode, behind a code: a read-only page of everything she remembers, the pipeline's state, and a line in the chat for each use of her memory. `Mind` emits `memory` events for it.
- §4.8: the user reads her diary in the app. The index, claims and status are JSON files, and the chat index is in memory; the text said SQLite.
- §5.7: an address that a restored archive changed gets no key and no request until the user confirms it. §4.7: copies that leave the device carry no words of deleted messages.

## 0.9.0

- The Anthropic, Gemini and OpenAI-chat adapters are built; §4.3.3 records how each maps the interface, and the capability records now say whether an OpenAI-compatible model takes several system messages and which models get `reasoning_content` back.
- §4.12: settings offer one profile per provider, each keeping its own key, model ids and base URL: OpenAI (verified), Azure OpenAI, Claude, Gemini, and OpenAI-compatible presets for DeepSeek, Kimi, Qwen, GLM, OpenRouter, a local model and a custom endpoint. Azure OpenAI leaves the OpenAI profile for one of its own; a saved Azure endpoint moves there with its key. A local or LAN server may use `http`, and a local model may need no key. Only the OpenAI profile has moderation.
- §5.7: the connection test works for every profile and is unavailable until the profile is filled in.
- Status: current; live verification of the non-OpenAI profiles stays deferred (§8).

## 0.8.3

- §4.10: in the demo her bubbles are typed three times as fast as her persona's pace; builds keep theirs.

## 0.8.2

- §4.10: the site and development serve `Cross-Origin-Embedder-Policy: require-corp`, not `credentialless`, which Safari does not isolate a page with.

## 0.8.1

- Status: the demo mode is built. Code: `app/src/demo/**`, `app/src/profile/**`.
- §4.4: the constitution says what she can do for people and to act on it briefly, without lectures, disclaimers or narrated app steps; the manual's `helping` chapter.
- §4.5: 6 failing changes to a room in a turn, not 3. §5.2: caps of 40 samples and 80 tool calls a turn.
- §4.12: a turn the user's message starts begins at `medium`; `room.view` and `manual.read` raise the level to `medium`, building or drafting a room to `high`; the output budget follows the level. An Azure endpoint short of `/openai/v1` is pointed out in the setting.
- §4.10: one English recording for every language; follow-ups and recording from a later line; the demo opens on Chat; the bar sits in the input or floats above the dock, can be dragged and counts the line in play; hints before the first line, during a follow-up and after a build elsewhere; typed and off-script notices are the app's, not hers; a 150 ms limit before an event that is not text; checks wait up to 120 s; the table shows what the English recording shows.
- §8: the inner voice, a development spike.

## 0.8.0

- Status: everything is built but the demo mode and the Anthropic, Gemini and OpenAI-chat adapters.
- §4.10 rewritten for W9, approved 2026-12-06. The script is "Saturday game night", five lines in English and Chinese, each at a local time from afternoon through dusk into night. The demo profile replays the recording's world: one app clock that the demo scripts (in the viewer's time zone, running forward to each line's time), and her ids from her own seeded counter. Recordings hold events with their times and tool-output outcomes, no requests and no reasoning; they are made on the web. Playing paces the recorded calls (at most 1.2 s before a call's first event, at least 40 characters a second), shows a progress bar, starts audio on the tap that sends a line, and stops cleanly when the live tool outcomes differ. After the last line the viewer may start again or use their own key. A public web export on a host that sets cross-origin isolation headers opens in the demo.

## 0.7.0

- Built: the turn runner (caps, pending messages, cancel and resample, withdrawn bubbles, resume after a restart, session boundaries with carry-over), the moment block, the session log with the read filter, the constitution and the four personas, the conversation binding, the character picker and the model id settings.
- §4.1: `say` carries its turn; a failure `notice` carries `replyTo`. The binding also uses `start`, `messages`, `earlier`, `retry` and `deleteMessages`.
- §4.4: prompts are versioned modules (constitution, shared rules, one card per character); the moment block's contents and its `[moment]` marker; queued messages become one user item each.
- §4.7: one log directory per character, with a session index; on web each log file is one browser-storage value; `perceived`, withdrawn and deletion lines; malformed lines are skipped.
- §4.12: model ids are saved per profile and read on every request. §5.7: the character picker; the first character until the first-launch choice exists.

## 0.6.0

- §4.1, §5.2: she stops when the user writes. Bubbles not yet shown are withdrawn and passed with the message as `withdrawn`; a request still streaming is cancelled and sampled again. History stays append-only: the moment block tells her which words were not sent, and the read filter treats them as never said.
- §4.3.4: retries stop once events have reached the runner (wording).

## 0.5.0

- Built: the model layer (`ModelRequest`, `ModelEvent`, `ModelAdapter`), the `openai-responses` adapter, capability records, retries, local argument validation, record and replay, the injectable clock and seeded randomness; the key store and the settings key field with a connection test.
- §4.3.4: strict schemas send optional properties as nullable, and their nulls are dropped before validation; tool names are mapped to a wire-safe form; unknown models get conservative capabilities; retries happen only before a request's first event, never past a 60 s `retry-after` or an exhausted quota; the key travels only in the header and provider errors are redacted; calls are recorded at the interface, one line per call.
- §5.7: the key is readable only while the device is unlocked and is not migrated; settings offer a connection test.

## 0.4.2

- Approved for implementation by the author (2026-11-28).

## 0.4.1

- The author's decision on record rights:
  - in a turn the user's message started, she may update the user's records directly, with an undo notice that writes the old values back;
  - in wake, consent and greeting turns, updating them needs consent;
  - deleting them always needs consent.

## 0.4.0

- Review fixes:
  - updating or deleting a user's record needs consent in every turn, judged by the stored `owner`;
  - `room.change` looks up a committed request id before any check, so a resume never misreports `stale`;
  - stable message ids, per-message deletion records and one read filter for resume, paging, carry-over, compaction, phase 1 and the index; phase-1 claims list their message ids, and phase 2 removes the claims that lost them;
  - a late moderation flag still adds the helpline card;
  - `room.view` gains `page` and `node`.
- Consent requests also expire when their record changes.

## 0.3.1

- Her view, the checker and the size classifier now point to `design_her_view.md`. The showcase checker includes rendered-layout checks on the device.

## 0.3.0

- Provider-neutral model interface (`ModelRequest`, `ModelEvent`, `ModelAdapter`) with four adapters: `openai-responses` (verified live), `anthropic-messages`, `gemini` and `openai-chat` (Kimi and other OpenAI-compatible endpoints), the last three fixture-tested only. Per-adapter mapping of layers, tool calls, reasoning replay, caching and effort; per-model capability records; local tool-argument validation; reasoning replayed only to the model that produced it. Model profiles with `main` and `aux` models replace fixed model ids.

## 0.2.0

- The author's decisions of 2026-11-28:
  - Only `message`, `consent`, `wake` and the daily greeting start turns; passive perceptions wait for the next turn's moment block.
  - Her own wakes (time and trigger, with an optional prewritten notification) within daily limits.
  - Models: `gpt-6.2-sol` for her turns, memory phase 2 and the diary; `gpt-6.1-terra` for the greeting, compaction and phase 1. Effort starts at `low` and rises within a turn once she starts building.
  - Bubbles are paced like typing, by the shell.
  - Art (`art.put`) is in scope.
  - Four characters, one per profile.
- Consent now runs the stored call on Allow instead of having her re-send it.
- Deferred: a local-notification module, and a design for her view, the checker and the size classifier, which the room tools depend on.

## 0.1.0

- First draft for review. The showcase build's on-device brain is ported from Codex CLI (`openai/codex` at `065e18b`): a `Mind` interface; a stateless Responses API client; a turn loop with tool follow-ups and caps; layered context with the moment block last; strict tools over room history, records, memory files, chat search, the manual and her body; consent tokens; an append-only session log; Codex-style compaction with first-person framing; two-phase memory consolidation with use-ranked selection and deletion propagation; demo replay; a trace view; and an independent crisis floor.
