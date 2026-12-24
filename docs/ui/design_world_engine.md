# World Engine (Places That Stay, Change Tracking, the Camera and Touch)

> **Scope:** The layer between the shell and the block renderer that keeps her home standing: which places are kept and prepared, what a change is allowed to recompute, the camera that moves between places, and the answer to a finger that waits for nothing else.
> **Version:** 0.5.0
> **Status:** Partially built (the prototype of §7.3 is there and has passed on a phone but for opening and for preparing while swiping; nothing in the app uses it)
> **Prerequisite:** [design_block_world.md](design_block_world.md) §4–§5; [design_navigation.md](design_navigation.md) §4.4, §5.2–§5.6; [design_renderer.md](design_renderer.md) §4–§5; [design_isolated_engine.md](../design_isolated_engine.md) §4, §5; [ADR-0005](../decisions/ADR-0005-skia-block-canvas.md); [plan_feel.md](../in_process/plan_feel.md)
> **Location:** `docs/ui/design_world_engine.md`
> **Code:** `app/src/world/**`, `app/modules/frame-times/**`

This document describes the whole engine. The code is its prototype, a page of
its own in debug mode (`/world`), and does less in places; §7.6 lists where.
Until the prototype has passed (§7.3), the app's own pages do not use it, and
the documents this one changes (§9) describe them as they are.

## 0. Design Intent

> BerryCubby is a home that goes on existing and can be touched. When the user
> opens it, the world is already there. When a finger touches a thing, the
> thing answers at once. When the user moves between rooms, space stays
> continuous. Computing, loading and preparing happen before the user could
> notice them.

A page is about 30,000 blocks and almost all of it stands still. It can feel
instant. Today it does not, for three reasons measured on the author's phone
(Samsung SM-S9260, release build, 2026-12-22):

- **Too late.** A page is laid out, coloured and lit after the tap that opens
  it, and thrown away when it is left. Going back to a page seen before takes
  0.3 s, or 0.9 s when slow. Nearly all of that time the page is empty.
- **In the wrong place.** The work runs on the thread that also handles the
  finger.
- **Without knowing what a change concerns.** Holding a button down prepares
  the light anew: 0.15 s of the 0.2 s it takes to answer. On the desktop, with
  every cache kept, a button that sinks by one block recomputes the sunlight
  and the halo, and both come out identical byte for byte.

## 1. Overview

```text
 her template and script ─► render tree ─► Scene of a place ─► products ─► still picture ─┐
                             (engine)       (kept, §4.1)       (§4.3)       + live parts   ├─► screen
 finger ───────────────────────────────────► Touch (§4.5) ─► presentation ────────────────┤
        └──────────────────────────────────► Camera (§4.4) ───────────────────────────────┘
```

| Part | What it does | Runs on |
|---|---|---|
| **World** | Knows every place, decides which are kept, prepared or put to sleep | JS |
| **Scene** | One place: its tree, layout and products, and what a change reaches | JS; products in the background (§5.2) |
| **Camera** | Where the user is looking between places | UI thread |
| **Touch** | What is under the finger and how it answers | UI thread |

It is not a new renderer. Stage A, stage B, the material buffers, the light
shader, text frames, effects and hit rules of the block world stay. The engine
changes **when** they run, **for what**, and **on which thread**.

## 2. Goals and Non-Goals

**Goals**
- A prepared place appears in the next frame, with text and art together.
- A finger is answered in the next frame, even while JS or a script is busy.
- A change recomputes only what depends on it.
- Places are one continuous space; every movement can be caught and reversed.
- The same in power saving: a simpler picture, never a slower one.

**Non-goals**
- Another game engine, or a drawing layer of our own under Skia.
- Drawing text, inputs or controls for screen readers ourselves. They stay
  native views.
- Any new freedom or duty for her. Her rooms, templates and scripts run
  unchanged. She may be told a place is prepared; she never prepares it.
- C++ as a first step. A computation that is not needed is no better in C++.
  It is the last fallback of §5.2.

## 3. Boundary and Ownership

| Belongs to | Stays there |
|---|---|
| Block world | What blocks look like: stage A and B, buffers, light, packs, effects, hit ranks |
| Renderer | The protocol, the tree and its validation |
| Navigation | The stack, which places exist, bands and insets, her body's rules |
| Isolated engine | Running her code; expansions without effects |
| **World engine** | Lifetime of places, preparation, dependencies between products, the still picture, the camera, the pressed look |

The engine never calls her code. It asks the isolated engine for trees.

## 4. Interfaces and Data Shapes

### 4.1 Places

A **place** is one page the user can stand in: a dock room's root page, Chat, a
subpage or a sheet. Two things about it are kept apart:

```ts
/** What can be drawn before anyone comes. Shared by every opening of the same page. */
interface Prepared {
  key: string                               // room version, page, params, width, font scale, language, pack
  revision: string                          // the room's state and the records it was read from
  scene: Scene
  still: Still | null                       // §4.2
}

/** One opening of a page. The same page may be open twice. */
interface Visit {
  key: string                               // the stack entry (navigation §4.4)
  state: 'active' | 'ready' | 'asleep'
  prepared: Prepared
  tree: RenderTree | null                   // from the live room; null until it answers
  scroll: number; focus?: NodeId; drafts: Drafts
}
```

- **Shared:** art, layout, light, pictures. **Never shared:** scroll position,
  focus, drafts, a press, a transition.
- Node ids in `Prepared` are the page's own (`save`), without the instance in
  front (`trial/save`, `p3/save`), so an expansion and an opening of the same
  page name the same nodes.
- A dock place has one visit for the app session.

| State | Which | Runs |
|---|---|---|
| `active` | The place in front, and every place in view while the camera moves | Everything |
| `ready` | Dock places; places one tap away (§5.1) | Nothing. Changes to its tree are taken in; its clock stands |
| `asleep` | The rest | Nothing |

### 4.2 Layers of a place

| Layer | Contains | Changes when |
|---|---|---|
| **Still picture** | Everything that stands still, lit, at physical pixels | The room is changed, a light switches, the sun moves a step |
| **Live parts** | Rippling water, `frames`, palette cycling, effects | On the UI clock, only within their own bounds |
| **Text** | Native text frames, inputs | Its data |
| **Presentation** | Pressed looks, a dragged piece, a piece in transition | The finger |

- The **still picture** (`Still`) is one image per surface tile strip of the
  visible window and its scroll margin. The light shader fills it once.
  Redrawing or moving a place copies an image; it does not light 30,000 blocks
  again.
- **Live parts** are drawn over it by the same shader with the same inputs, so
  no seam shows. While the camera moves they hold their current step.
- **Text and picture share one native parent.** Whatever moves, fades or
  reveals a place moves both. On Android the canvas is therefore a
  `TextureView`: a `SurfaceView` lies outside the view tree, and its picture
  jumps ahead while the text slides in.
- **Pressed pictures** are part of the presentation, made ahead (§4.5).
- **Near and far part while the camera moves.** The still picture comes apart
  into three layers: the view behind a window; the wall with all text, controls
  and what touches them; and the things that stand free in front, with their
  shadows and their light. On the way the near ones move a little farther than
  the wall and the far ones a little less, by the same part of the way (none,
  0.04, 0.08 or 0.14 of the screen; none with reduced motion). At rest the three
  are the still picture again, to within 3 of 255.
  - The engine decides what is near from the page itself: a piece that holds
    nothing, follows nothing, is not pressed and is not covered by, or touching,
    anything that stays on the wall. Her rooms say nothing about it.
  - A layer is a view that moves. Nothing is drawn for it on the way.
  - Under the things in front there is the wall as it is without them. A window
    is seen through its panes only, and the view goes on beyond its edges as its
    own mirror image.
  - Until the layers of a changed place are made, it stays in one piece.
- A page at rest with no live parts draws nothing.

### 4.3 Products and what they depend on

Everything derived from a scene is a **product**. It declares its inputs, and
nothing else may make it run.

```ts
interface Product<In, Out> {
  name: string
  inputs(scene: SceneView): In              // only what it reads, already narrowed
  same(a: In, b: In): boolean               // equal inputs: not run
  make(input: In): Out                      // pure; may run on another thread
  equal?(a: Out, b: Out): boolean           // equal result: what depends on it is not run
}
```

| Product | Its inputs, and no more |
|---|---|
| Layout | Tree, column width, font scale, language, text sizes |
| Raster of an art (stage A) | Art, size, variant, pack |
| Material tile, fallback tile | The pieces that reach this tile; the waterline of the tile above |
| Light choice | Every emitting piece and its `light`, the visible window: which four count |
| Sunlight field | The step of the hour, the openings, the blocks in the way of their beams |
| Halo toward the viewer | Sunlight, emitting blocks, the colours of the blocks they light |
| Reflection | The rows above each waterline, however many tiles they cross |
| Contrast looks | The lit picture under each text frame |
| Pressed picture of a control | The scene around it with that control pressed, sunlight and halo unchanged |
| Still picture | All of the above |

**Reach.** A piece concerns more than its own tiles: its shadow, a lamp's
light, a mirror below it, whatever follows it. Each product states the reach of
a piece, and a change marks everything in the reach of where the piece was and
of where it is. A reach that is too large costs time; one that is too small is a
bug, and §7.4 looks for it.

Changes, from cheapest to dearest:

| Change | May run |
|---|---|
| Press, release, camera | Nothing in this table |
| A number or a word | Layout. If no box changes, only that text frame; if one does, everything that moves with it |
| A task checked off | Its raster, its tiles, that part of the still picture |
| A piece moved | Everything in its reach, before and after, and its followers. Sunlight and halo only if it stood or stands in them |
| A lamp switched or moved | The light choice, and the picture in the reach of every light that came, went or changed |
| A window changed | Sunlight, halo, the still picture. The old picture stays until the new one is whole |
| The sun moved a step | The same, behind everything else |
| Pack, width, font scale | Everything, behind the old picture |

**The sun moves in steps of ten minutes.** A step relights a whole place, and
nobody sees one minute's difference. The new picture, the ink of the text and
every pressed picture are made first and replace the old ones together, so no
control is without its pressed look meanwhile. A change by her or the user does
not wait for that: it is shown in the light that is there, and the step follows.
Results for the old and the new light are both kept until then.

**Pressing is not a change of the scene.** The block world gives `pressed` to
the scene as a state of the piece today. It becomes presentation (§4.5).

### 4.4 The camera

Dock places stand side by side in dock order, Chat last, mirrored for
right-to-left languages. The bar stands in front of
them and does not move with them; her figure has rules of its own (§5.6).

```ts
interface Camera {
  at: SharedValue<number>                   // 0 is the first place, 1.5 halfway to the third
  goTo(index: number): void                 // from where it is, with the speed it has
  settled: SharedValue<boolean>
}
```

- A drag moves `at` with the finger, one to one. Beyond the first and last
  place it gives way less and less.
- On release it goes to the nearer place, or onward when flicked. It moves on a
  spring without overshoot, `motion.gentle` at most, whatever the distance.
- Any touch while it moves catches it where it is. A new goal starts from the
  current position and speed; movements never queue.
- The bar's drop of water is a function of `at` under the finger, and follows it
  otherwise. It stands out of the bar, dives into it to travel and comes up
  where it arrives. Whether raised or in the bar is the author's choice (§8).
- The route, the front place and what she is told change once, when the camera
  settles. Places passed on the way were not visited.

### 4.5 Touch

For the active place the UI thread holds the controls' boxes in hit order
(block world §5.5), refreshed whenever the layout changes, and how far the page
stands from the edge of its place: on a wide screen the column is in the middle,
and a touch is looked up where the thing is drawn.

- **Down, at once:** the control darkens slightly. That needs no decision about
  what the finger means, so it does not wait.
- **It sinks** one block when the finger has stayed 40 ms or lifts as a tap. On
  a surface that cannot scroll it sinks at once. A swipe across ten controls
  therefore dims them faintly and makes none of them jump.
- **The sunk look is a picture made ahead**, not the still picture's pixels
  moved: a flat picture does not know what is behind a round corner, where the
  shadow goes, or what lies on top. For each control of the active place the
  scene is drawn once more with it pressed, by the same path as everything else,
  and the part that differs is kept. So wall, shadow, decoration in front and
  followers are right by construction. Its label moves with it. Disabled
  controls do nothing.
- **The dark shape comes with the place's own picture,** so a control answers
  from the first moment it can be touched. Until its sunk look is there, or while
  that is made anew, it only darkens.
- **Only what is on the screen can be touched:** the controls of the picture that
  is shown, not of one that is still being made.
- **The label moves one frame after the picture is asked to.** On Android a
  `TextureView` shows a newly drawn picture in the frame after the one it was
  drawn in, while a moved view shows in the same frame. When a picture changes in
  two frames running it may show the second at once, without its text; so a sunk
  look lasts at least 50 ms, however quickly it is let go.
- **Up:** it returns, and the tap goes to JS. A scroll, a drag away or a
  cancelled touch takes the look back and sends nothing.
- **Sound and haptics** (plan_feel B3, C) hang on these moments: a strike at
  contact, a button when the tap counts, a piece when it lands. None waits for
  an animation to end or for her script.
- A `tap-area` gets no look of ours; what it does is hers.

## 5. Runtime

### 5.1 What is prepared, and when

In this order, one place at a time. **Every dock place first gets its picture and
text;** pressed looks and layers follow when all have theirs.

1. The place in front.
2. The other dock places.
3. Subpages and sheets that a control of the front place opens, known from its
   earlier taps and from its links.
4. After she changes a room: that room's places again. When she says a room is
   finished, it is ready to be opened.

**A place nobody has visited is prepared without visiting it.** Its tree comes
from the trial expansion of the isolated engine (§4): a scratch runtime loads
the room's script and opens the page from the committed state, and commits,
writes, navigates and publishes nothing. Chat is not marked read, and she is
not told.

**The user always goes first** (isolated engine §4.3, preparation):
- the engine's queue has two lanes. Preparation enters the lower one **turn by
  turn**; a turn for a live room always goes before the next one;
- a preparing turn has a budget of 50 ms, loading included. A room that needs
  longer is not prepared ahead; it opens as a miss;
- a finger going down, or a newer version of the room, cancels what has not
  started and drops what comes back.

So a tap waits for one preparing turn at most. §7.3 measures it.

A place that fails, or whose surroundings change while its first picture is
made, does not hold up the next one.

#### 5.1.1 From prepared to live

On opening, the live room answers with the real tree a moment later.

- **Same revision** (the room's version, its state and the records it read have
  not changed since): what was prepared is what the live room will say. It is
  shown at once, whole.
- **Another revision:** what depends on no data is shown at once. Text and
  controls that read data wait for the live tree. **No outdated task, sum,
  count or control is ever shown,** not even for one frame. This counts as a
  miss.
- Time is not a revision: a countdown shows its value of now, computed as the
  live page does. A page whose expansion reads the clock in any other way is
  treated as another revision.
- A tap before the live tree is there is answered to the eye and held. It is
  delivered when the live tree has the same node, enabled and with the same key
  in its list; otherwise it is dropped.
- While a place is ready, a change to a record it read, or to its room, prepares
  it again.

### 5.2 Where the work runs

- Products are pure, so they can leave the JS thread. The first choice is a
  background runtime of `react-native-worklets`, which can load the same
  modules. That needs its Bundle Mode and is not yet tried in this app.
- Fallback: slices of at most 4 ms on the JS thread, yielding to touches.
- Last: the loops of stage A and B in C++, with the TypeScript kept as the
  reference and compared in tests.
- The light itself is already on the GPU. Its blurs follow only if the still
  picture proves too slow to refresh.
- Results are handed over whole. A result for an older key or revision is
  dropped.

**The images are drawn on the JS thread,** which has a graphics context of its
own, in strips of 16 rows with a pause after each. What is slow about a picture,
its light, therefore never holds the thread that has the finger. That thread gets
the strips as plain pixels and only puts them together:
- It takes at most 3 ms of a frame, 1.5 ms while something moves, and 5 ms when
  the user looks at a bare wall. One strip may take longer; the test shows it.
- A place in view without a picture goes before everything. Work nobody waits
  for stands back while a finger is down or the camera moves, for a second at
  most, and lets three frames go by after one that came late.
- **What is begun is finished.** A pressed picture or a layer that comes in later
  does not start the picture again. Only an image no longer wanted is given up.
- A place is ready when its last image is there, not when it is worked out.

The JS thread also runs everything else of the app. A drawing thread of its own
is the next step if the phone still shows stops while a place is prepared.

### 5.3 Becoming visible

- A place is shown when its still picture and its text are both there. Text
  never comes first.
- If the user reaches a place that is not ready, the movement starts all the
  same. The place shows its wall and floor, and its content appears in one
  piece. This counts as a **miss** (§7.1).

**Her home opens in one piece.** The first time in an app session its dock places
are covered until each has its picture and text, so that nobody ever swipes into
an empty room:
- The cover is the wall of the place in front, in the light of the hour, and she
  hops on the spot where she will stand. Both are kept on the device from the last
  time; without that it is the pack's own wall.
- Then the place lights up from where she stands, cell by cell, in 0.62 s, and
  the bar comes up. The camera follows a finger from the first moment of that. A
  control can be pressed as soon as the light has reached all of it, and not
  before: nobody sets off a thing that cannot be seen.
- A place that cannot be shown does not hold it up, and nothing does for more than
  8 s. Such a place is missing, and is never counted as shown.
- The places outlive the page. Opened again they are covered for a tenth of a
  second, until the page has drawn them, and nothing lights up.

**The cover is not the answer to waiting.** It keeps one half-made thing out of
sight while a home is drawn for the first time. What removes the wait is that
rooms made once are kept, also after the app was closed (§8).

### 5.4 Gestures

| Starts | Goes to |
|---|---|
| In the system's back area at either edge | The system's back |
| On her figure, on a lifted piece in arrange mode, on a control that slides | That thing |
| In a region that scrolls sideways | The region; at its end, the camera |
| Mostly sideways, anywhere else on a dock place | The camera |
| Mostly up or down | The page's scroll |

The direction is decided once, after 8 points of travel. The camera moves only
between dock places; subpages and sheets have no neighbours.

### 5.5 Subpages and sheets

In the first version they keep the native stack: back gesture, keyboard, deep
links and screen readers stay as they are. They gain preparation (§5.1), the
still picture and the shared parent of text and art, so they open whole and
return whole. Growing a subpage out of the thing that was tapped, and a sheet
that follows the finger, come after the dock places are proven (§8). Platform
screens such as settings keep the plain platform transition for good.

### 5.6 Her figure

**There is one of her.** Today every room keeps a placement of her body, and in
her own room `me` stands in the scene (navigation §5.6). Side by side, two
places in view would show her twice. So she is drawn once, in front of the
places. A place in view that she is not in shows its `me` empty.

**Her home is one continuous space, and she walks through it.** Between her
placement in one place, or where `me` stands, and that in the next there is one
straight way, through the door post. Where she is on it follows the camera, a
little behind it, also under a finger: she stops halfway when it stops, and turns
round when it does.
- **She is never out of view on her way,** however fast the finger is. The nearer
  she is to the edge of the screen, the quicker she catches up; at the edge she
  goes as fast as that does.
- She takes light steps, three from place to place, counted by the way she has
  gone. When she hurries they get longer, not faster than 5.5 a second: quicker
  ones look like trembling. She leans into her way, first the lean and then the
  turn, and her shadow stays on the ground.
- A spot that moves is walked to as well. She never jumps.

She does not follow to Chat, where she has no place; she stays in the last that
has one. To a place that was not ready she walks when it is. Nothing here asks
her model.

Three things stay apart: **where she is** (one place, for the whole home),
**where she likes to stand** (a placement per room, as today) and **the pin**,
which fixes her spot in that room. A pin does not hold her in the room: two
rooms may each have one, and she stands at the pinned spot of the room she comes
into. This keeps what pins mean today.

Building ends when the user leaves the page (block world §5.10.1), so she has
nothing to stay behind for. That she sometimes stays, because she rests or is
busy with something of her own, is a later step and hers to decide (§8).

### 5.7 Power saving, reduced motion, web

- **Power saving** is known before the first place is prepared and is one value
  for the whole app. The fallback layer (block world §5.9) fills the still
  picture instead of the light shader. All other rules, budgets and acceptance
  tests are the same.
- Switching it prepares the other picture behind the current one.
- **Reduced motion:** the camera cuts instead of gliding, except under the
  finger. Pressed looks darken without moving.
- **Web:** the same parts with Skia's web build. Preparation runs in slices.

### 5.8 Memory

A full screen of 1080 × 2340 is 9.6 MiB. A place may have more: the scroll
margin, a second picture while it is replaced, pressed pictures (about 0.5 MiB
for a wide button, active place only), the light's textures and the canvas's own
buffers.

- Pictures cover the visible window and half a screen above and below.
- At most one place at a time holds two versions of its picture.
- The budget is 60 MiB over today at the highest moment, counted by the system
  for the whole process, graphics memory included. Provisional until measured.
- Under pressure, in this order: pressed pictures, pictures of asleep places,
  then of ready places farthest from the front, then products, then trees of
  asleep places, which can be expanded again.
- Never dropped: scroll positions, drafts, focus and anything else only the user
  could give back.

Of the pictures nothing is stored on disk yet, only the colour of each wall and
where she stood. The phone showed a wait on opening, so pictures on disk are
planned (§8).

## 6. Invariants

1. No product runs because of a press, a release or the camera.
2. A product runs only when an input it declares has changed.
3. Text and art of a place appear, move and disappear together.
4. Every movement can be caught, reversed or replaced at any moment.
5. An animation never adds a wait: nothing usable is held back until it ends.
   The one exception, until pictures are kept on disk, is the first opening
   (§5.3): the place in front waits for its neighbours.
6. Preparing has no effect that anyone, or any record, could notice.
7. Data and controls on screen are never older than the state behind them.
8. Power saving changes the picture, never the timing.
9. A picture made step by step and one made from scratch are identical.
10. Her rooms need no change.
11. Preparing never makes the user wait for more than one short turn.

## 7. Failure Modes and Validation

### 7.1 Counters

The engine's panel in debug mode counts products run and reused by name, places
prepared, misses, the memory of the kept pictures, and how long each step of
preparing held its thread. It also runs a test of a minute and a half that
touches the world through the same functions as a finger. The screen stays on
meanwhile; if the app is left or the screen goes dark, the test does not count.

**Frames** come from the system's own record of the window's frames (Android
`FrameMetrics`), read by a module of ours on a thread of its own.
- Smoothness is judged against the rate the system allowed at that moment, which
  phones change as they go: ticks that passed without a new frame, and frames
  that were ready later than the time they were given. A steady 30 frames on a
  screen of 120 is a failure.
- Where there is no such record, the times are estimates and nothing passes.

**When an answer was seen is worked out, not measured.** The record says when
each frame was ready, not what was in it. A moved view is taken to be in the
frame that was being made when it moved, a drawn picture in the next frame that
begins. A frame that is ready in time counts at its own tick; a late one as many
ticks later as it was late, so a slow frame is a slow answer. A frame that was
over before the touch answers nothing. Once, a slow-motion video has to confirm
that this is right.

**What is missing does not pass.**
- The number of answers expected is the number of touches made, not the number
  of answers that came back.
- A press counts when a look for it was there to be drawn.
- A strike counts when its sound was handed to the system, by the UI thread
  itself. The panel says how many were handed over late or not at all, and
  whether the sound output was running. When it is heard needs an ear or a
  video.
- A test done while a place is prepared counts only if that work really went on
  for at least 80% of it. Otherwise it says nothing.
- A place counts as prepared when all its images are filled. The panel says how
  often that happened, how often during the swiping, how many pictures were given
  up, and how long the filling took. Swiping passes only if at least one place
  got done meanwhile: work that is always cut short disturbs nobody.

For the longest stop under load the panel names what the app was doing then.
Swiping is measured with near and far in one piece and parted, so that the cost
of that is seen. At the end the page is opened anew, from nothing, and swiped from
the first frame that can be. The panel says how long it took until her home lit
up and how long a room without a picture was in front after that. A place that
failed or was too slow is named as missing, and then opening has not passed.

### 7.2 Failures

| Failure | Behaviour |
|---|---|
| A place cannot be expanded or prepared | It is prepared when opened, as a miss; `problem` reported once |
| A product throws | The old picture stays; `problem` reported |
| The background runtime is missing or fails | Slices on the JS thread |
| No memory for a still picture | The place is drawn directly, as today |
| The app returns from the background with its surfaces lost | The still picture is uploaded or filled again before the place is shown |

### 7.3 The prototype, and what it must show

Two real dock places, a lamp, a wooden fish that sounds when struck, and two
buttons: a plain one, and a hard one with round corners, a shadow, a decoration
lying over it and a small piece that follows it. On the author's phone, release
build, **with power saving off and on**. Each time is the 95th percentile.

| Question | Passes when |
|---|---|
| Does the still picture move smoothly? | Swiping for ten seconds: no frame over 34 ms, under 1% late for the display's rate |
| Does the finger get its answer? | Touch to first change in at most two frames, also with JS blocked for 0.5 s |
| Is the pressed look right? | The hard button pressed 100 times: equal to today's picture, no trace left |
| Does a press disturb the world? | 0 products run |
| Does a switch wait? | Tap to first movement in at most two frames; no empty frame, no text without art |
| Can movement be caught? | 20 quick switches; half a swipe back, then a tap on another place: no jump, no queue, the right place at the end |
| Does opening wait? | Dock places uncovered within 3 s of opening the page, none missing, and no empty room after that |
| Does preparing get in the way? | A slow page is being prepared: a tap waits at most 50 ms more in the queue |
| Is anything outdated shown? | She changes a room, and a record changes, while the place is prepared: never the old content |
| Do the strikes keep up? | JS blocked for 0.5 s, ten quick strikes over music: ten sounds, each within 50 ms of its own touch, none made up for later |
| Does it fit, and does it last? | Within §5.8 at the highest moment; after ten minutes of use the times and the memory are as at the start |

These are targets, not measurements.

The panel's test covers the swipe, presses (also with JS blocked), 100 presses of
the hard button, products run by presses, 20 quick switches, ten strikes, and
swiping, pressing and tapping while the other place is prepared over and over.
Catching a movement halfway and outdated content are tested on the desktop. Ten
minutes of use, music under the strikes, and whether times are right (§7.1) are
checked by hand.

**The parts stand by themselves.** Keeping places, change tracking, the still
picture, touch on the UI thread, preparing and the camera are each measured with
the others switched off. A part that fails is stopped and its cause found; a
part that has proven itself is kept.

A sample in the browser runs beside it for the look and feel of the movements.
It proves nothing about speed.

### 7.4 Is it still the same picture?

Automated, on the desktop, for both picture kinds:

1. A room is built from a random seed, with windows, lamps, water, followers and
   text.
2. Several hundred random changes follow: move, add or remove a piece, switch or
   move a lamp, open or close a window, change a text so that it wraps, change
   the hour, press and release.
3. After every change, each product made step by step is compared with the same
   product made from scratch, bytes to bytes; from time to time the drawn
   picture too.
4. A difference prints the seed and the changes that led to it. Such a case is
   kept as a test.

The tests make 300 such changes each time, over five seeds and both picture
kinds; `ENGINE_STEPS` makes the walk longer. A press is compared apart from
them: every pressed picture laid over the still one equals the whole page drawn
with that control pressed.

To follow with §7.5: the official rooms, and a reach made too small on purpose,
which must be caught.

### 7.5 Moving over

Old and new path live side by side, chosen per place. Order: prototype, dock
places, subpages and sheets, then removal of the old path. Each step is a build
the author can use, and passes §7.3 again.

### 7.6 What the prototype does not do yet

| Part | In the prototype |
|---|---|
| Places (§4.1) | Two rooms made for it, with the user's real tasks, and a page standing in for Chat. One object per place; `Prepared` and `Visit` are not apart. No subpages or sheets |
| Outdated data (§5.1.1) | A change to a record prepares the other place anew; until that is done its old content can be seen |
| Reach (§4.3) | Tiles are kept by what reaches them; the light of a page is always made whole |
| Still picture (§4.2) | The whole page, not a window of it. No live parts |
| Where the work runs (§5.2) | On the JS thread, with pauses between the steps, of which several take longer than 4 ms: on the author's phone up to 117 ms for a pressed look, 90 ms for a picture. That thread does not have the finger, so they make a room ready later, not a swipe uneven |
| A finger going down (§5.1) | Does not cancel preparing |
| Opening (§5.3) | Made from nothing each time the app starts; the user waits for both rooms |
| Memory (§5.8) | Counted for the pictures. Nothing is let go under pressure |
| Haptics (§4.5) | None. The knock is computed, not recorded; it is there to test the path |

**On the author's phone** (Samsung SM-S9260, release build). The first numbers
are from 2026-12-23, before images were filled in strips; the second from
2026-12-24, with strips and layers, before they were drawn on the JS thread and
before her home opened in one piece. What came after has not run on a phone.

| | Power saving off | On |
|---|---|---|
| Swiping 10 s | 120 of 120 frames, none missed | 60 of 60, until the screen went dark |
| Press to a change, 95%, worked out | 17 ms; 14 with JS blocked | 29 ms; 25 with JS blocked |
| Bar tap to movement, 95% | 14 ms | 26 ms |
| Products run by a press | 0 | 0 |
| Swiping while a place is prepared, first | 105 of 120, longest stop 158 ms | 58 of 60, longest 50 ms |
| The same, second: in one piece / parted | 116 / 114 of 120, longest stop 50 / 75 ms | 59 / 59 of 60, 50 / 33 ms |
| Swiping with near and far parted, second | 120 of 120, none missed | 60 of 60, none missed |
| Opened and swiped at once, second | a bare wall in front for 1.0 s | 1.2 s |

The author finds the knock and the swiping in step with the finger. Preparing
while swiping and opening do not pass. Filling took up to 60 ms in one go even in
strips, so it left that thread.

The prototype's look is a style pack of its own, `CALM_CABIN`, from the browser
sample; no room of the app uses it.

## 8. Deferred and Open

**Planned, after the phone has confirmed what is there: rooms that outlive the
app.** What was drawn once is kept on the device, also when the app was closed.
The next opening shows it at once and lets the user move at once; what changed
since follows behind it. To be designed first:
- what is kept is the art of a place, without text. Text and controls that read
  data come from the present state, as in §5.1.1: nothing outdated is ever shown;
- when a kept picture still fits (room version, pack, size of the screen, kind of
  picture, hour), and how a new light or a rebuilt room replaces it;
- how much is kept, and that it goes with the room, a restore and the demo.

**Deferred:** subpages growing from what was tapped; sheets under the finger; a
new task hopping from the sheet into the list; C++; iOS measurements.

She may also stay behind in a place of her own accord (§5.6).

**For the author to decide,** in the prototype's panel: how far near and far part
(§4.2), whether the bar's drop is raised (§4.4), and how quick the camera is.

## 9. What This Changes Elsewhere

Written into those documents when the prototype has passed:
- navigation §5.2 (dock switch is a camera move, sideways swipe), §5.3 (dock
  places keep their page instance), §5.6 (one figure across places);
- block world §5.4 and §5.9 (the still picture), §4.9 and §5.5 (`pressed` as
  presentation), §7.3 (limits measured on a phone);
- renderer §5.1 (pages prepared before they are opened).

## Changelog

Full history: [World Engine Changelog](../changelog/design_world_engine.md).
