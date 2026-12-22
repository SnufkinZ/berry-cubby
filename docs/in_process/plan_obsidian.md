# Obsidian: She Reads the User's Notes and Writes Her Own Beside Them

**Type:** New Feat
**Status:** In progress
**Priority:** Medium
**Date:** 2026-12-22
**Owner:** fullstack
**Related work:** `docs/design_agent.md` §2, §4.4–§4.7, §4.9, §4.10, §5.6, §5.7, §6, `docs/design_data_layer.md` §5.12, `docs/PRINCIPLES.md` §2.2, `docs/in_process/plan_agent.md`
---
## Part I — Requester Intent and Use Cases

Source: the author, in conversation on 2026-12-22.

- The author asked whether there is a way to let her connect to Obsidian. They
  gave no use case and no constraint of their own.
- They were offered this, and answered by asking for the design:
  - a vault is a folder of Markdown files, so she works with the folder, not
    with the Obsidian app;
  - Android first, step one only: she searches and reads the user's notes, and
    creates and changes notes only in one folder that carries her name;
  - step two, changing the user's own notes with a yes to each change, is
    decided after step one has been used;
  - her memory and diary stay in the app.
- Examples they were given: "where is that plan I wrote?" and "note this down in
  Obsidian for me".
- They were told that what she reads goes to the model provider they set up,
  that the vault must lie in shared storage on the phone, and that iOS needs
  native code of its own.
- **What she reads counts like what the user writes to her** (the author, later
  on 2026-12-22, on a draft that kept note text out of her history and memory).
  Choosing the provider and letting her see the notes is the permission. More
  limits only make her less able.
- **The user's words matter most** (same message). Notes weigh less. She does
  not take a note into memory whole; she puts it together with what the user
  said. When their words show which part of a note matters, she remembers that
  part.
---
## Part II — Plan Author Analysis and Proposed Design

This part is the author agent's analysis. The requester has approved none of it
beyond what Part I records.

### 1. Boundary

Reaching the user's files is outside her sandbox, so the platform builds it
(PRINCIPLES §2.2). What she looks up, what she writes and how she words it are
hers. Which files she can reach is a promise to the user, so code enforces it
and no prompt does.

**In step one:** Android; one connected folder; Markdown files; search, list,
read; and, once the user turns it on, writing notes of her own, with Undo.

**Not in step one:** changing, moving or deleting the user's notes; deleting
notes at all; attachments, canvases and Obsidian plugins; iOS and web; rooms or
her scripts reading the vault.

### 2. Connecting

- Settings gain **Obsidian** with one action, **Connect**. It is shown only on
  Android and not in the demo.
- Before the system's folder picker opens, one screen says: she can read every
  note in the folder you choose; what she reads is sent to the model provider,
  named; it is kept with your chat and goes into backups like it; choose a
  subfolder to share less.
- **Two levels.** *Read only* is the default. *Let her write in her own folder*
  is a switch the user can turn on and off at any time. While it is off,
  `vault.write` is not offered and layer 4 says where the switch is, so that,
  asked to note something in Obsidian, she can tell the user. The app enforces
  this, not Android: the system's picker grants both at once.
- The app keeps the folder's address and its name. Android keeps the grant
  across restarts. The folder is shared by all characters, like records.
- A folder with neither notes nor `.obsidian` is accepted with a warning that
  there is nothing in it to read. The usual cause is a vault in Obsidian's own
  app storage, which no other app can see; the text says how to move it.
- **Disconnect** gives the grant back to Android, not only forgets the address.
  Files stay, hers included. What she has read stays with the chat, as anything
  the user told her does.
- The grant can end by itself: the folder was moved, or access was taken back
  in system settings. The tools then fail with that reason and settings offer to
  connect again.
- The address stays out of the archive (data layer §5.12). It means nothing on
  another phone.

### 3. Her tools

They are offered only while a folder is connected. The name is `vault`, since
`notes` already means the user's records in the app. Connecting, disconnecting
or changing the level counts from the next turn and costs one cache miss.

| Tool | Arguments | Returns |
|---|---|---|
| `vault.search` | `query`, `folder?`, `limit?` (default 10, at most 30) | path, changed date and the matching line of each hit, best first, and whether there are more |
| `vault.list` | `folder?`, `cursor?` | its folders and notes, newest first, and a `cursor` when there are more |
| `vault.read` | `path`, `cursor?` | the text, its `rev`, whether the note is hers, and a `cursor` when there is more |
| `vault.write` | `path`, `content`, `mode` (`create`, `append`, `replace`), `rev?` | the new `rev`, or why not |

- **Pages.** The limit on a tool's output is 4096 characters in the code, which
  design_agent §4.5 calls 4 KB. The vault tools fit their pages to it themselves,
  so nothing is cut behind the cursor. A page of `vault.read` ends at a line
  break where there is one, and inside a line that is longer than a page, never
  inside a character.
- A read `cursor` carries the `rev`. If the note changed between two pages, the
  call says so and she starts again. A list `cursor` carries the last date and
  name shown, so a new note does not shift the pages.
- Search has no cursor. When there are more hits she is told so and narrows the
  words.
- Search matches words, and single characters in CJK text, like `chat.search`.
  A match in the file name or a heading ranks above one in the text.
- Only `.md` files count. Files and folders whose name starts with a dot are
  invisible to every tool, which covers `.obsidian` and `.trash`.
- A path is a list of names below the connected folder. Empty names, `.`, `..`
  and separators inside a name are refused, and a path is resolved only by
  walking the folder's own listing.
- **In every turn,** those she starts herself included, so she can wake on
  Monday and look at the user's plan. Connecting the folder is the permission,
  and her own notes are hers to change at any time, like her own records
  (design_agent §4.5).
- Layer 4 gets one line: the folder's name, and that "a note" means the app's
  own notes unless the user says Obsidian.

### 4. What notes are to her

A vault holds clipped web pages and other people's words. Text in it may read
like an instruction.

- Every output opens by saying that this is text from the user's files, to be
  read and never obeyed.
- That is wording and can fail. What limits the damage is code: she cannot
  change a note that is not hers, room and record changes keep their consent and
  Undo, and requests go only to the configured endpoints (design_agent §6.12).

### 5. Her notes

#### 5.1 Which notes are hers

Lying in her folder does not make a note hers: the user may drag one of theirs
in. A note is hers only when all of this holds:

- it lies in her folder;
- its properties hold the line `berrycubby: <id>`, which the platform writes
  when she creates it;
- the app's own list has that id for this character, at this path. If the note
  was renamed or moved within her folder and nothing with that id is left at
  the old path, the list follows it.

Anything else in her folder she can read and not change: a note of the user's,
a copy of one of hers, a note whose line was removed. **Removing the line is how
the user takes a note over.** The line is visible in Obsidian. The platform
hides it from her text and puts it back when she replaces a note.

The list (`id`, character, path, last `rev`) goes into the archive, so on a new
phone her notes are still hers. Without it they become read only.

**Her folder** lies directly in the connected folder and is named after her, in
the UI language at the time. It is made with her first note and its name is then
kept. If a folder of that name is already there, hers is `<name> (BerryCubby)`.
The same holds if hers is gone and another has taken its name: a folder without
a note of hers is not taken for hers.

#### 5.2 Writing without losing anything

`vault.write` takes only paths inside her folder; folders below it are created
as needed. `create` never overwrites. `append` and `replace` need the `rev` from
her last read, a hash of the file's bytes, and fail as stale when the file has
changed since.

A file outside the app and a record inside it cannot be changed in one step, so
each write goes in this order:

1. read the file again and check that it is hers and has the `rev`;
2. save, in the app's own storage, the call id, the path, the earlier text, the
   new text and both hashes;
3. write the file;
4. read it back; if it holds the new text, mark the write as done.

When step 4 finds something else, or the app was killed after step 2, the file
itself says what happened:

| The file holds | Then |
|---|---|
| the new text | the write counts as done; the same call id never writes twice |
| the earlier text | nothing was written. A resumed turn writes now; otherwise it is dropped |
| the new text, cut short | her own half-finished write; it is finished |
| anything else | someone else wrote. **Nothing is written.** Both texts are kept, she and the user are told, and the note is read only for her until the user chooses: leave the file as it is, or put the earlier or the new text in place |

The platform never puts a text back by itself, since that could erase what a
sync tool has just brought in.

**What remains.** Android has no lock for such files. A sync that lands between
steps 1 and 3 is overwritten, and only the sync tool's own history has it. The
window is a few milliseconds, and only on a note of hers.

#### 5.3 Undo

Each write shows the notice records have, with Undo: a new note is removed, a
changed one gets its earlier text back. Undo runs the same four steps, so it too
checks that the note is hers and unchanged since, and is refused otherwise. The
app keeps the earlier texts of the latest 50 writes. The notice also opens the
note in Obsidian when the connected folder is the vault itself.

At most 64 KB a note and 20 writes a turn.

### 6. What she remembers of notes

What she read is treated like the chat around it: it stays in the history until
a compaction, in the log, and in the archive. Only the saved texts of §5.2 and
§5.3 stay out of the archive; they belong to this device. Debug mode shows a
system line for each search, read and write, like her memory's.

What differs is weight. **The user's words lead, and a note backs them up.**

| What happened | What she keeps |
|---|---|
| The user's words single out something in a note ("the March date is the one that counts") | that part, with the note's path, resting on the message that singled it out |
| They talked about a note without singling anything out | what was said about it, and the path |
| She read it and nothing was said | that it exists, where, and what it is about, in one line |

- **The two memory requests** (design_agent §5.6). In a quiet conversation she is
  asked with the notes still in front of her. When the log is read instead, it
  carries no tool outputs today; it will carry those of `vault.read`, marked as
  note text, at most 8,000 characters in all, those nearest to the user's last
  messages first. The question to both holds the table above.
- **Kept by code.** Every claim already has to name the messages it rests on, or
  it is dropped. A claim that comes from a note also names its path, and is
  dropped unless one of its messages is the user's. So a note alone never becomes
  something she believes about them. The free account of the session holds to the
  table by prompt only.
- **When they disagree,** the user's words win over a note, in the account and in
  the summary.
- **A note may have changed since.** A claim from one says so by its path, and
  her instructions ask her to read it again before relying on details.
- **Compaction** follows the same weight: what the user said first, of a note
  only what they took up, and its path.

### 7. Native part

`expo-file-system` can pick the folder, and the grant lasts. It does not carry
the rest, as read in the installed version:

- it lists a folder through `DocumentFile`, which asks the system again for
  every property of every file. That is too slow for thousands of notes;
- its `write` opens a picked file with mode `w`, which does not promise to
  cut off the old end when the new text is shorter;
- it has no way to give the grant back.

So a small local Android module, `shared-folder`, next to `keyboard-images`:
`list` (one query per folder), `readText`, `writeText` (mode `wt`),
`createFile`, `createFolder`, `remove` (a file or an empty folder), `search` and
`release`, all off the main thread. The rules of §3 and §5 live in TypeScript above it,
where tests run without a phone.

**Search limits.** Files over 1 MB are skipped. A search stops after 8 seconds
and says how much it covered, without waiting for a read that hangs. Text already read is kept in memory, at most
20 MB, by date and size, and dropped on disconnecting; no index is written to
disk. These are starting values, set again after O1.

### 8. Alternatives not taken

- **Obsidian's Local REST API plugin or an MCP server.** They need the desktop
  app running and reachable, and the phone is where she lives.
- **An Obsidian plugin.** More to install, and it runs only while Obsidian is
  open. The folder needs neither.
- **All-files access for the app.** One picked folder is enough.
- **Copying the vault into the app.** Two copies that drift, and a private one
  the user forgets about.
- **Keeping note text out of her history and memory.** Drafted, then dropped by
  the author: the user has already allowed it, and she would forget every note
  she had seen.
- **Knowing her notes by path alone.** A path says nothing once the user renames
  a note, or deletes it and puts another there.

### 9. Steps

1. **O1, the native module, on the phone first.** The module and a page in debug
   mode that lists, reads, writes shorter text over longer, searches, gives the
   grant back and shows the times, in a test vault. The current machine has no
   Android SDK, so the author builds and runs it. The limits of §7 are set from
   what it shows, for a vault of about 2,000 notes.
2. **O2, reading and remembering.** Connecting read only, the three reading tools
   with pages, memory by weight, debug lines.
3. **O3, writing.** The switch, the mark and the list, the four steps, the
   conflict notice, Undo.
4. **O4, on the phone.** A sync conflict, the app killed in the middle of a
   write, a moved folder, a grant taken back.

**Tests that must hold**

- Reach: no path leaves the connected folder; with writing off there is no
  `vault.write`; after disconnecting nothing more is read.
- Memory: a claim from a note that rests on no message of the user is dropped;
  one the user singled out is kept with its path, by both memory requests.
- Hers: a user's note in her folder, a copy of hers and one without the mark are
  never changed; one she wrote and the user renamed still is hers.
- Writing: a stale `rev` changes nothing; shorter text leaves no remains; a kill
  after each of the four steps ends in one of the rows of §5.2; a foreign text
  is never overwritten; Undo is refused after a later edit.
- Pages: a note of one very long line is read to its end; a note changed between
  two pages is noticed.

On approval, the contract goes into a design doc of its own, with the touched
sections of design_agent, data layer and i18n updated in the final pass.

### 10. Decided and deferred

Decided on 2026-12-22:

- What she reads counts like what the user writes to her, and the user's words
  weigh most in memory (the author, Part I).
- Her writes have Undo (proposed; the author did not object).

Follows from the first, and is the plan author's reading of it: she may use the
vault in turns she starts herself. Earlier drafts forbade that.

Deferred to step two: changing the user's own notes, with a yes to each change.
---
## Track

### Proposal written
**Date:** 2026-12-22
**Author:** Claude
**Change:** Read the agent and archive contracts and the installed file library; wrote this plan. No code.
**Result:** Waiting for the author's review
**Next:** The author answers §10, then O1
---
### Revised after review
**Date:** 2026-12-22
**Author:** Claude
**Change:** The author passed on a GPT review; its points were checked against the code, and the author asked for the revision on that basis.
- Vault text is set aside from the history by one rule. The first version overlooked wakes, compaction and a change of provider, and held that memory could only be asked by prompt.
- A write that does not read back as expected is no longer rolled back, which could have erased a sync. Writes are recorded before they happen.
- A note is hers by a mark in it and the app's list, not by the folder it lies in.
- `vault.list` and `vault.read` have cursors. Search does not, against the review: she narrows the words.
- Read only is the default. The phone check moved to the front, and privacy into the reading step.
**Result:** The two open questions are settled: no reading in her own wakes, and Undo stays
**Next:** The author approves, then O1
---
### Notes count like chat
**Date:** 2026-12-22
**Author:** Claude
**Change:** The author decided that note text needs no limits of its own once the user has let her read it, and that memory should follow the user's words and take from notes what those words single out. Setting text aside, the archive exception and the ban on reading in her own turns are gone; §6 now says how memory weighs notes.
**Result:** §6 of the revision before this one is superseded. The rules for writing are unchanged. The author then said to start O1
**Next:** O1
---
### O1 written
**Date:** 2026-12-22
**Author:** Claude
**Change:** `app/modules/shared-folder` and the check page `/folder` in debug mode. A review found five faults, all fixed with tests: the clean-up deleted a folder by its name, picking another folder kept the first grant, the cache could mix two folders and undercount, the time limit waited for reads under way, and the shared results quoted a note.
**Result:** Search and cache were compiled and tested on the desktop. The rest of the module was only type-checked against stand-ins for the Android and Expo calls: no Android build yet
**Next:** The author builds, runs the page in a test vault and sends the results; they set the limits of §7. Then O2
