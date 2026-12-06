# docs — the source of truth

Documentation is the source of truth for this project; code is one
implementation of it. All docs here are written in English.

```
docs/
|-- CLAUDE.md               # this map
|-- SPEC.md                  # the product: character, relationship, memory, safety, business, first milestone
|-- PRINCIPLES.md            # design principles: decoupling + "mechanism ours, content hers"
|-- design_building_system.md # how she builds UI and mini-apps: templates, runtime, data, quality (L2, no code yet)
|-- design_isolated_engine.md # room script engine: QuickJS runtimes, turns and rebuild; iOS acceptance and device limits pending
|-- design_data_layer.md    # on-device store: records, persisted room state, db socket, per-turn transaction
|-- design_patch_log.md     # room history: snapshot versions, undo/redo, restore, saved layouts, pins (storage built)
|-- design_agent.md         # showcase brain: on-device BYOK agent ported from Codex — Mind interface, turn loop, tools, memory (approved)
|-- design_her_view.md      # her view of a room, the 3-layer checker and the small/major classifier (approved)
|-- design_music.md         # her music: ABC scores, official instruments, music wall, score sheet, `music` socket (approved)
|-- WORKFLOW.md             # the human-AI collaboration contract
|-- design_doc_sync.md      # how docs and code are kept in agreement (the 4 tiers)
|-- ui/                     # design docs for the app's UI layer (visual system, i18n)
|-- changelog/              # what changed — one file per design doc, mirroring versions
|-- decisions/              # ADRs — what was considered and why (accepted/rejected)
|-- in_process/             # active plans not yet stable enough to be a design_*.md
|-- audit/                  # semantic-drift audit reports (Tier 4)
`-- skill/                  # authoring skills — how to write a design doc, a plan, keep docs synced
...
```

Module design docs (`design_*.md`) take `SPEC.md` and
`design_building_system.md` as upstream. Each subdirectory carries its own
`CLAUDE.md` explaining its slot.
