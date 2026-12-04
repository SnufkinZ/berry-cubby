# Architecture Decision Records (placeholder)

> Installs as `docs/decisions/CLAUDE.md`. Keep it a `CLAUDE.md`, not a README.
> Use `ADR-template.md` (in this folder) for each new record.

This directory records significant decisions that should survive beyond the
changelog.

- Changelog entries answer: **what changed?**
- ADR entries answer: **what was considered, what was accepted or rejected, and why?**

Use an ADR when reversing the decision later would require re-reading more than
one design document, or when a rejected proposal is likely to look attractive
again to a future AI session. Numbered sequentially: `ADR-0001-<slug>.md`.

```
docs/decisions/
|-- CLAUDE.md                        # this map
|-- ADR-template.md                  # template for new ADRs
|-- ADR-0001-store-compliance.md     # store review: MVP without her scripts, per-platform script switch
|-- ADR-0002-isolated-engine-quickjs.md # QuickJS (quickjs-ng) as the isolated engine; rejected: second Hermes, WebView
|-- ADR-0003-storage-follows-ownership.md # user's data on the device, her mind on the server; rejected: all local, all cloud
|-- ADR-0004-pixel-block-art-direction.md # official 3pt blocks with materials; rejected: hand-drawn components, image generation, her colours
|-- ADR-0005-skia-block-canvas.md   # Skia draws the block canvas, nearest-neighbour; rejected: RN Image, native per platform
|-- ADR-0006-room-history-snapshots.md # rooms keep linear content-addressed snapshots; rejected: operation log replay, full snapshots, undo stack, CRDT
|-- ADR-0007-showcase-general-agent.md # open-source showcase: on-device BYOK agent ported from Codex; rejected: wait for the mind, server agent, from scratch
`-- ADR-0008-her-scripts-on-the-web.md # she writes room code, web on first; rejected: wait for measurements, consent per code change
```
