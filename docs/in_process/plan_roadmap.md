# Roadmap: phases, MVP scope and open questions

**Type:** New Feat
**Status:** In progress
**Priority:** High
**Date:** 2026-11-21
**Owner:** fullstack
**Related work:** `docs/SPEC.md`, `docs/design_building_system.md`, `docs/ui/design_visual_system.md`, `docs/ui/design_i18n.md`, `docs/decisions/ADR-0001-store-compliance.md`, `docs/decisions/ADR-0002-isolated-engine-quickjs.md`
---
## Part I — Requester Intent and Use Cases

Source: the project author, in design conversations on 2026-11-20 and
2026-11-21.

- The app is a playful experiment but must reach the standard of a normal
  public release.
- The long-term goal is redstone / command-block / Satisfactory-level creative
  power for her: a "universal app" where she builds personal mini-apps that
  replace many small apps.
- The author wants a good native feel, so the app is React Native.
- Given the App Store uncertainty around scripts she writes, the author chose
  to build the React Native version now ("at least Google has no big
  problem"), with the product usable even if iOS blocks the script feature.
- The first version should complete one core loop: meet and sign → chat → she
  remembers → she places something in the home (sticky note, timer, badge) →
  you use it → she sees it and responds. If this loop makes people feel "she
  really gets me, and she's doing things for me", the product stands.
- The author has not yet decided: launch regions, data storage
  location, pricing, community form, art production approach (see the open
  questions below, which remain the author's to decide).
- **Room change animation and sound (2026-11-25).**
  > Superseded by [plan_feel.md, Part I](plan_feel.md) on 2026-12-22 only
  > for interaction sounds. The requester now welcomes a curated selection
  > with component defaults that she can override. The earlier preference
  > below remains here for context.

  - Changes to a room need transition animation: undo, restore, her changes
    and the user's. The author prefers cute effects, such as an item
    vanishing with a "pop" and shrinking into a puff of smoke. The details
    are to be discussed later.
  - Sound is not in the MVP and will be designed on its own. By resolution
    alignment (PRINCIPLES §2.5), she composes with official instruments,
    rather than picking from a library of ready-made sound effects.
  - The author dislikes chiptune music as too noisy. Official instruments
    should sound pleasant, at least like *Sky: Children of the Light*.
    Official pre-written scores are offered as well.
  - She may play sound and music on her own, not only when the user taps.
    She cannot change the volume. Scores keep dynamics (louder and softer
    notes).
---
## Part II — Plan Author Analysis and Proposed Design

This part is the plan author's (Claude's) analysis and proposal. Items not
cited from Part I have not been specified by the requester; the phase split
below was discussed and accepted in conversation on 2026-11-21.

### Three phases

Each phase proves one thing.

| Phase | What it proves | Build scope | Does she write code? |
|---|---|---|---|
| **Product MVP** | Her arrangements make you feel understood, and you want to use them | Her room + one service space ("Today"); a few official blueprints; structural patches only (placing, adjusting props) | No. She only picks, places and fills in official blueprints |
| **Technical prototype** | Logic she writes runs reliably and recovers from failure | A fixed data schema; one working flashcard room; validate the isolated engine, runtime semantics, durable events, catch-up, permission manifests, quality assurance | Yes, templates and scripts within a fixed scope |
| **Expansion** | She can keep creating and maintaining new features | Custom data types, cross-room linkage, the blueprint book, full navigation, apps like one-sentence budgeting | Yes, full capability |

The product MVP and the technical prototype can proceed in parallel. The MVP
is built on the final architecture: official blueprints are written in the
template language, and the component tree, render layer, structural patches
and decorating diary are real. Once the prototype passes, she is only granted
permission to write code; nothing is torn down. The review gate (ADR-0001)
blocks only enabling her scripts on iOS, not development.

### Product MVP scope

**Building system**
- Template language: official blueprints are written in it; she makes only
  structural patches
- Components: visual components, a few controls, container components
- Official blueprints: 5 to 8 (sticky note, checklist, timer, badge, progress
  ring, etc.)
- Navigation: the dock + two or three fixed rooms; no house map yet
- Her view: overview map, unit list, relations, data summary
- User collaboration: use and arrange modes, dragging, pin and
  prefer-not-to-move, hide, undo
- Decorating diary

**Product (SPEC §12)**
- The mutual-choice meeting flow (fewer candidates at first is fine)
- Chat
- Diary + public notes + memory weaving during sleep
- System-backed important reminders
- Safety floors (crisis response, content boundaries)

**Deferred until after the MVP:** community and secretary-to-secretary
communication; full calendar views; DLC and gifts; private-note unlocking,
resignation and cooling-off (rules are decided, implementation later); system
tools; chart components; improvised appearances (`me.think`);
blueprint sharing; capability DLC.

### Immediate next steps

1. Product MVP: choose the art direction for her room from mockups, then
   design the assets and the image, shape and sticker components it needs.
2. Add a money display segment when the first room shows an amount. Arithmetic on amounts is hers.
3. Technical prototype, in parallel: measure the engine on a low-end Android
   phone, then set the resource limits from those data. Build and validate
   the iOS adapter on an Apple toolchain. Keep external scripts gated.

### Open questions

**Gates before enabling her scripts**
- [ ] Before enabling her scripts on any platform: measure the isolated
  engine on physical devices (low-end Android first; iOS once possible) and
  replace the provisional resource limits.
- [ ] Confirm classification and permission with Apple: are her rooms 4.7 mini
  apps, 1.2.1 creator content, or neither? Do system capabilities behind
  sockets need 4.7.2 permission, and how is it obtained? (ADR-0001)
- [ ] Launch regions: China or overseas, which decides the review rules and
  data regulations.

**Technical prototype**
- [x] Verify QuickJS room isolation, timeouts, checkpoint recovery and shared
  scheduling on the Android emulator and in Chrome. Hardware measurements
  and iOS acceptance remain open as listed above.
- [x] Settle the navigation/engine contract. The first page list describes
  the actual entry and precedes the snapshot. Failed turns discard navigation
  requests, refused requests go to the problem log, and reconstruction replays
  the latest page list before publishing a snapshot.
- [x] Specify durable state across closes and restarts, and the record socket limits.
- [ ] Specify host-call limits for the remaining sockets as each is introduced.

- [ ] Wake-up for durable events: when does the platform briefly wake an
  unopened room to process events?

**Building system design**
- [ ] Data storage: local-first or cloud-first? Local-first has better privacy
  and works offline but complicates multi-device sync and LLM access;
  cloud-first is simpler but makes privacy promises harder.
- [ ] Layout lock: does the lock on her apps only stop the user's accidental
  drags, or also her small adjustments?
- [ ] Build budget numbers: per build and per day; maximum self-check rounds
  and retries.
- [ ] Dock editing: how often she may rearrange her four slots, and what the
  future house map looks like.
- [ ] Grid parameters: are 48 columns and square cells (≈ 8pt on a 390-wide
  phone) right; is a 12-column overview map enough? Validated by the
  renderer's canvas sample (design_renderer §5.3).
- [ ] Wide-screen layouts (tablets, split view, web): beyond the centered
  content column, how the dock, the conversation with her and list/detail
  pages use the extra width.
- [ ] Concrete resource-limit values.
- [ ] The full list of "major changes", and how it relaxes as the relationship
  deepens.
- [ ] The first official blueprints and component list.
- [ ] Socket rollout order and the list of chargeable value-added features.
- [ ] The list of differences from Vue and how the manual explains them.

**Product**
- [ ] Review instrument quality and ranges, official scores, when she may
  play on her own, user mute controls and the timing of remaining audio work. See
  [plan_feel.md](plan_feel.md) for the separate component sound proposal,
  listening tests and mute controls.
- [ ] Transition animation for room changes (with the block renderer).
- [x] The product's official name: BerryCubby (2026-11-28).
- [ ] Conditions for opening the diary to the user.
- [ ] The intimacy level that unlocks private notes, and how it's judged.
- [ ] The standard for "abuse" and the warning process before resignation.
- [ ] Length of the cooling-off period.
- [ ] Whether the service floors need more items.
- [ ] The cap on how often she contacts the user proactively.
- [ ] Subscription pricing and the free quota.
- [ ] The concrete form of the community.
- [ ] Art approach: how modular characters are produced and what it costs.
---
## Track

### Plan created from the former spec documents
**Date:** 2026-11-21
**Author:** Claude
**Change:** Phasing, MVP scope and open questions moved here from the former
`building_system_spec.md` (§19, §20) and `product_concept.md` (§12, §13),
when those became `SPEC.md` and `design_building_system.md`.
**Result:** Single place for sequencing and open decisions.
**Next:** Author approves the two UI design docs; implementation starts.

### Visual system and i18n implemented
**Date:** 2026-11-21
**Author:** Claude
**Change:** Tokens, base components with motion, the i18n module and a
development component gallery were built in `app/src/`, reviewed (one round of
fixes: button width, switch ordering, accessibility props, tap area, reduced
motion) and accepted by the author. Both UI design docs are now Current.
**Result:** The app has its visual vocabulary and any-language support; the
showcase is generated from `tokens.ts`.
**Next:** Design doc for the component-tree renderer.

### Renderer implemented
**Date:** 2026-11-22
**Author:** Claude
**Change:** Protocol v0, the build-time room compiler, the interim logic layer
and the render layer were built (`app/src/{protocol,template,logic,render}/`),
with sample rooms (flashcards, reminders, scoreboard, a canvas scene, a broken
room) in the gallery's Rooms tab. Two review rounds: the design draft (canvas
text growth, 44×44 boxes, input after blur, resync, Vue scheduling) and the
implementation (room reopen on re-render, failing watcher source, acks in
snapshots, all-or-nothing messages). Accepted by the author.
**Result:** Rooms written in the template language run and draw; square canvas
cells replace fixed 8pt rows (design_building_system 0.7.0).
**Next:** Navigation shell design doc.

### Isolated engine chosen
**Date:** 2026-11-23
**Author:** Claude
**Change:** The author chose QuickJS (quickjs-ng) over a second Hermes
runtime and a WebView (ADR-0002). A survey found no mature React Native
sandbox binding to adopt as is.
**Result:** The technical prototype starts from a fixed engine choice.
**Next:** A throwaway spike on Android measures start time, memory, round
trip and interrupt precision; then the isolated engine design doc.

### Isolated engine validation trial
**Date:** 2026-11-23
**Author:** GPT, reviewed by Claude
**Change:** A throwaway trial ran two flashcard rooms on one engine thread,
on an Android emulator (native quickjs-ng via a thin Expo Module) and in
Chrome (the same engine as WebAssembly in one Worker). Records are kept in
`experiments/quickjs-room/`; the code was retired.
**Result:** Protocol v0 carried the room unchanged. Interrupted turns rolled
back from host checkpoints every time, and the neighbor room waited about one
time budget. The stock WebAssembly build's cumulative memory cap failed
(block sizes not counted); a two-line patch fixed it.
**Next:** The isolated engine design doc, with provisional limits and the
navigation items above. Physical-device measurement (per-request timestamps,
frame timing) sets the final limits before her scripts are enabled.

### Navigation shell integrated on main
**Date:** 2026-11-23
**Author:** Codex
**Change:** Commit `9297216` connects Expo Router, Today and her room to the
room engine. Dock switching, detail pages, sheets, back navigation and the
floating dialog use the shared room session.
**Result:** The shell is implemented. The combined app passed 177 tests,
including routed room interaction. In Chrome the production export loaded
the QuickJS WebAssembly core, opened a Today task and returned to the list.
**Next:** Choose the art direction for her room.

### Companion body interaction
**Date:** 2026-11-23
**Author:** Codex
**Change:** The navigation shell owns per-room body placement, pinning and the
companion movement API. A user's drag or pin is available to the companion
as an event.
**Result:** Chrome checks covered dragging, pinning by keyboard, RTL touch,
scroll pass-through and returning from Chat to Today. On the Android API 36.1
emulator, an inward drag moved the figure, a swipe elsewhere on the edge
went back, and Profile and Settings opened after switching to double font size.
**Next:** Check the gestures on iOS hardware and try movement and pinning
with a screen reader. Companion decisions about moving remain part of chat.

### Isolated engine integrated on main
**Date:** 2026-11-23
**Author:** Codex
**Change:** Main includes the protocol baseline `f1527a4` and the QuickJS
implementation `4564e69`. See the [review acceptance record](../../experiments/quickjs-room/acceptance-0.1.2.json).
**Result:** Android emulator and Chrome acceptance cover flashcard review,
resource faults, neighbor isolation and recovery. The iOS adapter is present;
its native build and acceptance run are pending.
**Next:** Measure deadline overrun, neighbor wait, frame timing and process
memory on a low-end Android phone before finalizing the resource limits.

### The sandbox test made a principle
**Date:** 2026-11-23
**Author:** Claude
**Change:** The author rejected a platform Money type with arithmetic: her
sandbox can already compute amounts exactly. PRINCIPLES.md §2.2 now states
that the platform builds only what her sandbox cannot do, and the root
`CLAUDE.md` applies it to every proposal and to items already in the docs.
Building system 0.9.0 keeps money storage and display on the platform and
moves arithmetic to her scripts.
**Result:** The Money type is off the near-term plan.
**Next:** Persisted state and the data layer, starting with the
local-first or cloud-first decision.

### Storage location and data layer draft
**Date:** 2026-11-23
**Author:** Claude
**Change:** The author decided that storage follows ownership (ADR-0003):
the user's data on the device, her mind on the server, the chat log on both.
The on-device data layer was drafted (`design_data_layer.md` 0.1.0, in
review) with built-in types only, persisted `useState` for small room state,
and OS backup for the first version.
**Result:** Server-side storage waits for the chat and memory design.
**Next:** Review the data layer draft.

### On-device persistence and shared records
**Date:** 2026-11-23
**Author:** Codex
**Change:** The author approved data layer 0.1.1, the limit on self-triggered
query changes and clearing optional fields with `null`. Data layer 0.1.2 and
its upstream contracts describe the implemented behavior.
**Result:** Today uses shared task records. Passive rooms receive successive
commits. SQLite persists named room state and record updates together.
**Next:** iOS acceptance and physical-device budget measurements remain open.

### Room history, transition animation and sound direction
**Date:** 2026-11-25
**Author:** Claude
**Change:** The author chose linear content-addressed snapshots for room
history (ADR-0006, `design_patch_log.md`). Official rooms are starting points
copied into the user's room and never updated in place. The author also set
directions for room transition animation and for sound (Part I).
**Result:** Sound is deferred until after the MVP with a recorded direction;
transition animation is an open item with the block renderer.
**Next:** Approve the room history design; design sound on its own after the
MVP.

### Product named BerryCubby
**Date:** 2026-11-28
**Author:** Claude
**Change:** The author settled the product's name as BerryCubby, with no
separate Chinese name. Documents, user-visible names, the Android package id
and the language-preference storage key were renamed. The author accepted
that data in existing development installs is not carried over.
**Result:** The naming question is closed.
**Next:** Rebuild the development client.

---
### Interaction sounds reconsidered
**Date:** 2026-12-22
**Author:** Codex
**Change:** Linked the requester's revised sound preference to [plan_feel.md](plan_feel.md).
**Result:** Curated component effects are now an option alongside official instruments for music.
**Next:** Review the proposed sound contract and audition candidates.
