# Priority Board

**Snapshot date:** 2026-12-22

> Single source of truth for active prioritization (the installer stamps the
> snapshot date). Refresh at sprint milestones: update the rows and the
> snapshot date together — Tier 2 fails when the snapshot lags recorded events.
> Plan-doc conventions: see ../skill/in_process_plan_format.md

## Active priority table

| Doc | Priority | Status | Next action |
|---|---|---|---|
| [plan_block_world.md](plan_block_world.md) | High | In progress | `docs/ui/design_block_world.md` 0.1.4 approved for implementation (Skia, ADR-0005). Next: block catalog v0 and pack v0 (settle edge and join rules), then the block renderer, starter layout, and the rebuild (§9 steps 5–6). Room history, undo and saved layouts belong to plan_patch_log. |
| [plan_patch_log.md](plan_patch_log.md) | High | In progress | Room history: rooms copied from blueprints, linear content-addressed snapshots, undo/redo, restore, saved layouts (ADR-0006). `docs/design_patch_log.md` 0.3.0: storage, opening rooms from their history, reloading open rooms and a dev page are built (`codex/room-history`). Next: arrange mode, notices and her action pipeline use it, with the block world rebuild. |
| [plan_agent.md](plan_agent.md) | High | In progress | Showcase brain (ADR-0007): an on-device BYOK agent ported from Codex. W1–W10 built on web, including the scripted demo (W9) and the Anthropic, Gemini and OpenAI-compatible adapters with a provider picker (W10); the repository is public, with LICENSE, NOTICE and README. The first phone pass (WD) led to fixes, a debug view of her memory, a page to reword her prompts, her diary and the archive (2026-12-21). Next: check those on the phone, settle the package name and signing key, then the rest of W11 (git-history audit, demo video). |
| [plan_her_scripts.md](plan_her_scripts.md) | High | In progress | She writes room code, web first. Approved 2026-12-03; S0 (trash and backups) first. W9 follows. |
| [plan_feel.md](plan_feel.md) | High | In progress | Keep pages ready, limit work to affected areas, give controls immediate feedback and selectable default sounds, and unify the glass bar. F0 has run on the phone. The answer is [design_world_engine.md](../ui/design_world_engine.md); its prototype passes on the phone but for opening and for swiping while a room is prepared. Next: the author runs the reworked one; then rooms are kept on disk, so that opening does not wait, and the dock places move over. |
| [plan_obsidian.md](plan_obsidian.md) | Medium | In progress | She searches and reads the user's Obsidian vault on Android and, if allowed, writes notes of her own. O1, the native module and its check page, is written. Next: the author runs the page on the phone, then O2, reading. |
| [plan_roadmap.md](plan_roadmap.md) | High | In progress | Art direction chosen (pixel blocks, see plan_block_world). In parallel, measure the engine on a physical Android phone before setting limits, and validate the iOS build. |

## Completed — kept for history, do not maintain

(nothing yet — when a plan lands, move its row here as a bullet that links the
plan file and gives a one-line outcome)

## Superseded sections still living in active docs

The 2026-11-25 instrument-only preference in [plan_roadmap.md](plan_roadmap.md)
has been revised for interaction sounds. The approved music contract still
applies pending design review.

| Doc | Sections |
|---|---|
| [plan_roadmap.md](plan_roadmap.md) | Part I, room change animation and sound, only the exclusion of curated interaction effects. See [plan_feel.md](plan_feel.md) Part I. |

Superseded by `docs/ui/design_block_world.md` (ADR-0004). They describe the
running code until the block renderer lands (plan_block_world §9 steps 5–6),
then they are rewritten.

| Doc | Sections |
|---|---|
| [design_visual_system.md](../ui/design_visual_system.md) | §4.1, §4.3, §4.4, §5, §6.1, §6.2 |
| [design_renderer.md](../ui/design_renderer.md) | §4.4; §5.3 canvas |
| [design_navigation.md](../ui/design_navigation.md) | §5.4 dock look; §5.6 her figure's art |
| [design_i18n.md](../ui/design_i18n.md) | §4.4 font column |
