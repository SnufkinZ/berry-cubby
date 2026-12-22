# In-Process Docs (placeholder)

> Installs as `docs/in_process/CLAUDE.md`. Keep it a `CLAUDE.md`, not a README.
> One companion file installs alongside this one (shipped in this folder as
> `in_process__priority.md`): `priority.md` — the priority board.

This directory holds **active planning documents** — things being decided,
designed, or implemented but not yet stable enough to live in a `design_*.md`.
Once a plan is implemented and its design docs are synced, the plan moves to
`docs/changelog/` or is deleted. **A plan is temporary scaffolding, not a
permanent record** — never leave a plan and a design doc both describing the same
contract (the design doc is authoritative).

- **What to do next:** `priority.md` — single source of truth for active
  prioritization. Every top-level `plan_*`/`problem_*` doc must be referenced
  there (Tier 1 enforces this).
- **How to write a plan doc:** `../skill/in_process_plan_format.md` — standard
  head (`Type/Status/Priority/Date/Owner`) + append-only `## Track` section
  (Tier 1 enforces this).
- **While coding, no doc journal:** the uncommitted diff is the record of *what*
  changed. Only the *why* and what was deliberately left open go into the
  owning plan doc (or an ADR); design docs are written once, at the end, on
  command (`../skill/document_maintenance.md`).

```
docs/in_process/
|-- CLAUDE.md        # this map
|-- priority.md      # the priority board
|-- plan_roadmap.md  # phases, MVP scope, open questions
|-- plan_block_world.md # pixel blocks as the visual system (ADR-0004)
|-- plan_patch_log.md   # room history: versions, undo/redo, restore, saved layouts
|-- plan_agent.md       # showcase agent (ADR-0007): work units W1–W11
|-- plan_her_scripts.md # she writes room code: draft for review
|-- plan_feel.md        # no waiting, touch feedback, sound, one glass bar: draft for review
`-- plan_obsidian.md    # she reads the user's Obsidian vault, and writes notes of her own
```
