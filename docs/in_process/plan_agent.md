# Showcase Agent: Implementation Plan

**Type:** New Feat
**Status:** In progress
**Priority:** High
**Date:** 2026-11-28
**Owner:** fullstack
**Related work:** `docs/decisions/ADR-0007-showcase-general-agent.md`, `docs/design_agent.md`, `docs/design_her_view.md`, `docs/design_building_system.md` §11–§15, `docs/ui/design_navigation.md` §4.7, §4.8, `docs/design_data_layer.md` §5.8, `docs/design_isolated_engine.md` §4.3, `docs/design_patch_log.md` §4.4, §4.6
---
## Part I — Requester Intent and Use Cases

Source: the author, in conversation on 2026-11-28.

- **Why now.** Her real AI system (the mind) is hard and slow to build. The
  author wants a general agent now, in the style of Codex or Claude Code,
  using their memory and execution approach, so that the app's whole flow
  runs end to end.
- **What the build is for.** The early version will be open source. It is
  for interviews and an early showcase only. There is no billing and no
  official release, so much of what a launch needs can be skipped.
- **Open and closed.** The author does not want the mind system open source.
  The general agent is open source, integrated into the local app. A user
  enters their own API key in the app and gets the full experience without
  any cloud service.
- **Provider and architecture.** The agent system follows the open-source
  Codex code closely. Providers stay open: at least GPT, Claude, Gemini and
  open models such as Kimi, behind one unified interface. Only a GPT key is
  provided for verification. The others need only their formats supported.
- **Models.** GPT Sol 6.2 is the main model and gpt-6.1-terra is the helper.
  The default reasoning effort is low, or none if that can be set. Effort
  rises to medium or high when she works.
- **When she runs.** For now she is called only when the user talks to her.
  This is a compromise with the cost of LLMs. One exception: a cheap model
  may greet the user, for example on the first app open of the day. She can
  also wake herself, with timers or trigger conditions, under a total limit.
- **Feel.** Latency is not a problem. The goal is a real conversation:
  messages arrive one at a time, which stands in for typing and thinking
  time.
- **What she can build.** In the showcase she can place and adjust official
  blueprints, and draw her own art from blocks.
- **Characters.** All four characters ship: a woman and a man, each calm or
  lively. Their names and personas follow the author-approved drafts
  (Juni, Rowan, Bree, Tay).
- **Checking.** The rendered-layout checks (layer 3) are in the showcase.
  The showcase runs everything on the phone. Removing or hiding something the
  user placed is a major change, and so is changing more than half a page.
- **Release.** The product name is BerryCubby. The code is Apache-2.0, and
  the art assets are all rights reserved.
---
## Part II — Plan Author Analysis and Proposed Design

This part is the plan author's (Claude's) proposal. It has not been approved
by the author except where it cites Part I.

### 1. Contracts this plan builds

- [design_agent.md](../design_agent.md): the `Mind` interface, the turn loop,
  the model adapters, context, tools, consent, wakes, memory, demo mode, the
  trace view and the crisis floor.
- [design_her_view.md](../design_her_view.md): the trial render, her view,
  the checker and the size classifier.

Both docs are `Approved for implementation` (2026-11-28).

### 2. Open requests to other docs

Each must be settled before the step that needs it.

| Doc | Change | Needed by |
|---|---|---|
| design_navigation §4.7 | `Conversation` and `Message` gain streaming state, bubble pacing, notices, consent chips and the helpline card. **Settled in navigation 0.6.0** | W2 |
| design_data_layer §5.8 | Her write path (`owner: 'me'`, actor `her`), a caller idempotency key for creates, and reading a record's stored `owner` before a write | W6 |
| design_isolated_engine §4.3 | A trial expansion turn: expand a candidate document for a page instance against current state, return JSON render nodes and the state revision, change nothing | W4 |
| design_patch_log §4.6 | A committed-result lookup by request id, so a re-run after resume returns the committed version before any check | W6 |
| a new local-notification design | Scheduled local notifications, shared by reminders and her wakes' `notify` | W7 |

### 3. Foundations, from the first step

Three things must exist from the first step, because tests, replay and the
demo all depend on them:

- **An injectable clock.** No module reads the system time directly.
- **Seeded randomness.**
- **Model record and replay.** Every adapter call can be recorded, and
  replayed by a replay client. Tests, the demo mode and scenario tests run on
  replay.

### 4. Work units

| Unit | Builds | Depends on | Done when |
|---|---|---|---|
| **W1** Model layer | `ModelRequest`/`ModelEvent`/`ModelAdapter`; the `openai-responses` adapter; capability records; the replay client and recorder; local schema validation; retries | design_agent approved | A live streamed call with tools works on the author's key. Conformance fixtures pass. A key-leak scan passes |
| **W2** She talks | Session log; turn runner with caps; context layers 1–6; the four English personas moved from `local_notes/` into the app; the `Mind` binding behind `Conversation`; bubble pacing; settings with model profiles and the key in secure store | W1, navigation §4.7 | The author chats with each character on Android and web. Messages survive a restart. A backgrounded turn resumes |
| **W3** She remembers | Compaction; chat index and `chat.search`; memory files and tools; phase 1 with claim-to-message ids, phase 2 and the diary; message deletion with one read filter | W2 | Replay tests: compaction keeps pairs. Delete one stated preference, then restart, `loadEarlier`, open a new session and regenerate the summary: it appears nowhere. A simulated week on the injected clock produces sensible summaries and diaries |
| **W4** Trial render and her view | Measure host; the engine's trial expansion; trial render in two variants; the view's six parts; the render cache keyed by state revision | design_her_view approved, engine §4.3 | Measure-parity and trial-expansion parity (params, script-function expressions) pass on Android and web. Updating a task on the same head shows in the next view. View snapshots of the bundled rooms are reviewed |
| **W5** Checker | Layers 2 and 3; findings and their format; the size classifier; **arrange mode's commit path** (`app/src/shell/arrangeRoom.ts`) routed through the checker | W4 | Fixtures: one per finding code, both variants. The classifier table passes. Pins: the same item moves for the user and is refused to her. From the real drag gesture, an illegal drop shows its finding and leaves the head unchanged, and a legal one commits exactly once. Budget measured on a mid-range Android phone |
| **W6** She builds | `room.view` (with `page` and `node`), `room.change` (with the committed-result lookup), `records.*` with owner-based rights, `me.move`; the consent flow and its chips | W2, W5, data layer §5.8, patch_log lookup | She places a note, draws art and is refused with fixable findings. She asks before a major change. In a turn the user's message started, she updates a user's record directly, and Undo restores it. In wake turns she asks first. She always asks before deleting a user's record. She edits her own records directly. An exit between commit and tool output resumes to success, with no second version. Undo works on everything she did |
| **W7** She wakes | Wakes, triggers and limits; the daily greeting; `notify` | W2, the notification design | Limit tests pass. A time wake fires on open and from a notification tap |
| **W8** Safety and trace | The crisis floor (rules, plus moderation where offered, keyed by message id); the trace view | W2 | Replay: flags before, during and after the turn, and after an interrupt, each end with exactly one helpline when her reply lacks it. The trace shows layers, cache, tools, versions and cost without the key |
| **W9** Demo mode | Demo profile; recorded scripted session; replay | W6 | The demo plays end to end with no key, and rooms change live |
| **W10** Other adapters | `anthropic-messages`, `gemini`, `openai-chat` | W1 | Conformance fixtures pass. The settings label them unverified |
| **WD** Device pass | One pass on a real Android phone (and iOS if available) over everything native: a development build with the new native modules, the key in the secure store, `expo/fetch` streaming, log appends in the documents directory, a backgrounded turn resuming, notifications and wakes, measure parity on device | W1–W10 | Each unit's device criteria pass on the phone |
| **W11** Open-source release | `LICENSE` (Apache-2.0), `NOTICE` crediting Codex, asset notices (all rights reserved), a git-history audit, README, a demo video | W9, WD | The repo can be published |

### 5. Order and parallelism

- **The talking path:** W1 → W2 → W3. This is the shortest way to show
  her alive.
- **The building path:** W4 → W5 can run in parallel with W2–W3. It touches
  different files (`app/src/view/`, `app/src/checker/`) and depends only on
  design_her_view and the engine request.
- **Then** W6, then W7, W8 and W9. W10 can happen any time after W1.

### 6. Docs after each unit

At the end of each unit, on command (CLAUDE.md rule 5):

- the owning design doc's status moves to `Partially built`;
- its `> **Code:**` line claims the new paths;
- its changelog records what was built.

### 7. Risks

- **Measure parity (W4).** If offscreen text sizes don't match the screen,
  layer 3 is wrong. Measure this first in W4, before any rule is written.
- **Model behaviour with blocks (W6).** Whether she draws good art and fixes
  findings is the least known part. A small set of recorded attempts early in
  W6 shows whether the findings format or the manual needs work.
- **Cost per turn.** Measure it in W2 with the trace (cached and uncached
  tokens), before memory adds calls.

### 8. Not in scope

- The closed mind.
- Billing and quotas.
- Background execution.
- Source patches.
- Live verification of non-OpenAI providers.
---
## Track

### Plan created
**Date:** 2026-11-28
**Author:** Claude
**Change:** Wrote the plan from the author's decisions of 2026-11-28, ADR-0007 (accepted) and the two design docs: design_agent 0.3.1 and design_her_view 0.1.0, both in review.
**Result:** Eleven work units, two parallel paths, and four open requests to other docs.
**Next:** The author reviews design_agent and design_her_view. Then W1 starts.
---
### Review fixes (GPT review of the three docs)
**Date:** 2026-11-28
**Author:** Claude
**Change:** The author asked for all nine review findings to be applied. Nothing was disputed.
- design_agent 0.4.0:
  - she updates or deletes a user's record only with consent, judged by the stored `owner`, in every kind of turn;
  - a committed-result lookup runs before any check on `room.change`;
  - messages have stable ids, deletions are recorded per message, and every read path uses one filter; phase-1 claims carry message ids;
  - a late moderation flag still adds the helpline card;
  - `room.view` takes `page` and `node`.
- design_her_view 0.2.0:
  - pages are expanded by a trial turn inside the isolated engine, not from a bindings snapshot;
  - the render cache is keyed by page instance and state revision;
  - pins bind only her, as patch_log already does;
  - arrange mode's commit path goes through the checker.
- This plan: W5 now covers arrange mode; the open requests and acceptance criteria are updated.
**Result:** Both design docs stay In Review until the author approves.
**Next:** The author reviews. Claude's alternative was not adopted: let user-message turns update the user's records without consent. Consent is required everywhere for now.
---
### Record rights by what started the turn
**Date:** 2026-11-28
**Author:** Claude
**Change:** The author adopted Claude's alternative, which supersedes the "consent required everywhere" note in the previous entry.
- In a turn the user's message started, she may update the user's records directly, with an undo notice.
- In wake, consent and greeting turns, updating them needs consent.
- Deleting them always needs consent.
**Result:** design_agent 0.4.1; W6 acceptance updated.
**Next:** The author reviews both design docs for approval.
---
### Approved; W1 started
**Date:** 2026-11-28
**Author:** Claude
**Change:** The author approved design_agent (0.4.2) and design_her_view (0.2.1) and asked to start W1.
**Result:** W1 is in progress.
**Next:** Settle navigation §4.7 before W2 and the engine trial expansion before W4.
---
### W1 built
**Date:** 2026-11-29
**Author:** Claude
**Change:** Built the model layer in `app/src/agent/`: the provider-neutral interface, the `openai-responses` adapter, capability records, retries, local argument validation, interface-level record and replay, the injectable clock and seeded randomness, conformance fixtures and a key-leak scan. At the author's request, the key field and a connection test moved forward from W2 into settings (`expo-secure-store` on native, memory on web).
**Result:** The author ran the connection test on web: `gpt-6.2-sol` called the test tool and streamed its reply in 3.3 s. design_agent is Partially built (0.5.0).
**Next:** On-device checks (secure store, `expo/fetch` streaming) move to W2, which also needs the navigation §4.7 amendment first.
---
### Conversation interface settled; W2 started
**Date:** 2026-11-29
**Author:** Claude
**Change:** The author approved navigation §4.7 (0.6.0), adding that she stops when the user writes: undelivered bubbles are withdrawn and she answers again (design_agent 0.6.0, §4.1, §5.2).
**Result:** W2 can start.
**Next:** W2.
---
### Device checks batched into one pass
**Date:** 2026-11-29
**Author:** Claude
**Change:** The author chose to build the whole plan first and test on a phone once at the end. A new unit, WD, collects every native check (secure store, `expo/fetch` streaming, file appends, background resume, notifications, measure parity on device) before W11. Until then each unit is accepted on web and by its tests; the Android and iOS parts of each unit's criteria move to WD.
**Result:** W2 and later units proceed web-first.
**Next:** Finish W2 (model id settings), write its docs, then W3.
---
### W2 built (web)
**Date:** 2026-11-29
**Author:** Claude
**Change:** Built the turn runner, the moment block, the session log with its read filter, the constitution and the four personas, the mind-backed conversation with paced bubbles and notices, the character picker and model id settings. design_agent 0.7.0.
**Result:** On web, a message without a key shows the no-key notice with Open settings and Retry, and the conversation survives a reload. The runner's behaviour (tools, caps, cancel and resample, withdrawn words, restart, session boundaries, deletions) is covered by replay tests. A chat with a real key and the Android criteria move to WD. Left open: the first-launch character choice.
**Next:** W3.
---
### W3–W8 built (web); the repository is public
**Date:** 2026-12-06
**Author:** Claude
**Change:** Recorded what was built since W2. W3 (memory: compaction, notes, chat search, consolidation) on 2026-11-29; W4 (trial render, her view), W5 (checker), W6 (she builds, with consent and undo), W7 (wakes, greeting, notifications) and W8 (crisis floor, trace) on 2026-12-03, followed by her scripts (plan_her_scripts) and the demo's pages, rooms, music and build animation. The author made the repository public and decided the demo: it is scripted only, with no hosted trial; after it, anyone may enter their own key, or run the app themselves. Added the parts of W11 that cannot wait for W9: `LICENSE`, `NOTICE`, `app/src/agent/NOTICE`, the style packs' notice and `README.md`.
**Result:** Every unit up to W8 works on web. Left: W9 (demo), W10 (other adapters), WD (device pass), and from W11 the git-history audit and the demo video.
**Next:** W9's design (design_agent §4.10), for the author's approval.
---
### W9 design approved
**Date:** 2026-12-06
**Author:** Claude
**Change:** The author dropped both earlier scripts and approved design_agent §4.10 (0.8.0): "Saturday game night", a scripted clock from afternoon through dusk into night, her own seeded ids, paced replay, a public web site. The code window and phone recordings stay out of W9.
**Result:** W9 can start.
**Next:** The app clock and her seeded ids; the demo profile; the replay player and its bar; the recording page; then a rehearsal with the real model before recording.
---
### W9 built; demo polish for viewers decided
**Date:** 2026-12-10
**Author:** Claude
**Change:** W9 was built on 2026-12-07 (`app/src/demo/`, `app/src/profile/`) with the English take. A run on web found: the demo bar sits at dock height on pages without a dock, covering the next line on Chat and her last bubble; entering the demo stays on Settings; the progress count drops while a consent waits; the night Today is hard to read; recorded follow-ups go by themselves with no word of why. The author decided:
- Only the English recording; the demo is for English-speaking viewers, so other languages need no take and no notice.
- Follow-ups keep going by themselves, marked as part of the recording.
- The bar's default place follows the page (above the input on Chat, above the dock in rooms), and the viewer can drag it.
- Short hints: before the first line, that undoing or declining her changes ends the demo; when she finishes a build on a page not on screen, which room to open.
- Night readability is hers: she places more light. So the checker must also measure contrast under the room's current light, or she is never told; after that the author records line 4 onward again.
**Result:** Bar, hints, landing on Chat and the progress count are built first; no new recording needed for them.
**Next:** The night contrast check in the checker; then the author's new recording; then design_agent §4.10 and design_her_view, on command.
---
### Night contrast reaches her checker
**Date:** 2026-12-10
**Author:** Claude
**Change:** design_block_world §7.1 already checks text under the shader layer's light: at the brightest light a warning on her pages, at the darkest light advice only. `render/blocks/checkShaderContrast.ts` computes it (2026-11-27), but her checker never called it; layer 3 measures daylight only (design_her_view §4.4). The author approved wiring it in: at the darkest light, with her lamps counted, text below the minimum gives her one advice line that names light first (a lamp near it, then `lit` or an outline, then another text colour), never blocking the commit; the brightest-light warning comes too, reported once with the daylight one; advice follows the warnings and does not take their 20 lines. It runs on the pages the patch touches, in the current variant only.
**Result:** Built; the demo's builds now get the advice in their tool output. `checkShaderContrast` sampled each frame at each keyframe on a new GPU surface, which on the web opened a WebGL context each time until the live canvas's was lost; on the CPU the same samples took 14.8 s on the main thread. It now keeps one offscreen surface, draws only the keyframes at each frame's brightest and darkest light, and reads each once: 50–160 ms a check on desktop Chrome. Not yet measured on a phone. design_her_view §4.4–§4.5 is written at the end, on command.
**Next:** The author records line 4 onward again with their key, so the demo's night is lit.
---
### Demo night recorded again; docs synced
**Date:** 2026-12-12
**Author:** Claude
**Change:** Lines 4 and 5 were taken again with the author's key, after the night advice and the light sources landed. To keep lines 1–3, the development page gained a recording from a later line: the earlier lines play from the shipped recording and are kept as they are. Line 4 lit the scoreboard and the snack room with area lights that brighten as it gets dark; one follow-up fixed the cut-off snack room title and widened the light over the table. Lines 1–3 replayed cleanly on the new code. The demo's compaction requests get no summary from the player, so late in the demo she drops her oldest turns, as she did while recording.
**Result:** The author watched the replay and approved it. design_agent 0.8.1, design_her_view 0.3.0, design_navigation 0.6.3 and design_i18n 0.2.9 carry W9's polish, the night check and the agent changes of 2026-12-07 (constitution, effort, caps).
**Next:** The public site; the WD pass on a phone.
---
### W10 built; a provider for every profile
**Date:** 2026-12-20
**Author:** Claude
**Change:** Built the `anthropic-messages`, `gemini` and `openai-chat` adapters, each with conformance fixtures: the canonical conversation's request JSON and recorded streams. Before settings, the author decided: one profile per provider, each keeping its own key, models and endpoint; Azure OpenAI leaves the OpenAI profile for one of its own, because the two shared a key slot; OpenAI-compatible providers are listed by name (DeepSeek, Kimi, Qwen, GLM, OpenRouter, a local model, custom) with their endpoints filled in, model ids left to the user; `http` is allowed for this device and the local network, so Ollama and similar servers work. Azure is labeled unverified until the author confirms a live call. While building, the app client was found to fix the adapter's kind when it was made, which after a switch would have labeled her reasoning with the old adapter; it now reads it per request.
**Result:** Conformance fixtures pass; settings label every profile but OpenAI unverified, and the author's saved Azure endpoint moved to its own profile on web. design_agent 0.9.0. Not tested live: the three new adapters and Azure.
**Next:** WD, the device pass. The navigation shell test (`app/src/shell/__tests__/app.test.tsx`) times out on all 13 cases and keeps Jest from exiting, on `main` before W10 too; it needs its own look.
---
### First use on a phone: fixes, her memory made visible, and the archive
**Date:** 2026-12-21
**Author:** Claude
**Change:** The author's first pass on an Android phone found a stray back button behind a closing sheet and the keyboard covering the chat input; both are fixed, and the sheet now draws its grabber on Android. To use her daily, the author asked to see what she remembers (debug mode, behind the code 1221, chosen by the author although the source is public), to read her diary (a book the platform draws in her room, because existing rooms take no updates), and to keep the data across updates (the archive). The author also decided that deleting chat does not make her forget. A review by GPT found that going back from a restore could fail halfway, that an archive could redirect a saved key, that deleted words left with the archive, that a failed consolidation was lost and shown as done, and that missed diary days were never written. All five were reproduced and fixed.
**Result:** Tests pass; saving, restoring, going back and confirming an address were run in the browser on a real database. design_agent 0.10.0, design_data_layer 0.2.0, design_navigation 0.7.0. Not checked on a phone yet: the keyboard, the grabber, and saving and picking the archive file. Not run with a live key: consolidation and the diary.
**Next:** The same on the phone. Before a release, a final package name and signing key (now `com.anonymous.berrycubby` and the template's debug key): changing either starts the app empty, so save an archive first.
---
### Rewording her prompts on the phone
**Date:** 2026-12-21
**Author:** Claude
**Change:** The author asked whether her brain should move to a server, to change prompts without a new build. It stays on the device: a development build already reloads prompts from the computer, and debug mode now has a page to reword them on the phone (design_agent §4.9). The author approved locking the floors, because the code 1221 is public, and keeping edits out of the archive. The text leaves through the share sheet, not a clipboard module, so an installed development build needs no rebuild. A review by GPT found that a slow save could drop newer typing or another part's save, that Back did nothing after a cold start on the page, and that the archive carried debug mode's switch; all three were fixed. Left out: a history of versions and comparing two.
**Result:** Tests pass. Editing, saving, reloading and the archive's contents were checked in the browser before the review's fixes; those are covered by tests. design_agent 0.11.0, design_data_layer 0.2.1, design_navigation 0.7.1, design_visual_system 0.3.5. Not checked: the page on a phone (scrolling the long field, keyboard, share sheet), and her replies to an edit with a live key.
**Next:** Unchanged: the phone checks above, then the package name and signing key.
