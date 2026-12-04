# ADR-0008: She writes room code, on the web first

**Status:** Accepted
**Date:** 2026-12-03
**Deciders:** project author (human), with Claude
**Related:** ADR-0001, ADR-0007, `docs/in_process/plan_her_scripts.md`, `docs/design_agent.md` §4.5, `docs/design_data_layer.md` §5.11

## Context

ADR-0001 put her scripts behind a per-platform switch, and the showcase
(ADR-0007) left them out. The isolated engine that runs room code exists. The
author wants her to change rooms freely: not only how they look, also how they
work.

## Options considered

### Option A — Keep scripts off until the phone measurements
- Pros: nothing is opened before it is measured.
- Cons: on the web the engine is already in use for the official rooms' code,
  and the showcase cannot show her making things that work.

### Option B — Open it with consent for every code change, showing the code
- Pros: the user decides each time.
- Cons: the user cannot judge code, and it makes her work the user's work.

### Option C — Open it on the web; code is hers, and she tells what changed
- Pros: her freedom; the user hears it in plain words and can undo it.
- Cons: the checks prove that code does not crash, not that it does what was asked.

## Decision

Option C. Web on, Android off until it passes the phone measurements, iOS off
until Apple answers (ADR-0001). Code is hers: she writes and changes it, unasked.
She tells the user what works differently, with Undo. Code and picture are not
tied; names are their only link. Her code may change and delete any record its
room uses. What makes that safe is recovery: trash, earlier values and rotating
backups her code cannot reach.

Compatible with PRINCIPLES §2: what the code does is hers; isolation, limits and
recovery are the platform's.

## Consequences

- Building system §10 and §11's consent for manifests and schemas, and §12's
  type checks, tests and second review, stay the full product's contract; the
  showcase does not claim them.
- The rule that she asks before deleting a user's record in conversation stays.

## Why the rejected options were rejected

- A: waits for a measurement that says nothing about the web.
- B: the author does not want the user to manage code.
