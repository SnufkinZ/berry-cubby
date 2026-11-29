# ADR-0007: The open-source showcase runs an on-device general agent ported from Codex

**Status:** Accepted
**Date:** 2026-11-28
**Deciders:** project author (human), with Claude
**Related:** `docs/design_agent.md`; `docs/SPEC.md` §5, §8, §9, §11; `docs/decisions/ADR-0003-storage-follows-ownership.md`; `docs/design_building_system.md` §11, §12, §15

## Context

Her real mind is the long-term product: memory with forgetting, beliefs,
a subconscious, a body with fatigue, personality as process parameters. It is
large, slow to build, and the author keeps it closed source. Meanwhile the app
around her (rooms, blocks, room history, records, the dialog) is far enough
along that it needs a brain to show the core loop working. The SPEC loop is:
chat, she remembers, she places something, you use it, she responds.

The author's decisions on 2026-11-28:

1. Build a general agent now, in the style of Codex or Claude Code, so that
   the app's loop runs end to end.
2. The early version is **open source and is used only for interviews and an
   early showcase**. There is no billing and no official release.
3. The user enters their own API key in the app. There is no cloud service.
4. The agent system follows the open-source Codex CLI (`openai/codex`,
   Apache-2.0). Providers stay open: GPT, Claude, Gemini and open models
   such as Kimi are supported through one model interface. Only GPT is
   verified with a key; the others are supported in format only.
5. The real mind system stays closed and is not part of this repository.

## Options considered

### Option A — Wait for the real mind
- Pros: no throwaway brain; the first brain users see is the real one.
- Cons: the app has nothing to show for months, and the building system's
  biggest risk (can an LLM build good rooms from blocks?) stays untested.

### Option B — A server-hosted general agent
- Pros: matches ADR-0003's "her mind on the server"; keys stay off devices.
- Cons: needs hosting, accounts and a cost model. It cannot be open-sourced
  as a self-contained app, and none of that is wanted for a showcase.

### Option C — An on-device general agent with the user's own key, ported from Codex
- Pros: runs today with no backend, and a visitor needs only a key (or the
  demo mode). It reuses a production agent architecture: turn loop,
  Responses API client, tool router, compaction and two-phase memory. It
  tests the building system against a real model. A thin `Mind` interface
  lets the closed mind replace it later.
- Cons: it is a second brain that will be replaced. It departs from several
  SPEC rules for the showcase build (see Consequences). Keys live on the
  device.

### Option D — Write an agent loop from scratch
- Pros: no license obligations; fitted to her from the start.
- Cons: it re-discovers what Codex already solved, such as pairing tool calls
  with outputs, compaction, retries, streaming and memory consolidation. It
  is a weaker interview story than a deliberate transplant.

## Decision

Option C. The showcase build's brain is the general agent specified in
`docs/design_agent.md`. It runs on the device, calls the provider the user
chose with the user's own key through one provider-neutral model interface,
and follows the architecture of Codex CLI. Any code
translated from Codex keeps Apache-2.0 attribution: a NOTICE in the agent's
code directory naming the upstream commit, plus a line in the README.

It stays compatible with PRINCIPLES.md:

- **§1 (decoupling).** The app talks to her only through the `Mind`
  interface, never to the agent's internals. Swapping brains changes one
  binding.
- **§2 (mechanism ours, content hers).** Every tool is a mechanism. What she
  says, which notes she keeps and what she builds stay hers. The agent adds
  no domain logic that her rooms could hold.

## Consequences

- **SPEC departures, showcase build only.** SPEC is unchanged and still
  describes the product.
  - §5: there is no layer 4. Her memory is external only: notes, diary, chat
    log, and a summary of what she knows about the user. All of it is
    readable on the device.
  - §8: crisis detection is a small on-device detector (rules plus the
    provider's moderation endpoint). The helpline guarantee still holds, but
    a fork can remove it.
  - §9: there are no quotas or fatigue. An optional daily spending cap
    protects the user's own key.
  - ADR-0003's "her mind on the server" does not apply to the showcase. It
    still governs the product. Nothing here is a server design.
- **Nothing of the closed mind enters this repository.** That covers its
  designs, prompts and parameters. The author's drafts stay in gitignored
  `local_notes/`.
- **The `Mind` interface is the durable part.** Changing it later means
  changing the app's shell and this agent together.
- **License** (the author's decision, 2026-11-28):
  - The code is Apache-2.0. That matches Codex, so ported files keep their
    notices without a second license. It also grants no trademark rights.
  - Art assets (block types, materials, style packs, character art, fonts'
    use) are **all rights reserved**, for this project's showcase only. The
    README and a notice in each asset directory say so.
  - Copying Codex code or prompt text means keeping its license and stating
    changes. The README credits Codex either way.
- **Name.** The product is **BerryCubby** (the author's decision,
  2026-11-28). It replaces the codename Strawberry across the repository.
- **Keys on the device.** The key is kept in the OS secure store. It must
  never appear in logs, traces or history (design_agent §6).

## Why the rejected options were rejected

- **A:** a demo cannot wait for the hardest part of the product.
- **B:** a backend is exactly what the showcase exists to avoid, and it
  cannot be open-sourced as one runnable app.
- **D:** it spends weeks re-deriving a production loop that can be ported,
  and it makes a weaker case in interviews.
