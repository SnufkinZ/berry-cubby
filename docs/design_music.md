# Music

> **Scope:** Her music: the score text she writes, the official instruments that play it, the block wall the platform builds from a score, the record and the music page, the `music` socket, playback, and the checks on a score.
> **Version:** 0.3.1
> **Status:** Approved for implementation
> **Prerequisite:** `docs/design_building_system.md`, `docs/ui/design_block_world.md`, `docs/design_her_view.md`, `docs/design_patch_log.md`, `docs/design_isolated_engine.md`, `docs/ui/design_navigation.md`, `docs/PRINCIPLES.md`
> **Location:** `docs/design_music.md`

This is a pre-implementation contract. It owns no code yet. The code will
live in `app/src/music/**`, with small hooks in the overlay, the checker,
the renderer's vocabulary and the shell.

## 0. Design Intent

- **She writes text; the program draws and plays.** A score is text in a
  subset of ABC notation, and the platform turns it into a block wall and
  into sound. This follows resolution alignment (PRINCIPLES §2.5): she
  works at the level she can reason about, and the world renders it.
- **The wall is hers too.** The app is her home, and she may do anything
  in it. She may place and lift blocks on a music wall by hand; the
  platform writes each change back into the score. Score and wall are two
  ways of writing the same music, never two musics.
- **Real recorded instruments, no synths.** Official instruments are like
  official blocks: a fixed set, made by us, from recordings we may
  redistribute (CC0). The author rejects synth and chiptune sound.
- **She cannot hear, so the platform measures for her.** Every instrument
  is calibrated to one loudness, and she reads how loud each voice is in
  each group of four bars (§4.7), besides what is wrong with the score.
- **Mechanism, not usage.** The platform gives her a score format,
  instruments, a socket and warnings. What she composes, and when she
  plays it, is hers.
- **Only what she sets out can be played.** The platform builds no music
  library, list or player page of its own. A score plays from a wall she
  put in a room, or from her own code, for example in a music room she
  builds to keep her pieces. What plays goes on playing as the user moves
  through the app, shown by one small record that the shell keeps.

## 1. Overview

```
 her change ── score.put "rain" (ABC text) ──► room document .scores
                                                   │
           ┌───────────────────────────────────────┼─────────────────────┐
           ▼                                       ▼                     ▼
   checker (layer 2):                  <music score="rain">      music.play('rain')
   errors, warnings,                   node: a block wall,       from her script
   loudness table                      a few bars at a time             │
             she places a block ──────────► │ (written back to the score)
                                            │ tap                        ▼
                                            ▼                   player (one at a time, app-wide)
                                      music page (shell) ◄──────┤  the wall turns its pages, light sweeps
                                            ▲                   ▼
                                            └──── tap ──── the record (shell): peeks from an edge
                                                           while a score plays or is paused
```

## 2. Goals and Non-Goals

**Goals**
- She can compose a piece of several voices on official instruments, with
  dynamics, and have it play well on every phone without hearing it.
- Music is part of a room: it is saved, undone and restored with the room.
- Anyone can see the music: the wall in the room and the music page.
- Music goes on playing while the user moves between rooms.

**Non-goals**
- Sound effects as a separate library. A short cue is a short score.
- Synthesized or user-supplied instruments, and audio files of any kind
  from her.
- Changing the volume of the device. She cannot; the user can.
- Music that plays while the app is in the background.
- A music library, playlist or player page built by the platform. She may
  build any of these as a room of her own (§4.6).

## 3. Boundary and Ownership

| Part | Owner |
|---|---|
| Score parsing, events, checks, loudness, the wall's cells, writing a placed block back into the text | `app/src/music/` (pure, no audio) |
| Instruments: table, sample manifest, calibration | `app/src/music/instruments` and bundled sample files |
| Player: decoding, scheduling, gain | `app/src/music/player` on the Web Audio API |
| `scores` in the room document; `score.put` / `score.remove` | overlay and room history (patch_log) |
| The `music` node and its wall | block renderer (block_world §4.7) |
| The record and the music page | the shell, like her body and the dialog (navigation) |
| The `music` socket | engine guest and host |
| Score findings | checker layer 2 (her_view §4.4) |

## 4. Interfaces and Data Shapes

### 4.1 Score text

A score is ABC notation, restricted to this subset. Anything else is an
error with its line.

**Header** (one field per line, before the first voice):

| Field | Meaning | Default |
|---|---|---|
| `T:` | Title, shown on the score sheet | the score's name |
| `M:` | Meter, `n/d` | `4/4` |
| `L:` | Unit note length, `1/n` | `1/8` |
| `Q:` | Tempo, `1/4=72` | `1/4=100` |
| `K:` | Key: a major key (`D`, `Bb`) or a minor one (`Dm`) | `C` |
| `X:` | Ignored | |

**Voices.** `V:<id> name=<instrument> vol=<0-100>` starts or continues a
voice. `name` is an official instrument (§4.3); `vol` trims the voice (100
is 0 dB, 50 is −6 dB). A score with no `V:` line is one piano voice.

**Drum voices.** In a `drums` voice a pitch names a drum (§4.3), spelled
exactly as the kit's table writes it. The key signature does not apply,
and an accidental lasts for its own note only, so a drum is the same drum
in every key and every bar. A drum's length is only where the next note of
the voice may start; the hit rings as recorded.

**Body.**
- Notes `A`–`G` (octave 4, `C` is MIDI 60), `a`–`g` (octave 5); `'`
  raises and `,` lowers an octave, so `C,` is 48 and `C,,` is 36. Accidentals `^` `^^` `_` `__` `=` last to the end of the bar,
  as in ABC; the key signature applies otherwise.
- Lengths: `A2`, `A/2`, `A/`, `A3/2`, in units of `L`. A length's
  denominator is a power of two, at most 64.
- Rests `z` (and `x`), with lengths.
- Chords `[CEG]2`. Ties `-` join a note to the same pitch next.
- Bars `|`, repeats `|:` `:|` (one level, no endings).
- Dynamics `!ppp!` `!pp!` `!p!` `!mp!` `!mf!` `!f!` `!ff!` `!fff!`, in dB
  against `mf`: −24, −18, −12, −6, 0, +4, +8, +12. Hairpins `!<(!`…`!<)!`
  and `!>(!`…`!>)!` move 6 dB across their span unless a mark follows.
- `%` starts a comment.

**Limits.** Over a limit is an error.

| What | At most |
|---|---|
| Voices | 8 |
| Text | 16 KB |
| Length, repeats unfolded | 5 minutes and 256 bars |
| Notes, repeats unfolded | 2000 |
| `L` | from `1/1` to `1/64` |
| The grid (§4.4): steps, repeats unfolded | 4096 |
| Tempo | from 20 to 300 beats a minute |

The parse is pure: the same text gives the same events on every device.
An event is `{ voice, midi, at, dur, db }`, `at` and `dur` exact fractions
of a whole note.

### 4.2 Scores in a room

The room document gains `scores: Record<string, string>`, name → score
text, beside `arts`. Names follow art names: a new score is named `new.1`,
`new.2` … in her change, like a new node, and a `music` node of the same
change may name it so; its title is the `T:` line. Ops:

```ts
| { op: 'score.put'; name: string; abc: string }   // add or replace
| { op: 'score.remove'; name: string }             // fails while a node names it
| { op: 'wall.place'; score: string; voice: string; at: string; pitch: string; len: string }
| { op: 'wall.lift'; score: string; voice: string; at: string; pitch: string }
```

`wall.place` and `wall.lift` are her hand on the wall (§4.4.1); they change
the score's text, so history keeps only the score.

- Scores are versioned, undone, restored and compared like art
  (patch_log §4.2). A manifest written before scores existed reads as
  `scores: {}`.
- **A score is a dependency of every `music` node that names it,** as an
  art piece is of a node that references it. So a change touches a pinned
  node (patch_log §4.5) when a score that node or its subtree names
  differs, and her change, undo or redo of it is refused like any other
  that touches a pin. The checker counts a page as touched (her_view §4.4)
  when a score one of its `music` nodes names differs.
- A change that only puts or removes scores is `small` unless it adds or
  removes a `music` node. The user does not edit scores.

### 4.3 Official instruments

| Instrument | `name` | Range (MIDI) | Wall block | Source (CC0) |
|---|---|---|---|---|
| Piano | `piano` | 21–108 | `wool:lilac` | Meta Open Sound |
| Guitar (nylon) | `guitar` | 40–84 | `wool:honey` | Meta Open Sound |
| Violin | `violin` | 55–100 | `wool:berry` | VSCO 2 CE |
| Tongue drum (F) | `tongue` | fixed: 48 50 52 53 55 57 58 60 62 64 65 | `glass:sky` | hollandm, Freesound |
| Drum kit | `drums` | fixed, by General MIDI drum number (below) | `metal:brass` | Karoryfer Big Rusty Drums |

**The drum kit.** One-shot samples, a few velocity layers each:

| Drum | MIDI | ABC |
|---|---|---|
| Kick | 36 | `C,,` |
| Snare | 38 | `D,,` |
| Closed hi-hat | 42 | `^F,,` |
| Low tom | 45 | `A,,` |
| Open hi-hat | 46 | `^A,,` |
| Mid tom | 47 | `B,,` |
| Crash | 49 | `^C,` |
| High tom | 50 | `D,` |
| Ride | 51 | `^D,` |

A louder note picks a harder hit, not only a higher gain. The wall draws
each drum on its own row, low to high as in the table.

- Each instrument ships samples at some pitches; a note plays the nearest
  sample, shifted by playback rate, at most 3 semitones.
- **Calibration.** Every sample is measured at build time and given a gain
  so that one `mf` note of every instrument is equally loud. A sustained
  instrument (violin) gets a further fixed cut, about −8 dB, so that a
  held note does not outweigh a plucked one. Gains live in the manifest.
- **Size.** All samples together stay under 15 MB in the app. A long
  sample is cut to a few seconds with a fade; a held note longer than its
  sample loops its sustained part (violin) or decays (piano, guitar, drum).

### 4.4 The music wall

A block-room node `music` with prop `score` (a score name). The platform
builds its cells from the score; she places and sizes it like any art, by
its cell on a canvas (in a flow it has no size and is not seen), may give
it a `skin` for its frame, and places blocks on it by hand (§4.4.1).

- **The grid.** Time is cut into steps: the largest power-of-two part of
  `L` (at most `L/16`) on which every note and rest of the score starts and
  ends. Rows are pitch, one row a semitone, from the score's lowest note to
  its highest (one row a drum for drums, below the pitched rows), the same
  on every page.
- **Pages.** The wall shows the score a few bars at a time, repeats
  unfolded. A page holds the most whole bars, at most 4, that fit the
  space inside the frame at one block a step; then each step is drawn a
  whole number of blocks wide, the most that still fits, and each row a
  whole number of blocks high likewise. A bar too long for the space at
  one block a step is squeezed by a whole factor, and a squeezed column
  shows a block where any of its steps has one. The notes are set in the
  middle of the space. The last page may be shorter.
- A note is a run of blocks of its voice's instrument block, from its start
  to its end; a note grown wider than one block a step ends one block
  early, so repeated notes stay apart. Where voices meet, the later voice
  is drawn on top.
- The wall's backing is the pack's dark panel. At rest it shows its first
  page. While its score plays, it shows the page that holds the now, turns
  to the next page as the music reaches it, and a column of light sweeps
  across in time; blocks under the light light up.
- Tapping the wall opens the music page (§4.5) on its score. The user does
  not place blocks on it. Its accessible label is the score's title and
  "music".
- A node naming a score the room lacks draws an empty wall; the checker
  reports it (§7).

#### 4.4.1 Placing blocks by hand

Her hand works in exact time, not in columns, so it reaches every note
whatever the wall's grid or size.

- `at` is where the run starts and `len` its length, in units of `L`,
  written as in a score: `"6"`, `"3/2"`, `"1/4"`; `at` counts from the
  score's start in the text, repeats folded. `pitch` is an ABC pitch, or a
  drum as the kit's table spells it. `voice` is a voice id.
- **`wall.place`** puts one note of the voice's instrument from `at` for
  `len`, on `pitch`. Notes of other pitches sounding then stay, so it
  makes a chord with them. A note of the same voice and pitch that it
  overlaps is cut: the part before `at` stays, the part after the new note
  stays as a new note, and the covered part goes.
- **`wall.lift`** takes away the note of `voice` on `pitch` that starts
  exactly at `at`, leaving rests. There is no such note: `not-found`.
- **Rewriting the text.** Only the bars the note falls in are rewritten;
  the header, other bars, other voices and her comments stay as she wrote
  them. A rewritten bar keeps its dynamics and hairpin marks at the same
  times and spells its notes in the key (drums as the table). A run that
  crosses a bar line becomes notes tied across it. A note past the
  voice's end extends the voice with rests up to it.
- **Repeats.** Her hand does not touch a repeated section: a place or a
  lift whose span meets any bar between `|:` and `:|` is refused
  (`not-allowed`), and the fix names the bar's line in the text. Such bars
  are changed by `score.put`.
- The result is checked as any change of the score is (§7). Each op is one
  move of the build animation: she is seen placing the block.

Examples, in `L:1/8`, `M:4/4`, a voice `1` of piano reading `C/2 D/2 E3 F4 |`:

| Op | The bar after it |
|---|---|
| `wall.lift { at: "1/2", pitch: "D" }` | `C/2 z/2 E3 F4 \|` |
| `wall.place { at: "2", pitch: "G", len: "1" }` | `C/2 D/2 E-[EG]-E F4 \|`: the E keeps sounding, written as ties around the chord |
| `wall.place { at: "7", pitch: "A", len: "2" }`, the next bar opening `\|: ...` | refused: the run meets a repeated bar |

### 4.5 The record and the music page

The shell owns both, as it owns her body and the dialog (navigation §4.8).

**The record.** While a score plays, waits for a touch (§5.2) or is
paused, a small record is on screen on every page, her room and Chat
included; when nothing plays it is gone.
- Like her body, it peeks in from a screen edge, by default the edge her
  body is not on, and the user may drag it along the edges. It turns while
  the music plays and stands still when paused (still under reduced
  motion).
- Collapsed, it is the record alone. A tap on its edge, or a swipe out,
  opens it: the record, the score's title and a play/pause control. It
  closes again by itself after a few seconds, or with a swipe back.
- A tap on the record opens the music page. Its accessible label is the
  title and whether it plays.

**The music page** opens over the current page as a sheet, from the
record, from a wall, or from her (`music.show`).
- The title, and each voice's instrument as a coloured key.
- The notes flow toward a "now" line, coloured by instrument, in the
  pack's look; a progress bar under them.
- Play and pause, a scrub along the progress bar, and stop. Closing the
  page does not stop the music.
- Opened on a score that is not the one playing, it shows that score at
  rest, and Play replaces what plays.

### 4.6 The `music` socket

```ts
music.play(name: string, options?: { loop?: boolean }): void
music.stop(): void
music.show(name: string): void          // opens the score sheet
music.playing: Ref<string | null>       // the score now playing, from this room
```

- **After the turn.** Calls are collected during the script's turn, like
  navigation calls (engine §5), and carried out in order only after the
  turn commits. A failed turn carries out none. The checker's code trial
  discards them.
- **One at a time.** One score plays at a time, app-wide. A new `play`
  replaces what is playing, with a short fade. Each request has a number;
  while samples load, a later request, a `stop`, closing the room or
  turning music off makes the earlier one void, and it never sounds.
- **Whose music.** `stop` stops only what this room started.
  `music.playing` is the name of the score this room started while it
  plays, waits or is paused, and null otherwise and in every other room. It
  turns null when the score ends, so her code may watch it to play the next
  piece.
- **A changed score.** When a change, undo, redo or restore alters the text
  of the score now playing, it stops; nothing plays a score the room no
  longer has. The wall then shows the new score at rest.
- **It plays on.** Leaving the room, or closing its last page, does not
  stop the music. It stops when it ends, when the user stops it, when a new
  `play` replaces it, when its room is removed, when the app goes to the
  background, and when the user turns music off.
- She may call `play` without a tap, for example when a page opens; the
  user's switch (§5.3), the device volume and the browser (§5.2) govern
  what is heard.

### 4.7 What she reads

`room.view` lists each score with its title, voices, bars and length in
seconds, and a loudness table, computed from the score alone:

- Rows are voices; columns are groups of four bars, repeats unfolded (the
  last group may be shorter).
- A voice's level in a group is its notes' energy over the group's time,
  in dB against one `mf` note of a calibrated instrument held through the
  whole group. A note counts its gain (§5.1, before the limiter) for the
  time it sounds within the group; overlapping notes add their energy;
  rests add nothing. A drum hit counts as sounding for its length. A
  group where the voice is silent shows `-`.
- A last row, `limiter`, shows the largest cut the limiter makes in the
  group (§5.1), `0` when it makes none.

```
loudness dB per 4 bars:      1-4    5-8   9-12
voice 1 piano                  -     -2     -2
voice 2 violin                 -      -     -4
voice 3 guitar                -9     -9     -9
limiter                        0      0     -2
```

## 5. Runtime / Lifecycle Semantics

### 5.1 Player

- The player uses the Web Audio API: the browser's on the web, and a
  library that implements it on iOS and Android (react-native-audio-api),
  so there is one code path.
- An instrument's samples are decoded the first time a score needs them
  and kept while the app runs. Playback starts when every voice's
  instrument is ready.
- Notes are scheduled ahead on the audio clock, not by timers, so timing
  does not drift with the JavaScript thread.
- Gain of a note: the instrument's calibration, the note's `db`, the
  voice's `vol`.
- **The limiter is planned, not live.** The score is known in advance, so
  before playing, the player sums the peak level of every note sounding
  in each step and plans a master gain curve that keeps the sum under
  −1 dBFS, with short attacks and slow releases. The curve runs as
  automation on one gain node. It uses only nodes both platforms have, so
  the web and the phones cut the same way, and the loudness table can
  report it.
- The wall's pages and light and the music page's flow read the player's
  clock.

### 5.2 Audio session and the browser

- On iOS the session is *ambient*: music respects the silent switch and
  mixes with other apps' audio. On Android it takes no audio focus.
- On the web the browser may hold audio until the user has touched the
  page. A `play` made then waits, as the score now playing, with the wall
  at rest; the record shows, and the music page shows Play in place of the
  progress. The first
  touch anywhere in the app starts it from the beginning. A later request
  replaces it as usual.

### 5.3 The user's control

Settings gains a **Music** switch, on by default. Off, `play` does
nothing and the walls stay at rest. The device volume is the only volume.
The user may pause or stop any music from the record or the music page.

## 6. Invariants

- The same score text gives the same events, wall and loudness table on
  every device.
- No sound comes from anything but an official instrument.
- The wall always shows the score: placing a block changes the score, and
  the score alone decides what is heard.
- Her code cannot change the volume, the audio session or the switch.
- At most one score plays at a time, and only the text it was started
  from: a score that changes stops.
- The record is on screen exactly while a score plays, waits or is paused.
- Nothing plays that she did not set out: a wall in a room, or her code.
- Nothing she calls on `music` happens unless her turn commits.
- A pinned `music` node's score changes only with the user's consent.

## 7. Failure Modes and Validation

**Checker, layer 2.** Run on every score a change puts.

| Code | Rule | Severity |
|---|---|---|
| `score-syntax` | The score parses; the message names the line and the symbol | error |
| `score-limit` | Within the limits of §4.1; names the limit | error |
| `unknown-instrument` | Every `name` is an official instrument; the fix lists them | error |
| `unknown-score` | A `music` node names a score the room has | error |
| `unknown-drum` | A note in a `drums` voice is one of the kit's drums; the fix lists them | error |
| `bar-length` | Every bar fills the meter, except a first pickup bar | warning |
| `voice-bars` | Voices have the same number of bars | warning |
| `out-of-range` | Notes are in the instrument's range; names how many | warning |
| `fixed-notes` | Notes on a fixed-note instrument are ones it has | warning |
| `clash` | No two notes a semitone (or a major seventh) apart on a strong beat; names the bar | warning |

**Playback.** A sample that fails to load leaves its voice silent; the
music page says which instrument could not play. Nothing fails the room.

## 8. Deferred Scope

- More instruments, and more drums (brushes, toms beyond three).
- Endings, triplets, grace notes and other ABC features.
- Letting her hear: an analysis of a rendered score beyond loudness.
- Music in the background, and on the lock screen.

## 9. Changelog

Full history: [Music Changelog](changelog/design_music.md).
