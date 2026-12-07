# Her Scripts: She Writes Room Code

**Type:** New Feat
**Status:** In progress
**Priority:** High
**Date:** 2026-12-03
**Owner:** fullstack
**Related work:** `docs/in_process/plan_agent.md` (W9), `docs/design_agent.md` §2, §4.4, §4.5, §4.10, `docs/design_building_system.md` §7, §11, §12, §15, `docs/design_isolated_engine.md` §4.2–§4.4, §5.4, `docs/design_patch_log.md` §4, §5, `docs/design_her_view.md` §4.4, §4.6, `docs/ui/design_block_world.md` §4.10, `docs/design_data_layer.md` §5.8, `docs/decisions/ADR-0001-store-compliance.md`
---
## Part I — Requester Intent and Use Cases

Source: the author, in conversation on 2026-12-03.

- The demo should be cooler. What matters most is that she can change a page
  freely. She does not only use the components that exist; she also makes her
  own.
- The demo's last request should be wild: she makes the whole page look
  completely different.
- The author asked why she may not write code when the isolated engine exists.
  Told the reasons (Apple's answer is unknown; phone limits are unmeasured) and
  the risks, the author decided: open it, design first.
- What was offered when the author decided: on for the web now; on for Android
  after the phone measurements; off on iOS; consent for every code change; no
  wider data access; checks before it takes effect; undo takes the code and the
  picture back together, but not records already written.
- After the first draft the author changed two points:
  - **Code is hers.** The user does not manage it: she writes it and changes it.
    She only tells the user what works differently, and offers to undo it. This
    replaces "consent for every code change" above.
  - **Code and picture are not tied.** A change may be only picture or only code.
    The author doubts they can be matched one to one.
- **Data matters too (later on 2026-12-03).** In future she may keep the
  user's accounts or manage their time. Much information will be formatted and
  stored in data structures she creates. It must never be lost when things
  migrate or update.
- **Freedom over data (same day, after the data draft).**
  - Code and data structures belong together: she creates a structure, then her
    code uses it, for example for accounts.
  - She must not be forced not to delete data. She needs to be able to manage
    data. The answer is automatic rotating backups, which she can get things
    back from herself.
  - The user need not be told about this layer unless they want to know.
  - Her code may delete the user's tasks: code is an automated process. If
    something is deleted, there is a trash or a backup.
- Demo lines offered, not yet confirmed word by word: a fish tank game she
  draws and codes, where tapping a fish feeds it and finishing tasks earns
  food; then the whole page becomes a deep-sea submarine and the game still
  works.
---
## Part II — Plan Author Analysis and Proposed Design

This part is the plan author's (Claude's) proposal. The author approved it on
2026-12-03.

### 1. What exists and what is missing

| Part | Today |
|---|---|
| Running code safely: no network, no other rooms, limits, rollback | Built (engine §4.4, §5) |
| Room versions that contain the script | Built (patch_log §4.2); no change can edit it |
| Trial with a changed script | Built (engine §4.3), without any taps |
| A way for her to send code, `v-for` and event handlers as text | Missing |
| Checks on code | Missing |
| A way out when her code breaks a room later | Only Retry |
| Manual on code, and on `bind`, `on`, states, steps and frames | Missing |

Sandbox test (PRINCIPLES §2.2): every part below keeps a promise or reaches
outside the sandbox. No game logic or helper is added for her.

### 2. Where it is on

- One switch per platform (ADR-0001): **web on, Android off, iOS off**.
- Turning it on for the web before the phone measurements relaxes the roadmap
  gate. Android stays behind that gate and turns on in WD if it passes.
- The switch is read when she submits code and when a room opens. A room whose
  head holds her script opens as the existing unavailable placeholder where
  the switch is off.
- "Her script" means: the head's script differs from its blueprint's.
- Where it is off, `room.change` refuses the script ops below, and the manual
  leaves out the code chapter. Everything else still works.

### 3. How she writes it

Two operations join `room.change`. One call may hold only visual ops, only
script ops, or both. Nothing records which code belongs to which picture. The
one link is names: every name a page uses must exist in the script (§4). A call
that holds both is one version, so a new button and its function can arrive
together, and neither is left without the other.

```ts
| { op: 'script'; script: string }                   // the whole script
| { op: 'script.edit'; find: string; with: string }  // find must occur exactly once
```

- `room.view` gains the part `script`: the script as she would write it. The
  stored wrapper (first line and final `return`) belongs to the app. It is
  removed for her and rebuilt on submission from the names she declares.
- The patch stores the full resulting script, so applying it stays pure.
- Expressions are written as text: `bind`, interpolation `{{ }}` in text,
  `on`, `v-if`/`v-else-if`/`v-else`, `v-for` with `key`, and `v-model`. The app turns them into the
  stored tree with the compiler's own parser (`template/expr.ts`), loaded only
  when needed. This replaces "the app contains no expression parser" (engine
  §4.1). Stored trees do not change format.
- The views show expressions in the same text form.
- **Use without code.** `bind` and `on` may use names the room already has even
  where the switch is off.
- Not included: new rooms, new pages, blueprints, imports,
  new sockets. No timer is added, so no pomodoro yet.

### 4. Checks

After the existing layers 1 and 2, before layout:

1. The script parses; no import, export or top-level destructuring. Size up to
   32 KiB.
2. Every name used by any page exists in the script, and every handler names a
   function. This also applies to existing pages, so removing a function that a
   button uses is refused.
3. Every record type the code uses exists. The grants are made from them.
4. **Trial.** In a scratch runtime, from the room's saved state: load, open
   every page, then send each control on each page one event (tap, check, or
   input), each in a fresh scratch copy. An exception, a limit or a refused
   write is a finding with its line. Nothing is written or published.
   At most 40 controls are tried; the findings say how many were not.
5. Layout runs on all pages when the script changed, since any may look
   different.

The check's time limit becomes 15 s for a script change; 5 s otherwise.

Deferred, and said so in the manual: type checking, tests she writes, and a
second model's review. Building §12 keeps them as contract for the full
product; the showcase does not claim them.

The trial proves that code does not crash. It cannot prove that code does what
the user asked.

### 5. Telling the user, not asking

- A script op alone never makes a change major and never asks. The visual
  rules of her view §4.6 are unchanged, so redoing a whole page still asks.
- A call with a script op needs `tells`: one sentence on what works differently
  for the user. It is hers to word. The platform shows it in the existing notice
  under her message, marked "changed how it works", with **Undo** (design_agent
  §4.5). The promise that the user is told therefore does not depend on her
  mentioning it in chat.
- The user is never shown code or asked about it.
- This holds in turns she starts herself too. There the notice waits in the
  chat with Undo.

### 6. Limits while it runs

- Writes happen only in a turn started by the user's tap or input, at most 100
  per turn (data layer). Opening a room or waking never writes.
- Her script may create, change and remove records of any type its room uses.
  What it removes or overwrites can be got back (§9.2).
- Engine limits are unchanged. They fail one room and leave the others running.

### 7. When it breaks

- One failed turn: the room returns to its last good state, as now. The fault
  reaches her in her next moment, with the line, at most once per version.
- A suspended room whose head holds her script shows **Undo her change** next
  to Retry. It brings back the script from before her last script change and
  keeps the picture, when every name the pages use exists in that script. When
  one does not, it restores the whole version before that change, and says first
  that later changes to the picture go too.
- **Room state (`useState`).** It is kept across a script change by name. On an
  undo, redo or restore that changes the script, the old script is first tried
  with the saved state. If it fails, the room starts from that script's initial
  state, and **the saved state is set aside with its version, not deleted**.
  Returning to a script that can read it brings it back. Records are never
  touched. The user is told when this happens.

### 8. History

- The history accepts the script ops, from her only.
- Undo, redo and restore already carry the script, because a version is the
  whole document. A code-only or picture-only change is one step like any other.
- Saved layouts and Restore by the user are unchanged.
- Differences gain `script: boolean`, shown in the room history as "changed the
  code". It is also used for the notice under her message.

### 9. Data: hers to manage, the platform's to keep recoverable

Two owners (PRINCIPLES §2). What structures exist, what is kept, converted or
removed is hers. That it can be got back is the platform's, so it must not
depend on her care: her code cannot reach the trash or the backups.

Records are not part of a room version. Undo, restore and code changes never
change them.

#### 9.1 Structures come with the code

- `room.change` gains `type.put` and `type.remove`, in the same call as script
  ops. A room's code and the structures it uses arrive in one version-and-store
  transaction, or not at all.
- Types belong to the store, not to the room, so another room can use them and
  removing a room leaves them. A type has a permanent id; names are free.
- Field kinds: text, number, money (whole minor units and currency), date,
  datetime, duration, boolean, one choice, several choices, reference. Images
  come later.
- She may add, rename, change, hide and remove types and fields. `type.put` may
  carry `convert`, a function from an old record to the new one. It first runs
  in the sandbox over copies of all the records; she gets the counts and the
  records that failed, and decides whether to go on. The switch is one
  transaction.
- The host checks every write against the type and refuses wrong data whole.
- An update sets only the fields it names. Records from before a change that her
  code never converted stay readable to it as they were.
- The four built-in types are shared with the rest of the app. She may add fields
  to them, not change or remove the ones that exist.
- **No asking.** A room may use any type in the store. This replaces the
  manifest consent of building §10 and the schema consent of §11. The manifest
  stays, as a list the app makes from what the code uses. Scripts still have no
  network, so data cannot leave through them.

#### 9.2 Trash and rotating backups

- **Trash.** Removing a record, field or type moves it to the trash with its
  values. Overwriting a value, by code, a conversion or her tools, puts the old
  value there too, with when, which room and which code version.
  - Removed things are never dropped automatically. Only the user can empty the
    trash.
  - Overwritten values are kept for 90 days.
- **Backups.** The app copies the whole database, checks that the copy opens,
  and rotates: one before each change to structures or code (latest 20), one a
  day (14), one a week (8), one a month (12). Unchanged data makes no new copy.
  If a copy cannot be made, a structure change does not run; an ordinary write
  still does.
- **Getting back.** She has `data.history`, `data.backups` and `data.restore`:
  one record, one type, everything one code version changed, or everything. A
  backup is taken before a restore, so a restore can be undone too. Restoring
  one record or type leaves newer data elsewhere alone.
- App updates that migrate the store take a backup first, and do not run without
  one.
- If the database cannot be opened at launch, the app opens the newest good
  backup and keeps the broken file beside it. This one the user is told.

#### 9.3 What the user sees

- Nothing by default: no question and no notice for data work in this section.
- Settings gain "Data": the trash, backups, restore, "Export all data" and
  "Import". The trace shows everything.
- If the user asks her, she can answer from the history.
- Her own deletions in conversation (`records.write`) keep the author's rule of
  2026-11-28: she asks before deleting a user's record. Only code is freed here.

**What cannot be promised.** A lost phone, or a browser clearing its storage,
takes the backups with it, unless the system backup or an export has them. An
overwritten value older than 90 days remains only in the weekly and monthly
backups, and after a year in none.

### 9.4 Manual

- `rooms` gains `bind`, `on`, art `states`, `steps`, `frames`, and `$sky`.
- A new chapter `code`: what a script sees (engine §4.4), written as type
  definitions; state kept by name; store anything the user would miss as records, never in `useState`; no timers; writes
  only after the user acts; the trash and backups; what the checks do and do not prove; one small
  complete example.

### 10. The demo

Replaces the five lines in the earlier proposal. The rest of that proposal
(separate data, no network, exit at any time, start over) stands.

1. "Hi, who are you?"
2. "Remember three tasks: water the plants, read ten pages, take a walk."
3. "Make me a fish tank game: tapping a fish feeds it, a well-fed fish grows,
   and finishing tasks earns fish food."
4. "I want to live under the sea. Turn the whole page into a deep-sea
   submarine!"

- Line 3 shows the notice of what changed; line 4 also asks, because it
  redoes the page. The viewer ticks tasks and plays
  between lines. Undo takes the whole change back.
- Where the switch is off, line 3 is a version without code: a fish tank whose
  fish follow the share of finished tasks. So there are two recordings per
  language.
- Her bubbles and her code text come from the recording; the code really runs.

### 11. Steps and acceptance

| Step | Builds | Done when |
|---|---|---|
| S0 | Trash, rotating backups, restore (§9.2), settings "Data" | Code that rewrites and removes every task is fully undone; killing the app at each point of a write, backup or restore loses nothing; a damaged database opens from a backup |
| S1 | Text expressions, manual for `bind`, `on`, states, steps, frames | Real model draws an animated, data-bound piece in one try or after fixing findings |
| S2 | Script ops, view part, history, the notice | A refused change leaves the room as it was. Code-only, picture-only and mixed changes each make one version with the right notice; undo and redo carry the code |
| S3 | Checks and trial taps | One fixture per finding: syntax, unknown name, endless loop, crash on tap, invalid write |
| S4 | Way out, state reset, switch | A room that breaks after a later tap can be rescued; state that the old script cannot read does not block Undo; all off on Android and iOS |
| S5 | Rehearsal with the real model on the web | Both demo requests work; screenshots and cost shown to the author; whole-page change keeps task functions |
| D1 | Structures with code (§9.1): defining types and adding fields (data layer §4.1.1); changing, hiding, removing and `convert` are D2 | She adds an expense type and the code that uses it in one change; a failure in either leaves neither |
| D2 | Changing, converting and removing structures | Text amounts become money; a dropped field and type are restored by her from the trash and from a backup |
| D3 | Export and import | Export, wipe, import gives identical records, types and trash |

Order: S0–S4, D1, D2, S5, W9, D3. Code and structures belong together
(Part I), so both are built before the rehearsal. New rooms come later; until
then she builds in the rooms there are.

After S1 and S5 the author sees the result before the next step. W9 follows S5.

### 12. Doc amendments this needs

On approval, before code: engine §4.1, §4.2, §5.4; building system §10–§12;
block world §4.10; her view §4.2, §4.4, §4.6; patch log §4, §5; design_agent §2,
§4.4, §4.5, §4.10; data layer §2, §4.1, §5.2, §5.3, §5.5, §5.7, §5.8; roadmap gate; ADR for opening her scripts on
the web, amending ADR-0001 and ADR-0007's scope.

### 13. Open questions for the author

None.

### 14. Drafts: she sees a change before it takes effect

**Status:** approved. The contract is in design_agent §4.5.

**Problem.** `room.look` shows only what is in place. With the real model
(2026-12-04) she asked for consent first and looked afterwards. The fish were
too bright, but another change would have meant asking the user again.

**Mechanism.** She may keep a change as a draft, look at it, correct it, and put
it in place. She chooses whether to use one. Nothing requires a draft or a look.

```ts
room.change { …as today, draft?: 'new' | 'keep' | 'use' }
room.look   { …as today, draft?: true }
room.view   { …as today, draft?: true }   // units, map, relations, blocks, script
```

| She writes | What happens |
|---|---|
| `room.change` without `draft` | As today |
| `draft: 'keep'` | Every check runs, as today. If it passes, the change is kept, and nothing else: no consent, no notice, no version, no backup. A room has one draft; `keep` again adds these ops to it |
| `room.look` or `room.view` with `draft` | The room as it would be |
| `draft: 'use'` | Puts the whole draft in place, with further `ops` if she gives any. Checks, consent, `tells`, backup, notice and version are as today. The user is asked once, about the whole |

- **She does not write it twice.** `use` with empty `ops` is enough. Corrections
  are only the ops that differ. This is why `keep` is not a flag that tries and
  forgets.
- **Names.** All calls of a draft share one patch id, so `new.1` means the same
  thing in each of them. A new thing takes a number not used yet.
- **Code.** A draft holds at most one script: `script.edit` reads the draft's
  script, and the result replaces the script op.
- **Where it stays.** The draft is stored on the device, one per room, so that
  consent given after a restart still finds it. `use` fixes what it puts in
  place: the ops the user is asked about are the ops that run. A later `keep`
  goes on from a copy with new names.
- **How it ends.** It ends when it is used, when she
  starts over with `draft: 'new'` (which keeps these ops as a fresh draft), or when
  the room gets another version. Declined, it stays, so that she
  can correct it. In the last case her next call says `stale`
  and names the new version. A draft is never put in place by itself.
- **The user** sees nothing of a draft, and their page does not change.
  `acts` run in a scratch copy of the draft, with the room's own state.
- **Failures.** A refused `keep` leaves the draft as it was and counts as a
  failed change (three in a turn, as today).

**Limits.** This gives her the chance to see and correct. It does not give her
taste. A draft costs one more call for each look and each correction.

**Done when:**

1. A kept draft changes no version, page, record or state, and asks nothing.
2. A look at a draft shows its art, its code and its acts; a look without
   `draft` shows the room as it is.
3. Two keeps and one use make one version, with the same content as one change
   holding all their ops, and one Undo takes it all back.
4. Consent after a restart puts in place exactly what was asked about.
5. A change by the user in between makes the draft stale and loses nothing of
   theirs.
6. With the real model: the same fish tank request. Shown to the author: whether
   she used a draft unasked, the pictures, and the cost.

**Docs to amend on approval:** design_agent §4.5 and §4.6, her view §4.3 and
§5.1, patch log §5.2, the `rooms` manual chapter.

---
## Track

### Draft
**Date:** 2026-12-03
**Author:** Claude
**Change:** Wrote the proposal after the author decided to open her scripts, design first.
**Result:** Waiting for the author's review.
**Next:** On approval, amend the design docs (§12), then S1.
---
### Author's review of the draft
**Date:** 2026-12-03
**Author:** Claude
**Change:** Removed consent for code and the code display; she tells the user through `tells` and the undo notice. Stated that code and picture are independent and linked only by names; the way out keeps the picture when it can.
**Result:** Waiting for the author's go-ahead.
---
### Data requirement
**Date:** 2026-12-03
**Author:** Claude
**Change:** Added §9.1–§9.3 for the author's requirement that data she structures is never lost. Corrected the draft: state that old code cannot read is set aside instead of reset away, and records her code changed can be put back.
**Result:** Waiting for the author's go-ahead.
---
### Freedom over data
**Date:** 2026-12-03
**Author:** Claude
**Change:** Rewrote §6 and §9 on the author's decision: structures come with code, she may change and delete data freely and unasked, and the platform keeps a trash and rotating backups she can restore from. The earlier entry's limits are superseded.
**Result:** Waiting for the author's go-ahead.
---
### Approved; S0 started
**Date:** 2026-12-03
**Author:** Claude
**Change:** The author said to start. S0 takes a room's writes back by room and time; by code version follows with S2. Restoring a backup never removes records made since. WD must exclude `backups.db` from Android's 25 MB cloud backup and check a damaged database on a phone.
**Result:** S0 contract written in design_data_layer §5.11 and design_agent §4.5.
---
### The demo script replaced
**Date:** 2026-12-06
**Author:** Claude
**Change:** The author replaced the demo of §10 (fish tank, deep-sea page) with "Saturday game night" in design_agent §4.10 (0.8.0), which now owns the demo's script and recordings. §10 is superseded.
**Result:** W9 follows design_agent §4.10.
