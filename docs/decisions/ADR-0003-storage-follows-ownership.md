# ADR-0003: Where data is stored follows who owns it

**Status:** Accepted
**Date:** 2026-11-23
**Deciders:** project author (human), with Claude
**Related:** `docs/SPEC.md` §4, §5, §11; `docs/design_building_system.md` §10; `docs/design_data_layer.md`; `docs/in_process/plan_roadmap.md`

## Context

The app holds two very different kinds of data:

1. **The user's data:** notes the user writes, and everything the user enters
   through rooms (tasks, checklists, expenses, flashcards).
2. **Her data:** her character, diary, private notes and layer-4 memory
   (SPEC §5), which shape who she is.

Some data sits between them: the chat log (a shared record and the raw
material of her memory), the code she writes and her blueprint book, and her
public notes (hers, but readable by the user at any time and handed over when
she leaves).

Constraints:
- The SPEC promises that layer 4 is never exported, that her diary and
  private notes unlock only under conditions, and that they leave with her
  when she resigns. **Anything stored on the user's device cannot be kept
  from the device's owner**: a key stored beside the data protects nothing
  against a determined user.
- Her mind already runs in the cloud: every conversation calls an LLM, memory
  weaving during sleep is a server batch job, her life while the user is away
  and her proactive contact are scheduled there, and fine-tuning may follow.
- The user's records are promised never to be lost, must stay usable without
  a network (SPEC §11.9), and are the most privacy-sensitive data the user
  enters.
- There is no backend yet; its stack and region are undecided
  (plan_roadmap: launch regions).

## Options considered

### Option A — Everything on the device
- Pros: strongest privacy story; works offline.
- Cons: her secrets (layer 4, locked diary, private notes) become readable by
  the user; memory weaving and proactive contact must upload everything
  anyway; she does not survive a new phone.

### Option B — Everything in the cloud
- Pros: one source of truth; simple multi-device.
- Cons: the user's records leave the device for no functional reason;
  offline use breaks; the privacy promise is hardest to make.

### Option C — Storage follows ownership
- Pros: each side's promises hold where they can be enforced: the user's
  records stay on the device, her mind stays where only the platform can read
  it. The privacy promise is simple: "your data is on your phone; she sees
  what you tell her and what you let your rooms share with her."
- Cons: two stores and a boundary between them; deletions on the device must
  reach the server (layer-4 entries record their sources, SPEC §5); the
  device is a single point of loss until our own backup exists.

## Decision

Option C.

| Data | Owner | Source of truth | Copies |
|---|---|---|---|
| Notes the user writes; records entered through rooms; room state | The user | The device | OS backup now; our encrypted backup later |
| Rooms and their history: versions, saved layouts, pins ([ADR-0006](ADR-0006-room-history-snapshots.md)) | The user | The device | OS backup now; our encrypted backup later |
| Her character, diary, private notes, layer-4 memory | Her | The server | The device receives only what the user may see, when they may see it |
| Chat log | Both | Both | The device copy is the user's record (exportable); the server copy feeds her memory. Deleting on either side deletes on both |
| Her code and blueprint book | Her | The server (written and checked there) | The device keeps installed room packages, which work offline |
| Public notes | Her (user-readable) | The server | Cached on the device for offline reading |

1. This decision covers where data lives. The on-device data layer is
   designed now (`design_data_layer.md`); server-side storage is designed with
   the chat and memory system, once the backend exists.
2. The first version relies on the operating system's app-data backup
   (iCloud on iOS, Google Auto Backup on Android). The device store keeps a
   change log so our own end-to-end encrypted backup can be added later
   without changing the data model.
3. She reads the user's data only through the device: what a room is
   permitted to share, or what the user brings into conversation. The device
   decides what leaves it.

Compatible with PRINCIPLES.md §2: where data lives and who may read it are
platform promises, not her choices.

## Consequences

- "Data is never lost" holds only as far as the OS backup reaches until our
  own backup ships. Android's Auto Backup caps an app at 25 MB and runs only
  when the user has backup turned on; large files (images) must live outside
  the database and are not covered.
- The server stores sensitive inferred data; access requests under PIPL,
  GDPR and similar laws follow SPEC §5's approach. Server region depends on
  the launch-region decision.
- Deleting chat on the device must propagate to the server, where
  impressions distilled from it are rewoven or removed. What the user sees:
  a deletion made offline takes effect on the device at once and reaches
  the server when online; restoring an older backup never brings back chat
  that was deleted and synced. The protocol belongs to the chat design.
- The device never stores layer 4 or locked diary and private-note content.

## Why the rejected options were rejected

- **A (all on device):** cannot keep her secrets from the device's owner, and
  her mind runs in the cloud regardless.
- **B (all in cloud):** moves the user's records off the device with no
  functional gain, and breaks offline use and the privacy promise.
