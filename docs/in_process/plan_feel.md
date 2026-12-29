# How BerryCubby Should Feel to Use

**Type:** New Feat
**Status:** In progress
**Priority:** High
**Date:** 2026-12-22
**Owner:** frontend
**Related work:** `docs/design_agent.md` §4.1 and §5.2–5.3, `docs/ui/design_navigation.md` §4.4, §5.2–§5.5, §5.10, `docs/ui/design_block_world.md` §4.3, §5.5, §5.8, `docs/ui/design_visual_system.md`, `docs/design_music.md` §2, §4.6, §5, §6, `docs/in_process/plan_roadmap.md`, `docs/PRINCIPLES.md` §2.2
---
## Part I — Requester Intent and Use Cases

The requester described using BerryCubby on an Android phone on 2026-12-22,
shared two screenshots and a 15-second recording, then explained the standard
they want by comparing the app to a game.

**They want to open BerryCubby just for the pleasure of moving around in it.**
Even with nothing to get done, it should feel good to visit her room, try
something she made and wander back to Chat. The little wait at almost every
step breaks that feeling. Buttons seem to trail the finger, taps lack feedback
and sound, and the navigation bar changes appearance between rooms and Chat.

### What the Minecraft comparison means

- **Turning back.** If I was looking at this room a moment ago, why would I
  have to wait for it to be drawn again? Keep the few pages I move between
  ready so I can go straight back.
- **Looking ahead.** A game can prepare what a player is likely to see next.
  Use the same idea here. Anticipate where I might go and prepare the view
  before I ask for it. In the recording I switch between Today, her room,
  the timer room and Chat, and open subpages and a sheet.
- **Pulling a lever.** Placing one block or pulling one lever should never
  make the whole world flash. When I touch one button, it should respond
  under my finger while everything around it stays put. Why should a small
  local action need the whole screen built again?

These examples express one expectation of continuity. The user should feel
that the room is still there and that they are touching things in it. They
prefer the glass style of Chat's navigation bar, refined and consistent
across pages. The striped shadows in the timer room are uncomfortable to
look at and they want to know why they appear.

### After the first phone results (2026-12-22)

- **Power saving is no excuse.** The picture may be plainer; it must not wait or
  stutter, and text must never appear before the picture.
- On the way back from a subpage the text of the page beneath jumps.
- **Pages never visited must not wait either.** Minecraft manages far more in
  3D. Fixes that only save some repeated work do not go deep enough.
- **Smooth movement matters as much as speed and sound:** how one page leads
  into another, and how components do.
- They like the idea of one home seen through one camera, with rooms side by
  side.

### What a component should sound like

The current instruments sound poor to the requester. They want better
recordings or a small selection of particularly good sounds chosen by ear
for navigation and the different kinds of controls. A plain button she adds
should already sound right without her having to write any audio code.
She should be able to change its sound to another one that fits what she
made. Sound quality matters even when the component works perfectly.

The wooden fish is a concrete test. They asked her to make one they could
strike. She made a music bar with a separate play action. They want to touch
the fish itself and hear each strike, including several in quick succession.

The 2026-11-25 preference for official instruments alone in
[the roadmap](plan_roadmap.md) has changed for interaction sounds. The
requester now welcomes selected effects for controls. Their earlier preferences
for pleasant music, no chiptune and user control of volume still apply.
The recordings, the size of the selection and whether to upgrade instruments
as well as adding effects are open.

### Another interruption in the same session

The requester sent the wooden-fish request and a follow-up about half a minute
apart. They suspect a network interruption. Since no answer had appeared
between the messages, they expected one coherent response when connectivity
returned. Instead she twice greeted them, explained the delay and announced
the work. They want her to pick up the conversation where it left off.

---
## Part II — Plan Author Analysis and Proposed Design

This section is the plan authors' analysis and proposal. Only the preferences
and examples in Part I come from the requester. Timing targets, implementation
choices, sounds, settings and delivery order below remain proposals.

> **Changed on 2026-12-22.** [design_world_engine.md](../ui/design_world_engine.md)
> replaces A1–A3, A5 and B2 for block pages, and steps F1 and F2 of
> the delivery order: its prototype comes first, then the dock places, then
> subpages and sheets (A4). The canvas is `TextureView`. B1, B3, C and D stay.

### 0. Evidence and checks before changing the renderer

| Observation | What the current code explains |
|---|---|
| At 2.50 s the timer tab is selected over a blank page. At 4.80 s the switch back from Chat exposes the background again. | `ShellProvider` replaces the route. The room session survives, but the host clears its pages and retires the instance. Returning can repeat layout, measurement and lighting preparation. |
| At 10.14–10.30 s a sheet has a handle and no form. At 12.45–13.05 s a subpage has a back button and no body. The back gesture starts before the text appears. | Keeping dock roots alone misses both paths. A wall-coloured placeholder and cached label sizes in the working tree may help, but neither counts as usable content. |
| A block button feels late. | In `BlockPage`, changing `pressed` feeds `sceneFor` in `pageScene.ts`. It walks all boxes again. `useShaderPage` can prepare multiple animation steps synchronously. `shaderBuffers.ts` reuses unchanged 32 × 32 tiles, but still scans the grid for each build. Measure the cost of each stage. |
| The bar changes when entering Chat. | `Dock` already lives outside the page stack. It switches between two visual branches. Android currently uses a 94% opaque tint in the smooth branch. |

**Two separate regression checks.** Keep their fixes with the owning systems.

- **Conversation** (design_agent §4.1 and §5.2–5.3). Replay two messages
  30 seconds apart during automatic reconnect, manual retry and a running
  tool. Compare turn, request, delivery and withdrawal events. A screenshot
  cannot establish which path ran. The pending manual-retry hint alone does
  not cover automatic reconnect. Before delivery, include both messages and
  suppress stale replies. After delivery, continue the work without replaying
  its opening or applying a room change twice. Allow natural multiple bubbles
  and a later completion update. No 30-second delay for ordinary messages.
- **Shadows** (block renderer). The old widening sample gaps can skip a thin
  edge on alternating rays. Compare the pending row-by-row or column-by-column
  fix against the same timer room at the same hour, with the lamp on and off.
  Check thin horizontal, vertical and diagonal edges, text readability and
  GPU frame time. A CPU sample test alone cannot establish the phone result.
  Review shadow strength and busy backgrounds separately after removing stripes.

**The canvas is settled:** `TextureView`, which lies in the view tree and moves
together with the text over it. A `SurfaceView` loses its surface when hidden and
cannot be blurred.

**Measuring.** A page in debug mode, **Speed test** (`/feel`), does it, in the app
itself and in the requester's own rooms. What it measures and how, and what
counts as good enough, is world engine §7.1 and §7.3. Two fixed canvases stand side
by side under a glass pane there, to see on a phone which one the glass blurs.

### A. Keep the room ready

**A1. Keep the dock roots and Chat available.** Retain the page instance,
layout, reusable scene data, scroll and draft for each visited root within a
memory budget. Try one native base route with a changing selection first.
If that breaks deep links or Back, try a persistent layer below the stack.
Keep the existing dock outside it. Preserve tap-again-to-scroll-up, unread
state, navigation history and focus.

- A hidden view takes no input, accessibility focus or drawing time. Pause its
  visual clock, light animation and ripples. Timers, reminders and incoming
  messages retain their normal semantics. Track changes while hidden and
  apply them on return. Show the current countdown, never a frozen old value.
- Reuse valid inputs across visits. Invalidate affected entries on edits,
  changed data, dimensions, font scale, locale, theme, lighting or room
  version. Discard private caches on profile change. Under pressure cancel
  speculation, then release least recently used hidden resources first.
  Preserve user state independently of disposable graphics.

**A2. Show useful content.** Respond to the tap immediately. Keep the last
complete frame visible until the destination has a usable first frame.
Block stale controls during handoff. A later tap or Back cancels the pending
switch and late results cannot win. A 400 ms watchdog may expose a recoverable
loading or failure state. Never deliberately wait out the timer or reveal an
empty surface. A transition can start as soon as the destination is ready.

**A3. Prepare likely destinations during idle time.** Start with visible dock
targets and frequently used direct links such as Today → Add a task. Reuse
the existing buffered scroll window. Prepare safe assets, text measurements,
layout and a first frame in small cancellable batches. Defer remaining
animation phases until after first display. Yield to touch and scrolling,
cap memory and skip speculative work in low-power mode.

Preparing a view must never run a room action, open a live form, start a
timer, mark Chat read, play audio, ask for permissions or change history.
Use existing read-only inputs. For destinations whose values are only known
on entry, prepare the shared assets and bind fresh values on actual entry.

**A4. Subpages and sheets count too.** Keep the parent available on Back.
Present the form or main text with the first visible sheet or page whenever
its data is local. Measure time to a usable field or readable body separately
from time to draw the container. Test first visit, immediate reopen, dismissal
mid-load and changes to the underlying data.

**A5. Limit the work to what changed.** Pressing is built with B. The other rows
are built only where the speed test shows them slow. The renderer owns reusable tiles and
their dependencies. The shell owns page lifetime. The input layer owns the
temporary pressed appearance. Reuse the existing caches before adding any.

| Action | Expected work |
|---|---|
| Press, release or cancel without changing data | Update only the control's presentation, including its label. Zero page layout, scene builds or lighting preparation caused by the press. |
| Check one task | Update its value and dependent labels or counters. Reflow only if geometry changed. |
| Move one object | Invalidate its old and new bounds, affected neighbours and any dependent shadow or reflection. |
| Switch a lamp | Update the affected light and receivers. Account for shadows beyond the lamp's own bounds. |
| Return to a valid, unchanged page | Reuse its prepared content. No new page instance or full scene build. |
| Change the whole layout or global lighting | Broader work is legitimate where dependencies require it. Keep a complete frame on screen. |

Measure scene traversal, tile checks, rebuilt tiles, lighting steps and frame
presentation separately. A GPU may still present a full frame. The lever test
concerns unnecessary work upstream and visible disruption. A cache hit after
walking the whole page on every press fails that test.

### B. Immediate feedback on touch

**B1. Coverage.** Include the bar, back and profile buttons, room controls,
tap areas and buttons in dialogs and settings.

**B2. What it looks like.**

| Thing | Down | Up |
|---|---|---|
| Block control | Uses its prepared pressed skin or sinks one block and darkens slightly | Springs back |
| Bar entry | shrinks to 0.92 | springs back, and the raised circle glides over |
| Round buttons | shrink to 0.92 | spring back |
| Shell buttons | as in the visual system today (0.97) | the same |
| `tap-area` | She chooses any visual response | She chooses the release appearance |

- Reuse the UI-thread gesture approach in `useLampGesture`. Hit-test against
  prepared bounds and masks, then transform just the control art and its
  attached label together. Prepare pressed skins ahead of time. Avoid screen
  captures at touch time. Check overlap, clipping and native text inputs.
- On a scrollable surface, try a short recognition delay within the 50 ms
  visual budget. Even a quick tap gets a visible response. Roll it back on
  scroll, drag away, interruption or cancellation. Commit the action once
  on a valid release. Disabled controls stay quiet.
- Give a confirmed tap its sound and haptic locally without waiting for a
  room script. Reserve success feedback for actual success. A long press
  that takes hold consumes the tap. Handle accessible activation once too.
- Reduced motion uses darkening alone. User-authored `tap-area` visuals
  remain hers. Ordinary controls get feedback without any room code.

**B3. Vibration.** Through `expo-haptics`, which is a new dependency.

| Moment | Strength |
|---|---|
| Bar entry, button, switch, checkbox | the lightest tick |
| A task checked off | a soft success |
| A long press takes hold, a block snaps into place in arrange mode | medium |
| A pinned item cannot move or a place is taken | a short double |

Nothing vibrates by itself, while scrolling, or for her messages. The system's
touch-vibration setting is respected. A new switch in settings, **Vibration**,
is on by default. Her code gets no way to vibrate the phone in this version.

### C. Good sound without extra work for her

**C1. Separate interaction effects from musical scores.** Proposed first
step is a small, curated set of short recordings. The host provides immediate
playback, defaults, mixing limits and mute enforcement. She chooses what fits
the object she made. This fits PRINCIPLES §2.2 because a room script cannot
supply native input timing, concurrent playback under the current single-score
player, or system-wide mute guarantees. The fish's drawing, counter and logic
stay in her room.

**C2. Defaults and overrides.** Resolve a single sound for each interaction.
An omitted attribute inherits the component default. An explicit selection
replaces it. `none` silences it. The following syntax and names are proposals.

```html
<button @tap="save">Save</button>
<button sound="wood-click" @tap="save">Save</button>
<button sound="water" @tap="waterPlant">Water the plant</button>
<button sound="none" @tap="nextPage">Next page</button>
<tap-area id="fish" sound="wooden-fish" @tap="count" />
```

| Interaction | Candidate default | When to play |
|---|---|---|
| Switch dock destination | Soft wooden tick | Once on accepted selection |
| Ordinary button in the shell or a room | Short, soft tap | On accepted tap |
| Switch or checkbox | Paired on/off clicks | On confirmed state change |
| Complete a task | Brief bright resolution | On success, replacing the generic check sound |
| Pick up or place furniture | Lift or muted landing | Once on lift or successful placement |
| Bare tap area | Silent until assigned | On activation |
| Typing, passive updates, scrolling or a cancelled tap | Silent | Never |

A selected effect must never stack with the default. Use an allowlist of
bundled sounds. Validate unknown names in the checker, expose the choices
in her manual and let her inspect and change an assignment. Keep old rooms
valid. No file paths, arbitrary URLs or per-room volume controls.

**She can also make her own.** A list of sounds alone fails PRINCIPLES §2.5: she
could only pick. So `sound` takes a bundled name or a short score of her own on
the official instruments, such as `sound="{fishKnock}"`, under the limits of the
earlier proposal (at most 2 s and 8 notes). It plays through the same immediate
path and obeys the same switches. Bundled recordings are closed to her changes
and are recorded as an exception of §2.5. The names above are the quick way.

**C3. Strike the fish directly.** Load and decode common sounds ahead of use
and prepare any extra sounds referenced by the visible room. Use an immediate
playback path separate from the score player's 100 ms lead time. Do not open
the music sheet, create a record, stop a song or wait for her counter script.
For a dedicated strike target outside a scroll gesture, test activation on
contact with one matching action per strike. Where scrolling can win, confirm
the tap before sounding. A release must never produce a second hit.

Allow overlapping tails with a bounded voice count and peak protection.
Try several recordings of the same strike in rotation. Compare repeated
hits against a single sample. Test the very first hit, rapid taps and the
first hit after audio resources have been released. Skip a missed effect
instead of replaying it late. The control must still work without audio.

**C4. Listen before choosing.** Audition several level-matched options on
the phone speaker and headphones, both alone and in a minute of repeated
navigation and tapping. Include a silent comparison. Select a small set the
requester likes. Verify redistribution rights and record provenance before
bundling. The timbres in the table are listening candidates only.

**C5. Improve the instruments independently.** Compare the current piano,
guitar, violin, tongue drum and drums with stronger sources using the same
short phrases at matched loudness. Compare raw recordings with the shipped
mono, trimmed and encoded versions. Check pitch shifting, attacks, sustained
notes, release and variation across playing strength. Try denser pitch
sampling and more velocity layers where they help. Keep the existing
instrument budget in design_music §5.1 unless separately revised. Decide
which replacements earn their size by listening. Component feedback can ship
independently of a full instrument upgrade.

**C6. User control.** Propose independent **Touch sounds**, **Music** and
**Vibration** switches. The first governs every interaction effect, including
her overrides and the fish. Music governs scores. Her code cannot bypass
mute or change the volume. Respect silent mode on iOS and silent or vibrate
mode on Android for effects. Avoid taking audio focus from another app.
Verify the combinations with a song already playing.

### D. One glass bar

**D1. Everywhere the same.** The glass bar is drawn on every base page, block
pages included, by one component that is never replaced while pages change under
it. The back button, the profile button and Chat's round buttons are of the same
glass. The pixel bar goes, with the pack's `navBar` choice and its `bar`, `tab`
and `ring` skins. Geometry, entries, labels and rules of navigation §5.4 stay.

**D2. Glass treatment.** From back to front, use these layers.

1. Blur the background on compatible surfaces. Keep a tinted fallback for
   every platform, including newer Android phones with incompatible views.
   See D4 for the device trial.
2. Tint with `surface-raised` so the room's colour comes through while
   preserving icon contrast.
3. Add a bright hairline along the top edge and a faint dark one below.
4. Use a soft wide shadow and a tighter one near the page.

- **The active entry** keeps the raised circle of Chat. It glides to the next
  entry on a spring on every page.
- **At night** the room behind it makes it darker by itself. Its tint follows
  the hour a little, so it does not glare.
- **Contrast.** Icons keep 3:1 against the bar over the brightest and darkest
  room. The tint's opacity is computed from that and checked in tests.
- **Without blur** (Android 11 and older, reduced transparency, low power) the
  same pane is drawn with a denser tint: edges, shadow and circle stay.

**D3. Icons.** One set on every page. Her rooms bring their own pixel icons, so
the first screenshot mixes line and pixel icons. Compare the official
half-block icons on glass with a consistent line set side by side.

**D4. Blur on Android.** The installed
[BlurView 3.1.0](https://github.com/Dimezis/BlurView/blob/version-3.1.0/README.md#surfaceview-textureview-videoview-mapfragment-glsurfaceview-etc)
cannot blur a SurfaceView. Android 12+ supports TextureView blur with a
configured [Expo blur target](https://docs.expo.dev/versions/v58.0.0/sdk/blur-view/).
F0 decides the canvas. If the rooms stay on `SurfaceView`, or live blur harms
responsiveness, Android gets the denser room-tinted pane. A browser preview can
settle the look and icons only.

### Delivery order and acceptance

Each step should produce a build the requester can try. Record the baseline
before combining changes so a faster handoff cannot hide a slower renderer.

| Step | Work | What to demonstrate |
|---|---|---|
| F0 | Speed test and canvas comparison (§0). The two regressions of §0 are checked alongside and hold nothing up. | The requester's numbers for both canvases, and the canvas chosen. |
| F1 | Kept pages, preparing, subpages and sheets (A1–A4) | Repeat the recording, including the sheet and the page dismissed before its body appeared. Show cold and warm results. |
| F2 | Local press feedback and haptics (B, the first row of A5) | Repeated taps remain responsive with the room script busy. Cancelling into a scroll triggers no action. |
| F3 | One glass bar (D) | Compare icon sets and verify the chosen treatment over Chat and bright and dark rooms on Android. |
| F4 | Default sounds, overrides and her own (C) | Try an existing button, an override, a sound she wrote, a silent control and rapid fish strikes over music. Audition instrument upgrades separately. |
| F5 | Tune the combined experience, and the rest of A5 where still slow | Use it for ten minutes, then repeat the timing, memory and thermal checks. |

Visual prototypes and audio auditions can start early. `expo-haptics` goes into
the F0 build, so F1–F3 need no new one. Reading Android's silent mode is native
code too and comes with F4.

**Proposed performance tests.** On the requester's phone, use a release-like
build and record device, refresh rate, power mode and scene. Compare repeated
runs with the same inputs, taken with the speed test of §0. Report median and 95th percentile, first visits
separately from returns, and count blank frames. Use input and presentation
timestamps plus a synchronized audio recording for sound latency.

- Aim for a 95th percentile of at most 50 ms from touch to visible feedback,
  50 ms from a confirmed warm switch to usable content, and 80 ms from a
  dedicated strike to audible onset. These are targets, not measured results.
- Require zero blank frames on normal local navigation. Time cold pages,
  forms and sheets through first usable content. Verify rapid A → B → C
  selection, Back during preparation, low-memory eviction and restoration.
- Instrument layout, `sceneFor`, tile visits, tile rebuilds and lighting
  preparation. Hold data and time fixed. Press and cancel repeatedly, then
  change one task, move furniture and toggle a lamp. Check A5 for each.
- Check dropped frames, memory growth and hidden-page activity against
  baseline during scrolling and repeated switches. Verify no speculative
  side effects, stale data, hidden accessibility focus or lost drafts.
- Verify sound selection and cancellation, voice limits, the three switches,
  system mute, reduced motion and transparency, contrast and keyboard focus.
  A screen recording alone cannot verify haptics or attribute CPU/GPU cost.

### Design changes to review before implementation

- Navigation §4.4 and §5.3–5.4, §5.10 cover page lifetime and the shared dock.
  Block world §4.3 and §5.8 cover pack chrome, pressed skins and local updates.
  Plan migration for existing packs before retiring the pixel bar skins.
- PRINCIPLES §2.5 names its exceptions. Bundled interaction sounds become one.
- The official-instruments-only rule in design_music §2 and §6 conflicts
  with curated effects. Propose a narrow exception for host-played interaction
  sounds. Keep score composition, the music socket and its single-song
  semantics intact. Specify component defaults, overrides, validation and
  compatibility in the component contract. The previous score-only
  `tap-cue` proposal is folded into `sound` (C2).
- The requester approved F0 on 2026-12-22. Each later step still follows the
  repository's design review and final documentation workflow.

### Decisions still open

Choose the icon set by comparing both on glass. Audition the effect palette,
decide whether **Touch sounds** starts enabled and which instruments to
replace. A component having a default sound is independent of the user's
global mute preference. Free-standing script-triggered effects, automatic
message sounds, custom vibration scripts and swipe navigation are outside
this proposal.

---

## Track

### Proposal written
**Date:** 2026-12-22
**Author:** Claude
**Change:** Measured the recording frame by frame, read the navigation, block world and music contracts, the press path, the player and the installed blur library; wrote this plan. The loading colour and remembered text sizes are in the working tree; none of this plan is built.
**Result:** Waiting for the author's review
**Next:** The author approves, then F1

---
### Clarified continuity, local feedback and sound quality
**Date:** 2026-12-22
**Author:** Codex
**Change:** Recorded the requester's Minecraft examples and revised preference for component defaults and selectable effects. Replaced the bar-first sequence and score-only interaction proposal. Corrected the assumption about the main Android surface.
**Result:** The plan now separates user intent from technical proposals, device targets and decisions that need listening or measurement.
**Next:** Review the revised scope and capture F0 evidence before implementing the relevant design changes.

---
### Checked against the code, and F0 started
**Date:** 2026-12-22
**Author:** Claude
**Change:** The canvas comparison moved ahead of the kept pages, which depend on it. Her own short scores came back beside the bundled sounds (PRINCIPLES §2.5). F1 was split: local press work goes with B, the rest of A5 waits for numbers. Named the tool that takes the measurements.
**Result:** The requester approved the changes and F0.
**Next:** Run the speed test on the phone and choose the canvas, then F1.

---
### Speed test corrected after review
**Date:** 2026-12-22
**Author:** Claude
**Change:** A review found that choosing canvas B turned both samples into B, that a late page could end the wait of the next one, and that unfinished waits were lost or shown as 0 ms. All were right and are fixed. Added the standard test, the drawn and empty times, and the counts for one press.
**Result:** Runs in the browser from start to finish. Nothing has run on a phone.
**Next:** The author runs the standard test on the phone and chooses the canvas, then F1.

---
### Phone results, and an engine instead of single fixes
**Date:** 2026-12-22
**Author:** Claude
**Change:** Two standard tests on a Samsung SM-S9260, release build. Power saving off: press 0.2 s, of which 0.15 s prepares unchanged light; a page seen before 0.3 s, 0.9 s when slow; a sheet 1.0 s. With power saving, press 0.32 s and page 0.8 s (1.7 s when slow): every page is first built lit and then again flat, because the state is read too late, and the test did not count the flat path. Only `TextureView` can be blurred, and it had fewer late frames. A recording shows art and text moving apart on the way back, since a `SurfaceView` lies outside the view tree.
**Result:** Keeping results is not enough: a button that sinks one block changes the inputs of sunlight and halo, though their results stay the same. Wrote the world engine design.
**Next:** The author reviews it, then the prototype. Still unexplained: about half of a sheet's second.

---
### The engine's prototype, and a test that can fail
**Date:** 2026-12-23
**Author:** Claude
**Change:** The author approved the design and the look of the browser sample; the prototype is built (world engine §7.6). Two reviews found that its test could pass without proof: a steady 30 frames, a look never drawn, a strike without a sound, an answer that took 88 ms, switches and preparing that never took place. All were right and are fixed, with tests. So are preparing that stopped halfway, touches that missed on wide screens, and a relighting of every place each minute.
**Result:** Checked on the desktop and in a browser. Nothing has run on a phone, and the module that reads the frame record has not been compiled here. Filling the images took up to 24 ms on the UI thread in the browser.
**Next:** The author builds it and runs the test with power saving on and off, listens to the fish, and films a press in slow motion. No more engine work until then.

---
### First phone results of the engine, and the next round
**Date:** 2026-12-24
**Author:** Claude
**Change:** The prototype ran on the author's phone (numbers in world engine §7.6). Swiping, pressing and switching pass, and feel right to the author; swiping while a room is prepared does not. The power-saving run was cut short by the screen going dark. A recording showed text one frame apart from its button once in ten quick presses, a sentence cut off after its first line, and her figure trembling on her way. All are fixed, the sentence for every page and for her own check of a room. Images are now filled in strips. At the author's wish near and far part while the camera moves, and the bar's drop stands out. A review found that strips could be begun over and over and never finished, which would also have made the test look better than it was; that is fixed and counted.
**Result:** In the browser, swiping while a room is prepared now misses no frame, with or without the layers. Nothing of this round has run on a phone.
**Next:** The author runs the test with power saving on and off, chooses how far near and far part and how the drop stands, and says how her leap looks. No new visual features until then.

---
### Second phone results: smooth once it is there, empty until then
**Date:** 2026-12-24
**Author:** Claude
**Change:** With near and far parted the phone holds 120 and 60 frames without a miss. Opening showed bare walls for about a second in each room, and a recording showed why the author found her way worse than before: Android cut her off at the edge of her own box, so she vanished in the air for 0.2 s. Browsers do not do that, and it had only been looked at there. After a sample in the browser that the author approved, her home now opens in one piece and lights up from where she stands, she walks from room to room with the finger, every place gets its picture before anything else is made, rooms made once stay while the app runs, and images are drawn off the finger's thread. A review found, rightly, that she still left the screen on fast swipes back, that buttons could be pressed before they were seen and did not darken at first, and that a room that failed counted as shown. All are reproduced, fixed and tested.
**Result:** In the browser both rooms light up after about half a second, no empty room follows, and swiping while a room is prepared misses no frame. Nothing of this round has run on a phone.
**Next:** The author runs the test with power saving on and off and says whether the opening feels long, whether her walk is right and how far near and far should part. No new features until then. After that: rooms kept on disk, so that opening does not wait at all (world engine §8). The cover is not to hide a wait that can be removed; that is the author's long-term aim.

---
### The engine moves into the app
**Date:** 2026-12-24
**Author:** Claude
**Change:** The author asked for the engine in the app itself, with everything the prototype lacked and without a switch back. Dock rooms, Chat, subpages and sheets now stand on it (world engine 0.6.0): fields, moving art, played changes, carrying and pinning her, pictures kept on the device, and two settings, how far near and far part (medium) and the bar's drop (raised). The prototype's page and rooms are gone. A review of that found, rightly, that a hidden room still took taps, that a subpage opened again could show its old content, that an old picture came back when a new one could not be drawn, that a change to any record touched every room, and that the speed test had gone with the prototype while nothing new had been measured. All five are fixed, with tests; the speed test now measures the app itself. Trying it in a browser found one more fault of its own, which would have kept the app from starting.
**Result:** In the browser all interactions work, her home opens without an empty room, and the standard test runs through. Nothing of this has run on a phone, and the module's new memory reading has not been compiled here.
**Next:** The author builds it and runs the standard test with power saving off and on, best with four dock rooms. The wait on opening is measured there first; whether her home should open before every room is ready is decided with those numbers. Open: how quick the camera is. Then B1, B3, C and D.

---
### What the phone showed of it, and a first batch of repairs
**Date:** 2026-12-29
**Author:** Claude
**Change:** The author used the build on the phone: it closes by itself at times, opens slowly, a switch sometimes does not arrive, subpages stutter, a button back to her home opened a second one, the add-task sheet moves badly, rooms want a wooden partition that is not seen at rest, she is black at night, and there was no way to say why it crashed. The author approved three changes of rules: her home opens once the place in front is there; no page twice on the stack; subpages come in with their content. Built with them: a sheet of our own, the partition, light on her, images freed at once, a record of the app's runs with a report (world engine 0.7.0, navigation 0.11.0, design_agent 0.14.0). A review by another session found nine faults, all right and fixed, with tests for most; the worst was a sheet that blocked the app after Chat had been opened above it, and that low memory was never heard on Android. A walk through it in a browser found one more: the bar and the camera apart after coming back from settings.
**Result:** All checks pass on the desktop, and the walks in the browser do. Nothing of this has run on a phone, and the Kotlin has not been compiled here. That the crashes come from memory is a guess.
**Next:** The author installs it once and sends the report if it closes again. Then the rooms are redrawn: three drafts of Today were shown, and the first, the wooden cabin, is taken unless the author picks another. That also has to solve text at night and the text in fields, which stands too high.

---
### The rooms are drawn anew
**Date:** 2026-12-29
**Author:** Claude
**Change:** The author picked the second draft, her desk seen close up. Today was drawn after it, with real tasks and goals, and her room to match (block world 0.8.0). Text at night is solved by lights along the paper. The text that stood too high in fields did so on the web only; the box of a checkbox stood off its words everywhere. Both are fixed, and so is a strip above a sheet in the wrong colour. Since an update never changes a room that exists, the author would not have seen any of it on the phone, so the author agreed to a button in the settings that puts the new shape on and brings along what was added, such as the habits she made there (patch log 0.4.0).
**Result:** All checks pass on the desktop. In the browser an old Today with habits, pages and tasks took the new shape and went back unchanged. Opening takes about 0.1 s longer than with the old rooms, on a computer slowed four times. Nothing of this has run on a phone.
**Next:** The author installs it, takes the new shape in the settings and looks at the habits and at the text at night. Open: with the largest text size and three goals the notes cover each other in part; the pages she made herself have no lamp and stay dark at night.
