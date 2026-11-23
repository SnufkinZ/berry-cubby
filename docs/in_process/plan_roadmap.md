# Roadmap: phases, MVP scope and open questions

**Type:** New Feat
**Status:** In progress
**Priority:** High
**Date:** 2026-11-21
**Owner:** fullstack
**Related work:** `docs/SPEC.md`, `docs/design_building_system.md`, `docs/ui/design_visual_system.md`, `docs/ui/design_i18n.md`, `docs/decisions/ADR-0001-store-compliance.md`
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
- The author has not yet decided: product name, launch regions, data storage
  location, pricing, community form, art production approach (see the open
  questions below, which remain the author's to decide).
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
tools; chart components; improvised appearances (`me.think`); screenshot view;
blueprint sharing; capability DLC.

### Immediate next steps

1. Navigation shell (dock, rooms) with Expo Router: design doc first; the
   component gallery moves behind a development-only route.
2. The "Today" room as the first official blueprint, written as a `.room`
   file and drawn by the renderer.
3. Art direction for her room: mockups to choose a look, then the assets
   (her final figure, furniture, stickers) and the `image`, `shape` and
   `sticker` components it needs.
4. The platform `Money` type (design_building_system Appendix A), which
   replaces the interim `MoneyAmount` in formatting.
5. In parallel (technical prototype): validate the isolated engine, which
   replaces the interim logic layer and settles protocol v0.

### Open questions

**Gate (before enabling her scripts on iOS)**
- [ ] Confirm classification and permission with Apple: are her rooms 4.7 mini
  apps, 1.2.1 creator content, or neither? Do system capabilities behind
  sockets need 4.7.2 permission, and how is it obtained? (ADR-0001)
- [ ] Launch regions: China or overseas, which decides the review rules and
  data regulations.

**Technical prototype**
- [ ] Isolated engine: validate isolation (e.g. embedded QuickJS) and
  scheduling (separate thread) on React Native: performance, degree of
  isolation, precision of resource limits, limiting host API calls.
- [ ] Runtime semantics details: state ownership, lifecycle, the diff format
  for render descriptions.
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
- [ ] Dock details: number of slots, how often she may adjust it, what the
  house map looks like.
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
- [ ] The product's official name.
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

