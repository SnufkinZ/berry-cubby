# World Engine (Places That Stay, Change Tracking, the Camera and Touch)

> **Scope:** The layer between the shell and the block renderer that keeps her home standing: which places are kept and prepared, what a change is allowed to recompute, the camera that moves between places, and the answer to a finger that waits for nothing else.
> **Version:** 0.7.1
> **Status:** Partially built (it draws her home and every block page above it; what is missing is in §7.6, and this version has not been measured on a phone)
> **Prerequisite:** [design_block_world.md](design_block_world.md) §4–§5; [design_navigation.md](design_navigation.md) §4.4, §5.2–§5.6; [design_renderer.md](design_renderer.md) §4–§5; [design_isolated_engine.md](../design_isolated_engine.md) §4, §5; [ADR-0005](../decisions/ADR-0005-skia-block-canvas.md); [plan_feel.md](../in_process/plan_feel.md)
> **Location:** `docs/ui/design_world_engine.md`
> **Code:** `app/src/world/**`, `app/modules/frame-times/**`

It draws the dock rooms, and every subpage and sheet of a block room. A page also
has a live form, drawn on demand by the block renderer, for the few things a
still picture cannot do (§5.9).

## 0. Design Intent

> BerryCubby is a home that goes on existing and can be touched. When the user
> opens it, the world is already there. When a finger touches a thing, the
> thing answers at once. When the user moves between rooms, space stays
> continuous. Computing, loading and preparing happen before the user could
> notice them.

A page is about 30,000 blocks and almost all of it stands still. It can feel
instant. Drawn on demand it does not, for three reasons measured on the author's
phone (Samsung SM-S9260, release build, 2026-12-22):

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
subpage or a sheet. Chat is a place of the camera only; it is a native page.

```ts
/** One page as it is drawn. It outlives the screen it is shown on. */
class Place {
  shown: Shown | null                       // picture, text, fields and controls that belong together
  looks: Map<NodeId, PressedLook>           // §4.5
  depth: Depth | null                       // near and far, §4.2
  live: Live | null                         // what moves by itself
  show(tree, around): Promise<boolean>      // true once this tree is on show
  surround(around): void                    // hour, power saving, insets, reduced motion
  untilSeen(): Promise<void>                // what is shown now is on the screen
  get outdated(): boolean                   // it was told to show something newer than it does
}

/** The dock places in their order, or one page by itself (§5.5). */
class Home {
  start(front): Promise<void>               // the place in front, then the others
  live(room, { session, instance }): void   // follow the room that is open now
  visit(i): Promise<void>                   // the user is there: open its room
  changed(room): void                       // the room itself was changed
  tap(i, node, at): void                    // held until the live room can take it
  look(report, onFailure, onDoubt): Stop    // a page shows it
}
```

- **Never shared between two openings of a page:** scroll position, focus,
  drafts, a press.
- Node ids of a place are the page's own (`save`), without the instance in front
  (`trial/save`, `p3/save`), so an expansion and an opening of the same page
  name the same nodes.
- A dock place stays for the app session, also when the row of the dock changes
  around it, as long as its room is in the row. Of the pages above her home the last
  6 are kept, each with what it was made of (§5.5).

### 4.2 Layers of a place

| Layer | Contains | Changes when |
|---|---|---|
| **Still picture** | Everything that stands still, lit, at physical pixels | The room is changed, a light switches, the sun moves a step |
| **Live parts** | Rippling water, `frames`, palette cycling, effects | On the UI clock, only within their own bounds |
| **Text** | Native text frames, inputs | Its data |
| **Presentation** | Pressed looks, a dragged piece, a piece in transition | The finger |

- The **still picture** is one image of the whole page, put together from strips
  (§5.2). The light shader fills it once. Redrawing or moving a place copies an
  image; it does not light 30,000 blocks again.
- **Live parts** are one more drawing over it, no larger than what moves, by the
  same shader with the same inputs, so no seam shows. While the camera moves they
  hold their current step.
- **A change is played** while the user looks: pieces pop in, puff away, hop or
  sparkle over the new picture (block world §5.10), and their text goes with
  them. Out of view, or with reduced motion, the new picture is simply there.
- **Inputs** are native fields over the picture. The engine draws what is around
  them.
- **Reveal and increased contrast** (block world §4.8) lay a plate under a text or
  outline it, by the still picture beneath.
- **Text and picture share one native parent.** Whatever moves, fades or
  reveals a place moves both. On Android the canvas is therefore a
  `TextureView`: a `SurfaceView` lies outside the view tree, and its picture
  jumps ahead while the text slides in.
- **Pressed pictures** are part of the presentation, made ahead (§4.5).
- **Near and far part while the camera moves.** The still picture comes apart
  into three layers: the view behind a window; the wall with all text, controls
  and what touches them; and the things that stand free in front, with their
  shadows and their light. On the way the near ones move a little farther than
  the wall and the far ones a little less, by the same part of the way: 0.08 of
  the screen, or none, 0.04 or 0.14 as the user chooses (§5.7); none with reduced
  motion. At rest the three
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
- On release it goes to the nearer place, or onward when flicked, from 0.45 places a
  second. Pulled 0.4 of the way on, it goes on without a flick. Caught on its way and
  flicked on again it goes one place farther; flicked back, to the last one. Held
  between two places and let go near one, it goes to that one. It moves on a
  spring without overshoot, `motion.gentle` at most, whatever the distance.
- Any touch while it moves catches it where it is. A new goal starts from the
  current position and speed; movements never queue.
- The bar's drop of water is a function of `at` under the finger, and follows it
  otherwise. It stands out of the bar, dives into it to travel and comes up
  where it arrives. The user may have it lie in the bar instead (§5.7).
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
  is shown, not of one that is still being made. A place that is hidden (§5.1.1)
  has none, for a finger, a long press, a screen reader or a keyboard.
- **The label moves one frame after the picture is asked to.** On Android a
  `TextureView` shows a newly drawn picture in the frame after the one it was
  drawn in, while a moved view shows in the same frame. When a picture changes in
  two frames running it may show the second at once, without its text; so a sunk
  look lasts at least 50 ms, however quickly it is let go.
- **A control that opens a page stays down** until that page comes in (§5.5), so the
  finger has its answer while the page is made. Only that one: any other goes up as
  ever.
- **Up:** it returns, and the tap goes to JS. A scroll, a drag away or a
  cancelled touch takes the look back and sends nothing.
- **Sound and haptics** (plan_feel B3, C) will hang on these moments: a button
  when the tap counts, a piece when it lands. None waits for an animation to end
  or for her script.
- **She is in front of everything** and is asked first: a tap talks to her, a drag
  carries her (§5.6), resting on her opens the pin menu.
- **Resting on the page** for half a second reveals the text under the finger
  (block world §5.5). Lifting is then no tap.
- A live page over a place (§5.9) takes its own touches. The camera still takes a
  sideways drag there.
- A `tap-area` gets no look of ours; what it does is hers.

## 5. Runtime

### 5.1 What is prepared, and when

In this order, one place at a time. **Every dock place first gets its picture and
text;** pressed looks and layers follow when all have theirs and the light is on.

1. The place in front.
2. The other dock places, the nearest first.
3. Up to 5 further pages of the room in front, 1.2 s after the user came to it, and
   again when one of them is outdated. Not while the phone is low on memory (§5.8).
4. After she changes a room: that room's place again.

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
- a change to the room, to its state or to a record it may read cancels what has
  not started and drops what comes back. Other records do not.

So a tap waits for one preparing turn at most. §7.3 measures it.

A place that fails, or whose surroundings change while its first picture is
made, does not hold up the next one.

#### 5.1.1 From prepared to live, and what a change concerns

When the user reaches a place its room is opened, and the live room answers with
the real tree a moment later. If that says what was prepared, nothing is drawn
again.

**A place knows what it was read from:** the types of the records its page asked
for. A change to other records does not reach it: it is not hidden, not asked and
not prepared again. A live room answers for itself, by the queries it has open. The
grain is the type, not the single record.

**While what it shows may be outdated, a place is in doubt.** That begins when a
record it reads or the room itself changes, and for a place nobody was in also
when the day does. It ends when the new picture and its text are on the screen,
even if they say the same as before.
- **A place in doubt is hidden** as soon as it is out of view, and nobody comes
  upon it: it is a bare wall until it is right again. Picture, text and controls
  go by that one state.
- A place in view stays. It changes before the user's eyes.
- **If the new page cannot be drawn, the old one does not come back.** The live
  page takes over (§5.9), until a later picture succeeds. A picture that is right
  stays when only its next light or a pressed look could not be made.
- A room in which something she built waits to be seen keeps the page of before
  until the user comes to watch (block world §5.10.1).
- A page above her home that is not known to be right (§5.5) starts in doubt: it is
  seen once the live room has said what is there now.

A tap before the live tree is there is answered to the eye and held. It is
delivered when the live tree has the same node, enabled; otherwise it is dropped.

### 5.2 Where the work runs

- Products are pure. They run on the JS thread, a step at a time, with a pause
  after each, so taps go first. The aim is 4 ms a step; several take longer
  (§7.6).
- If the phone still shows stops while a place is prepared, they move to a
  background runtime of `react-native-worklets`. After that, the loops of stage A
  and B in C++, with the TypeScript kept as the reference and compared in tests.
- Results are handed over whole. A result for an older tree is dropped.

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

### 5.3 Becoming visible

- A place is shown when its still picture and its text are both there. Text
  never comes first.
- If the user reaches a place that is not ready, the movement starts all the
  same. The place shows its wall and floor, and its content appears in one
  piece. This counts as a **miss** (§7.1).

**Her home opens as soon as the place in front is there.** The first time in an app
session it is covered until that one has its picture and text. The others are made
behind it, the nearest first, while the user is at home already:
- The cover is the wall of the place in front, in the light of the hour, and she
  hops on the spot where she will stand. Both are kept on the device from the last
  time; without that it is the pack's own wall. A wall's colour is kept by the hour it
  was seen in, so it is not guessed from quite another light.
- Then the place lights up from where she stands, cell by cell, in 0.62 s, and
  the bar comes up. The camera follows a finger from the first moment of that. A
  control can be pressed as soon as the light has reached all of it, and not
  before: nobody sets off a thing that cannot be seen.
- A place in front that cannot be shown does not hold it up, and nothing does for
  more than 8 s.
- Whoever gets to a place that is still being made sees its wall, and then the place
  comes up softly (`motion.quick`).
- The places outlive the page. When it is mounted again they are covered for a
  tenth of a second, until it has drawn them, and nothing lights up.

**The cover is not the answer to waiting.** It keeps one half-made thing out of
sight while a home is drawn for the first time. What shortens the wait is that
pictures are kept, also after the app was closed.

**Pictures kept on the device.** A page that has stayed as it is for 4 s is stored
in the app's cache folder.
- **What is kept is the picture without text**, under a digest of exactly what it
  was made of: the pieces and where they stand, the pack, the size and the kind of
  picture. Text and controls always come from the present tree. So a kept picture
  is only ever found for a page that looks the same now, and nothing outdated can
  come from there.
- One in another light is taken if it is at most 90 minutes away in the time of
  day. It is shown first and the right light follows behind it.
- The newest 16 are kept. The system may empty the folder at any time; then they
  are drawn again. A page in the middle of its music is not stored.
- The web keeps none.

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

**A wooden partition stands between two rooms.** It is a post of 10 blocks over the
whole height, in the light of the hour, with a soft shadow on both walls. At rest it
is just outside the screen, so no edge of it shows. While the camera goes from one
place to the next it passes a little faster than the rooms do, since it stands
nearer, and covers the seam between them. She walks in front of it.

### 5.5 Subpages and sheets

They keep the native stack: back gesture, keyboard, deep links and screen readers
stay as they are. Each is a home of one place, without neighbours: the same still
picture, touch, prepared looks and shared parent of text and art, so it opens
whole. It has no layers near and far.

**A page is drawn before it is opened,** ahead of time (§5.1) or while the control
that opens it is held down (§4.5, navigation §5.2). It slides in with its picture and
text, and the live room follows.
- **Only a page known to be right is seen at once.** With each kept page stand the
  types of records it was read from, the day, the room's own saved state, the
  language, the text size, the width and power saving. If one of them has changed the
  page is made again; until then it starts in doubt (§5.1.1).
- What the user does on a page is not what the next opening begins with, so a page
  that was opened is made again.
- A light up to half an hour old will do.
- What shows around a page, the strip under a sheet's grabber among it, has the page's own
  colour once that is known, and the room's until then.
- The user waits for one page at a time; whatever is only made ahead stands back.

A sheet follows the finger (navigation §5.5). Growing a subpage out of the thing that
was tapped is deferred (§8). Platform screens such as settings keep the plain
platform transition.

### 5.6 Her figure

**There is one of her.** Every room keeps a placement of her body, and in her own
room `me` stands in the scene (navigation §5.6). Side by side, two places in view
would show her twice. So she is drawn once, in front of the places, and the `me`
of a page is left empty in its picture. On a page above her home that has a `me`,
she is drawn there and not at its edge as well.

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

**She stands in the light of the place behind her.** What falls on the wall is worked
out for points about 26 blocks apart, and her colours are multiplied with it where
she is: a lamp she walks past lights her up. She is never darker than 0.95 of her own
colours, with a fifth of the night's tint, so she can always be seen. In power saving
she has her own colours.

She does not follow to Chat, where she has no place; she stays in the last that
has one. To a place that was not ready she walks when it is. Nothing here asks
her model.

**Where she stands in a place:** where the user or she herself put her body;
otherwise where the page has its `me`; otherwise at the room's default. In her own
room always at its `me`.

**The user carries her** in every dock room but her own: she comes along with the
finger, and stands where she is let go. Within 48 points of where the page has
her she stands there again, as if she had never been moved. A finger on her moves
no camera. While a page scrolls under her she makes way, as on every page
(navigation §5.6).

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
- **Web:** the same parts with Skia's web build, all on one thread. A browser gives
  a page 16 drawing surfaces, so near and far do not part with three dock rooms or
  more, and a changed row is mounted a frame after the old one is gone.
- **What the user chooses,** in settings, kept on the device: how far near and far
  part (none, slight, medium, strong; medium at first), and whether the bar's drop
  stands out (it does at first) or lies in it.

### 5.8 Memory

A full screen of 1080 × 2340 is 9.6 MiB. A place may have more: the scroll
margin, a second picture while it is replaced, pressed pictures (about 0.5 MiB
for a wide button, active place only), the light's textures and the canvas's own
buffers.

- At most one place at a time holds two versions of its picture.
- The budget is 60 MiB over today at the highest moment, counted by the system
  for the whole process, graphics memory included. Provisional until measured.
- **An image goes at once when nothing shows it any more:** one that was replaced, a
  strip that was put together or given up, everything of a place whose room left the
  row. The garbage collector does not know how large they are.
- **When the phone runs low on memory** the kept pages above her home go, except one
  that is on the screen or being made, and none is made ahead for half a minute. Android does not tell an app in
  front, so the phone is asked every 5 s: it is low when the system says so or less
  than 6% is free. On iOS the system's warning counts.
- To follow under pressure: pressed pictures, then pictures of the places farthest
  from the front, then products, then trees.
- Never dropped: scroll positions, drafts, focus and anything else only the user
  could give back.

On disk are the kept pictures (§5.3), the colour of each wall and where she stood.

### 5.9 The live page

The block renderer can still draw a page live, redrawing it for every change. It
lies over the place, and the user does nothing to switch. It is used for:
- arrange mode;
- watching her build (block world §5.10.1). When the build is over the live page
  goes once the new picture is on the screen;
- a page with a region that scrolls by itself;
- a room that is suspended, with its way back;
- a place that could not be drawn as a picture;
- rooms that are not block rooms.

The place stays visible beneath until the live page has drawn itself.

## 6. Invariants

1. No product runs because of a press, a release or the camera.
2. A product runs only when an input it declares has changed.
3. Text and art of a place appear, move and disappear together.
4. Every movement can be caught, reversed or replaced at any moment.
5. An animation never adds a wait: nothing usable is held back until it ends.
6. Preparing has no effect that anyone, or any record, could notice.
7. Nobody comes upon data or controls older than the state behind them, and what
   cannot be seen cannot be touched.
8. Power saving changes the picture, never the timing.
9. A picture made step by step and one made from scratch are identical.
10. Her rooms need no change.
11. Preparing never makes the user wait for more than one short turn.
12. A place is left alone by a change to records it does not read.

## 7. Failure Modes and Validation

### 7.1 The speed test

The page `/feel` (navigation §4.1), in debug mode, measures the app itself, in the
user's own rooms. **The standard test** takes about a minute and a half. It
touches the world through the same functions as a finger, lifts every press as a
cancelled touch, writes nothing, and she is not told. Chat is left out while
something there is unread. It measures:

| Part | What it says |
|---|---|
| This start of the app | Time from the first line of code to her home, how much of that was the cover, how many rooms had a kept picture, how many were still being made |
| Her home opened anew, first without and then with kept pictures | The time behind the cover, and swiping from the first frame that can be. What is kept is not touched |
| Pressing in every dock room, at rest and with JS blocked | Touch to change |
| 16 quick switches | Tap to movement, and whether the camera ends in the right place |
| Swiping for 8 s across all places, and for 5 s while other rooms are prepared over and over | Frames, stops, and how long a room without a picture was in view |
| A sheet opened three times | How long it takes and how long it stands empty |
| The keyboard in Chat | How long it takes, and whether it covers the field |
| Memory | The whole process, before and after |

The report says whether power saving was on; the user runs it once in each. **Free
use** counts the same presses, movements, empty rooms and late frames while the
user does as usual.

**Frames** come from the system's own record of the window's frames (Android
`FrameMetrics`), read by a module of ours on a thread of its own, which also keeps
the screen on.
- Smoothness is judged against the rate the system allowed at that moment, which
  phones change as they go: ticks that passed without a new frame, and frames
  that were ready later than the time they were given. A steady 30 frames on a
  screen of 120 is a failure.
- Where there is no such record, the times are estimates and nothing passes. An
  empty room in view fails anywhere.

**When an answer was seen is worked out, not measured.** The record says when
each frame was ready, not what was in it. A moved view is taken to be in the
frame that was being made when it moved, a drawn picture in the next frame that
begins. A frame that is ready in time counts at its own tick; a late one as many
ticks later as it was late, so a slow frame is a slow answer. A frame that was
over before the touch answers nothing. Once, a slow-motion video has to confirm
that this is right.

**What is missing does not pass.** The number of answers expected is the number of
touches made. A press counts when a look for it was there to be drawn. What was
done while rooms were prepared counts only if that work really went on for at
least 80% of it and at least one room got done. For the longest stop the report
names what the app was doing then. Rooms still being made when the cover went are
counted in the report; opening passes or fails by the time to the place in front, and
an empty room that came into view fails the swipe.

### 7.2 Failures

| Failure | Behaviour |
|---|---|
| A place cannot be expanded, or a product throws, for something new | The live page takes over (§5.9); `problem` reported |
| The same, for a new light, a pressed look or a layer | The picture that is right stays; `problem` reported |
| No memory for a still picture | The place is drawn directly |
| A kept picture is missing or cannot be read | The place is drawn anew |
| The language, the region, the text size or the width changes | The old page stays until it is laid out anew; no place is mounted again |

### 7.3 What it must show on a phone

On the author's phone, release build, **with power saving off and on**, with four
dock rooms. Each time is the 95th percentile.

| Question | Passes when |
|---|---|
| Does the still picture move smoothly? | Swiping: no frame over 34 ms, under 1% late for the display's rate |
| Does the finger get its answer? | Touch to first change in at most two frames, also with JS blocked for 0.5 s |
| Does a press disturb the world? | 0 products run |
| Does a switch wait? | Tap to first movement in at most two frames; no empty room, no text without art |
| Can movement be caught? | Quick switches; half a swipe back, then a tap on another place: no jump, no queue, the right place at the end |
| Does opening wait? | The place in front uncovered within 3 s, and no empty room in view after that |
| Does preparing get in the way? | Swiping and pressing pass while other rooms are prepared; a tap waits at most 50 ms more in the queue |
| Is anything outdated shown? | She changes a room, and a record changes, while the place is prepared: never the old content |
| Does it fit, and does it last? | Within §5.8 at the highest moment; after ten minutes of use the times and the memory are as at the start |

These are targets, not measurements. The speed test covers the swipe, presses,
switches, opening and preparing. Outdated content, touches on a hidden place,
products run by a press and catching a movement halfway are tested on the
desktop. Ten minutes of use, and whether times are right (§7.1), are checked by
hand.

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

To follow: the official rooms, and a reach made too small on purpose, which must be
caught.

### 7.5 Order of moving over

Dock rooms, subpages and sheets are drawn by the engine; no switch leads back. The
live page (§5.9) loses its uses one by one: regions that scroll by themselves, her
builds, arrange mode. Each step passes §7.3 again.

### 7.6 What is not there yet

| Part | State |
|---|---|
| Reach (§4.3) | Tiles are kept by what reaches them; the light of a page is always made whole |
| Still picture (§4.2) | The whole page, not a window of it with a margin |
| What a change concerns (§5.1.1) | By the type of a record, not by the single record |
| Where the work runs (§5.2) | On the JS thread, in steps of which several take longer than 4 ms: on the author's phone up to 117 ms for a pressed look, 90 ms for a picture. That thread does not have the finger, so they make a room ready later, not a swipe uneven |
| A finger going down (§5.1) | Does not cancel preparing |
| Memory (§5.8) | Measured for the process. Under pressure only the kept pages above her home go |
| Haptics (§4.5) | None |
| A place prepared for an hour of the sky | Its light moves on; what its template reads of `$sky` follows when the room is opened |

**On the author's phone** (Samsung SM-S9260, release build), two simple rooms and a
page standing in for Chat. The first numbers are from 2026-12-23, before images
were filled in strips; the second from 2026-12-24, with strips and layers. Nothing
newer has numbers here. The app has run on this phone since, with images drawn on the
JS thread, kept pictures and the user's real rooms; it closed by itself at times; lack of
memory is suspected, not shown. What §5.5 and §5.8 do about that has not run on a phone.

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

The author finds the swiping in step with the finger. Preparing while swiping and
opening do not pass in these numbers. Filling took up to 60 ms in one go even in
strips, so it left the finger's thread.

## 8. Deferred and Open

**Deferred:** subpages growing from what was tapped; a
new task hopping from the sheet into the list; C++; iOS measurements.

She may also stay behind in a place of her own accord (§5.6).

**For the author to decide:** how quick the camera is (it takes most of its way in
0.42 s).

## Changelog

Full history: [World Engine Changelog](../changelog/design_world_engine.md).
