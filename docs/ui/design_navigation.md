# Navigation Shell (Dock, Pages, Her Body and the Floating Dialog)

> **Scope:** The app's load-bearing navigation frame: routes and the global page stack, the floating dock, page chrome (header row, back button, insets), sub-pages opened by a room (`push`, `sheet`) and cross-room jumps (`go`), her body (the figure she and the user move at any time, and its pin) and the floating dialog, the Chat room's place in the shell, launch and deep links, and the navigation extension to render protocol v0.
> **Version:** 0.11.1
> **Status:** Current
> **Prerequisite:** [design_building_system.md](../design_building_system.md) §3, §9, §14; [SPEC.md](../SPEC.md) §3, §6, §12; [design_renderer.md](design_renderer.md); [design_visual_system.md](design_visual_system.md); [design_i18n.md](design_i18n.md); [design_world_engine.md](design_world_engine.md)
> **Location:** `docs/ui/design_navigation.md`
> **Code:** `app/src/app/**`, `app/src/shell/**`, `app/src/rooms/**`, `app/modules/body-gesture/**`, `app/modules/keyboard-images/**`, `app/index.ts`

> **Superseded in part (2026-11-24).** [design_block_world.md](design_block_world.md) (ADR-0004) changes the shell's look and adds rules around it: the band's buttons come in a pixel and a smooth variant chosen by the style pack, icons are official half-block art, the platform bands sit above her world, and hit priority puts `me` above her controls (block world §5.5, §5.8). Behaviour, routes and the stack are unchanged. This doc keeps describing the code that runs today. The marked sections are rewritten when the block renderer lands (plan_block_world §9, steps 5–6). §5.10 is the chrome on block pages; §4.6 and §5.5 now describe pages that are not block pages.

## 0. Design Intent

**The mechanism is ours, the content is hers** (building system §3). We decide
how moving around works, looks and feels, and we guarantee nobody gets lost.
She decides what goes in the dock, what her rooms' pages contain, and where
she stands.

**Her figure is her body.** It is the one thing in the app that moves
freely and live: she walks it wherever she likes, and the user drags it
wherever they like, at any time, without arrange mode, code or patches. Only
a pin the user deliberately puts in holds it still (§5.6).

The look follows the author's wireframe (Figma "P2 Strawberry wireframe"): a
floating pill-shaped dock whose active item rises into a circle, her figure
peeking in from the screen edge, a floating dialog that opens when she is
tapped, and a separate Chat room for long, immersive conversations. The
wireframe's top bar (profile, brand, icon) is dropped: rooms run edge to
edge, and the little chrome that remains scrolls with the content.

## 1. Overview

What is on screen, back to front:

```
 ┌────────────────────────────────────┐
 │ status bar (transparent)           │
 │ ┌ header row: [‹] title     (you) ┐│  scrolls with the page; ‹ only on sub-pages
 │ │                                 ││  (on sub-pages ‹ floats and stays)
 │ │      room page (renderer)       ││
 │ │                              ╭──┤│  her peeking figure (not in her room / Chat)
 │ │                              │  ││
 │ │                              ╰──┤│
 │ ╰─────────────────────────────────╯│
 │   ╭───────────────────────────╮    │  floating dock (base pages only)
 │   │  ◯   ▢   ▢   ▢      💬    │    │
 │   ╰───────────────────────────╯    │
 └────────────────────────────────────┘
 overlays above everything: sheet · floating dialog (dark scrim + history + input)
```

- **Her home.** The dock rooms and Chat stand side by side under one camera
  ([design_world_engine.md](design_world_engine.md)). It is one page and stays
  mounted.
- **Global page stack.** One stack for the whole app. Its bottom entry, the
  **base**, is her home with one place in front: a dock room's root page or Chat.
  Everything above it is a
  sub-page of some room, a cross-room jump, or a platform screen (profile,
  settings).
- **Dock.** Visible only while the base is on top. A tap on an entry, or a sideways
  swipe, goes to another place of her home.
- **Rooms.** A room is opened once in the logic layer and may show several
  **page instances** at a time (its root page and pages it pushed), all from
  one script instance and one node store (§4.4).
- **Her body.** On every room page except her room and Chat her figure is
  on screen, peeking in from an edge or standing anywhere. She and the user
  can move it at any time; tapping it, or any `me` node, opens the floating
  dialog over the current page.

## 2. Goals and Non-Goals

**Goals**
- Never lost: every screen has a visible way back, and repeated back actions
  always reach a page with the dock (building system §3 navigation rules).
- Transitions, gestures and the back button behave the same in every room;
  no room can break going back.
- She can be reached from every room page.
- Chrome is readable over any room background, in every language, direction
  and text size.
- Room content is never hidden under chrome when scrolled to its end.
- The app opens on Today.

**Non-Goals (this version)**
- The house map, global search and the house's areas (building system §3;
  plan_roadmap defers the house map past the MVP).
- `tabs` inside a page (§8).
- Arrange mode: dragging dock entries and the arrange-mode pin for
  components (a separate design). Her body is not part of arrange mode.
- The frequency limits around her dock changes.
- Her mind deciding when and where to move her body: this doc defines the
  call (§4.8); the companion side that makes it is designed with chat.
- The content of Chat, profile and settings; how she answers; groups and
  friends. This doc places them in the shell and defines the interface the
  dialog uses (§4.7).
- Persisting her body's placements; they are kept for the session.
- Wide-screen layouts and phone landscape (renderer §8, plan_roadmap).
- Her final art; the figure uses placeholder art until the art direction.

## 3. Boundary and Ownership

| Item | Owner |
|---|---|
| Routes, root providers | `app/src/app/` (Expo Router; `_layout.tsx` files define navigators) |
| Her home, the one base page: dock rooms and Chat side by side, their gestures, her figure there and the way to the live page | `app/src/shell/HomeScreen.tsx`; what it is made of from the rooms, `app/src/shell/homeSource.ts`; drawing and movement, [design_world_engine.md](design_world_engine.md) |
| Pages of block rooms above her home | `app/src/shell/PlacePage.tsx`, inside `app/src/shell/screens.tsx`; drawn before they are opened, `app/src/shell/pagesAhead.ts` |
| The app's new shape of its own rooms, in the settings (design_patch_log §5.9) | `app/src/shell/newShapes.tsx` |
| Sheets: height, movement, closing (§5.5) | `app/src/shell/SheetFrame.tsx` |
| Page stack rules: base replacement, push, sheet, go, back, limits | `app/src/shell/navigation.ts`; what was asked for and has not arrived yet (§5.2), `app/src/shell/onItsWay.ts` |
| Dock: layout, material, drop, items, active state | `app/src/world/DockView.tsx` |
| Page chrome: header row, floating back button, insets | `app/src/shell/chrome.tsx` |
| Block-page chrome (§5.10): the top band, `$chrome` geometry, the pack's chrome art | `app/src/shell/BlockTopBand.tsx`, `app/src/shell/chromeGeometry.ts`, `app/src/shell/blockChromeLook.ts`, `app/src/shell/ChromeArt.tsx`, `app/src/shell/ShellProvider.tsx` |
| Room host: opens a room once, shares its connection and store across page instances, keeps dock rooms open | `app/src/shell/RoomHost.ts` |
| Her body: placements per room, pin, her moves, the user's drag and long press, ducking | `app/src/shell/body.ts` (state); `app/src/world/HerView.tsx` (her figure) and `app/src/shell/herHere.tsx` (her button and pin) on every page the engine draws; `app/src/shell/her.tsx` over a live page above her home |
| Floating dialog | `app/src/shell/her.tsx` |
| Bundled shell configuration: room registry, dock, her default place in each room | `app/src/shell/config.ts` |
| Conversation store (§4.7) | `app/src/shell/conversation.ts` |
| What she is doing, at the foot of the conversation (§4.7) | `app/src/shell/activity.tsx` |
| Pictures in the chat: choosing, preparing, showing (§4.7) | `app/src/shell/pictures.tsx`, `app/src/shell/sendPicture.ts`, `app/src/shell/movingPicture.ts`, `app/src/shell/pictureBytes.ts` |
| Pictures from the keyboard and the clipboard (§4.7) | `app/src/shell/KeyboardImages.tsx`; on Android `app/modules/keyboard-images` |
| Stickers in the chat, and the user's own (§4.7) | `app/src/shell/StickerView.tsx`, `app/src/shell/StickerShelf.tsx`, `app/src/shell/keepSticker.ts` |
| The unread mark on Chat's dock entry (§5.4) | `app/src/shell/unread.ts` |
| Bundled official rooms (`today`, `me`) | `app/src/rooms/*.room` (compiled like the dev rooms; `generated/` never edited by hand). They are blueprints: each room opens from its head in the room history |
| Room package source: resolves a bundled room to its head, pins allowed except in her room, page names of existing heads before the first page list, art by hash for block rooms | `app/src/shell/roomHistory.ts` ([design_patch_log.md](../design_patch_log.md) §5.6) |
| Icon set for dock entries | `app/src/design/icons.tsx` (visual system) |
| Page instances in the render description, `page` in templates, navigation messages | Renderer ([design_renderer.md](design_renderer.md)), extended by §4.4 |
| Chrome tokens (scrim, dock material) | Visual system ([design_visual_system.md](design_visual_system.md)), extended by §5.6 |
| Room titles, dock labels, her display name in copy | i18n ([design_i18n.md](design_i18n.md)) |
| Messages, her replies, Chat's content | A later chat design; the shell only uses §4.7 |

The component gallery uses a development-only route, `/dev`, reachable
from settings in development builds. The route is registered only when
`__DEV__` is true. Release builds leave `/dev` out of route discovery,
resolve the two guarded development imports (the gallery, and the room
history's typing test that wraps the sheet route) to empty modules, and fail
if any other file under `src/dev/` reaches the release dependency graph.

A room's page names come from its current head, not from the bundled
package. The shell reads existing heads before its first page list and
updates a room's page names when a reload changes them. When a reload takes
away the page an entry shows (she removed or renamed it, or an undo did), that
entry leaves the stack; if it was on top, the user lands on the page beneath.
A base entry whose page is gone shows the room's first page.

## 4. Interfaces and Data Shapes

### 4.1 Routes

| Route | Screen | Presentation |
|---|---|---|
| `/?at=…` | Her home: the dock rooms and Chat. `at` names the one in front, a room id or `chat`; Today without it | The base, always |
| `/room/[roomId]` | A room's root page, reached by a jump or a link | Pushed |
| `/room/[roomId]/[page]` | A sub-page; `?…` carries its params | Pushed |
| `/room/[roomId]/sheet/[page]` | A sheet; `?…` carries its params | Sheet: a transparent page over the one below, moved by the shell (§5.5) |
| `/chat` | Chat above another page: from the dialog or a notification | Pushed |
| `/profile`, `/settings` | Platform screens. Settings also hold how her home moves (world engine §5.7), the new shape of the app's own rooms (design_patch_log §5.9), her model settings (design_agent §5.7), the archive (data layer §5.12) and debug mode (design_agent §4.9) | Pushed |
| `/diary` | Her diary (design_agent §4.8), opened from the book in her room (§5.10) | Pushed |
| `/memory`, `/prompts` | What she remembers, and her prompts to reword; in debug mode only (design_agent §4.9) | Pushed |
| `/folder` | A check of the shared-folder module on a phone, in debug mode and on Android only; it goes once she can use a folder ([plan_obsidian.md](../in_process/plan_obsidian.md) §9) | Pushed |
| `/feel` | The speed test, in debug mode only. Its standard test goes through her home by itself; she is not told of those visits, and Chat is left out while something there is unread ([design_world_engine.md](design_world_engine.md) §7.1) | Pushed |
| `/trouble` | How earlier runs of the app ended, and the report and the rooms' code to take out of it; in debug mode only (design_agent §4.9) | Pushed |
| `/dev` | Component gallery and sample rooms; the block canvas demo, sample block pages and the shader spike (tabs) | Pushed; development builds only |

The floating dialog is not a route: it overlays whatever is on top and closes
before any navigation.

**Params** are flat: string, number or boolean values, each at most 200
characters. They are meant for ids, never for user content, because they
appear in web URLs and deep links. The names `roomId` and `page`, and names
starting with `_`, are the platform's and are refused. Numbers and booleans
keep their type through a URL: the platform's `_t` param lists them
(`count:n,done:b`). Within that list each key is percent-encoded, so a comma
or colon in the key survives the round trip.

### 4.2 Shell configuration

```ts
type Text = { key: string } | { text: string }   // translation key (official rooms) or her own words

interface RoomEntry {
  id: string                    // 'today', 'me' (her room), later her rooms' ids
  kind: 'her' | 'service' | 'app'
  title?: Text                  // the rooms list, the dock's tip, screen readers; never drawn over the page
  body?: BodyPlacement          // where her body starts in this room (§4.8); default { edge: 'end', at: 0.6 }
}

interface DockConfig {
  slots: DockSlot[]             // her slots, at most 4; Chat is added by the shell as the last entry
}

interface DockSlot {
  room: string                  // a RoomEntry id
  icon: IconName                // from the bundled icon set
  label: Text                   // accessibility label and long-press tooltip
  pinnedBy?: 'user'
}
```

MVP configuration: rooms `today` (service) and `me` (her room); dock
`today`, `me`, then Chat. Room ids are code names (in code she is `me`); the
screen shows titles, such as her room titled with her name.

**Her rooms (design_agent §4.5).** The bundled entries above are joined by
the rooms she builds, kind `app`. Their entries come from room history, not
from a bundle: every room with a head that is not bundled and not removed
(patch_log §5.1). Its `title` is `{ text }` from the room document's
`title`, in her words; its icon is the art the document names in `icon`,
drawn in the dock and the rooms list where an official entry draws its
`IconName`. A removed room leaves the registry, the dock and the rooms list
together.
- The title names the room in the rooms list, the dock's long-press tip,
  her notices and consent cards, and to screen readers. The top band never
  draws it, on any room (§5.10): a title on a room is drawn on its page.
- The icon is drawn at the half-block size, 1.5 pt a block, so a 16×16 icon
  is 24 pt, the size of an official icon. It keeps its own blocks and
  colours; the dock's selected tab shows which room is open. The official
  icons are one ink, so the checker warns when hers uses more than one
  block (her_view §4.4); the choice stays hers. A room without one shows
  the `home` icon.

The dock is saved on the device: her slots in order, each a room id, with
`pinnedBy` kept. The bundled dock is only the first value. She changes it
with `dock.arrange` or by creating a room into it; each change shows a
notice with Undo. A slot the user pinned stays where it is. The home room
stays in the dock, since the app starts on its root page. When a base page's
room leaves the dock, the home room's root page takes its place.

**Rooms list.** The profile menu has a "Rooms" entry, a screen listing every
room in the registry (icon and title), dock rooms first. Tapping one pushes
its root page. It is the stand-in for the house map until that is designed.

### 4.3 Script API

The navigation part of the `room` API available to room scripts:

```ts
interface RoomNavigation {
  push(page: string, params?: Params): void    // open a sub-page of this room
  sheet(page: string, params?: Params): void   // open a page of this room as a sheet
  back(): void                                 // close the page instance this handler belongs to
  go(room: string, target?: { page?: string } & Params): void   // jump to another room's page
}
type Params = Record<string, string | number | boolean>
```

Inside a `<page>`, templates read the page instance's params as `params`
(e.g. `params.id`). A handler inside a page calls script functions with the
values it needs (`@click="open(params.id)"`); scripts have no global
"current page".

All four calls are **requests**: the shell decides (§5.2), and nothing about
the stack changes synchronously.

### 4.4 Pages in templates and the protocol extension

**Template.** A room's template either has no `<page>` elements (the whole
template is one page named `main`) or has only `<page name="…">` elements at
its top level; the first is the root page. Page names are unique in a room.

```html
<page name="list">   …expenses…            </page>
<page name="detail"> …one expense: params.id… </page>
<page name="add">    …form…                </page>
```

**Page instances.** The shell names each open page instance (`p1`, `p2`, …,
unique within the room's connection). The logic layer expands each open
instance separately, with its params, and prefixes its node ids with the
instance id: `p2/total`, `p2/row#42` (the same scheme as blueprint
instances). Pages that are not open are not expanded.

**Messages added to protocol v0:**

```ts
/** render → logic: the full list of this room's open page instances, sent whenever it changes */
| { type: 'pages'; open: { instance: string; page: string; params: Params;
                           chrome?: { top: number; bottom: number } /* block pages, §5.10 */ }[] }

/** logic → render: a script asked to navigate; the shell decides */
| { type: 'navigate'; from: string /* instance */; action: 'push' | 'sheet' | 'back' | 'go';
    page?: string; room?: string; params?: Params }
```

- `snapshot` replaces `root` with `roots: Record<string /* instance */, NodeId>`;
  `patch` carries `roots` when any instance's root changes. A snapshot covers
  every open instance.
- **Opening.** After `open()`, the render side's first message is `pages`,
  listing the instances actually opening (only a detail page, when a jump or
  a deep link lands on it). The logic layer sends nothing before it, and
  answers it with the room's first `snapshot`, covering those instances.
- **Afterwards**, `pages` is still the whole list, not a change, so it is
  safe to resend. The logic layer answers each later `pages` with one patch
  that adds the new instances' nodes and removes the closed ones'. A
  `resync` is answered with a snapshot of the instances in the latest
  `pages`.
- Ordering and asynchrony are as in renderer §4.3. A `navigate` message only
  asks; the stack changes when the shell acts, after which it sends `pages`.
  Requests get no reply: a refused request is not reported back to the
  script (§5.2).
- `useState` is per room, shared by all its page instances.

These additions are coordinated with the isolated-engine work, which revises
protocol v0 (plan_roadmap). The renderer's adapter remains the one place
protocol changes land.

### 4.5 `me` and her body

> Extended by [design_block_world.md](design_block_world.md) §4.7 and §5.5: `me` is a functional block; nothing she builds can take its tap.

Tapping a rendered `me` node, in any room, opens the floating dialog. This is
platform behavior: `me` gains no event a script can handle, and her scripts
cannot open or block the dialog.

### 4.6 Insets given to a room page

`RoomView` gains `insets: { top: number; bottom: number }`, applied as
padding inside the page's scrolling area (and above a root canvas), so
content can scroll under the chrome but never ends under it:

- `top` = the top safe area + the header row.
- `bottom` = the bottom safe area + the dock's height and its gap above the
  safe area (base pages), or the bottom safe area + `space.l` (other pages).

The room's background fills the whole window, behind the status bar and the
dock. On a block page it is the lit colour of the pack's wall, so a
page that is still loading does not flash another colour.

### 4.7 Conversation interface used by the dialog

```ts
interface Conversation {
  /** Oldest first. Only delivered bubbles; deleted messages are left out. */
  messages: Message[]
  /** What she is doing, as far as anyone can tell (below). */
  activity: 'none' | 'typing' | 'working' | 'reconnecting'
  /** What she says she is busy with, in her words; may be empty. */
  doing: string
  status: MindStatus             // design_agent §4.1
  /** Prepends earlier messages; resolves false when there are none. */
  loadEarlier(): Promise<boolean>
  /** `pictures` are kept already; with them the text may be empty. */
  send(text: string, context: { room: string; page: string }, pictures?: PictureRef[], sticker?: SentSticker): void
  /** A consent chip was tapped (design_agent §4.6). */
  answer(request: string, granted: boolean): void
  /** An undo notice's Undo was tapped (design_agent §4.5). */
  undo(notice: string): void
  /** Sends a kept message again after a failure notice. */
  retry(message: string): void
  /** The user is typing: she waits. */
  composing(): void
  /** The app was away for `ms`: what she had yet to send in that time is there. */
  catchUp(ms: number): void
  delete(ids: string[]): Promise<void>
  subscribe(listener: () => void): () => void
}

type Message =
  | { id: string; from: 'user'; text: string; at: Date; context?: { room: string; page: string }
      state?: 'sent' | 'read'; failed?: NoticeCode; pictures?: PictureRef[]; sticker?: SentSticker }
  | { id: string; from: 'her'; text: string; at: Date; turn: string
      sticker?: Sticker }                                                   // one bubble, or a sticker
  | { id: string; from: 'system'; at: Date; replyTo?: string; item: SystemItem }

type SystemItem =
  | { kind: 'notice'; level: 'info' | 'warning'; code: NoticeCode; retry?: string }   // retry: the kept message's id
  | { kind: 'consent'; request: string; question: string; about: Deed   // Deed: design_agent §4.1
      state: 'open' | 'allowed' | 'declined' | 'expired' }
  | { kind: 'undo'; notice: string; deed: Deed; state: 'open' | 'undone' | 'expired'
      restore?: boolean }   // later changes are on top; Undo would restore the version before hers
  | { kind: 'helpline'; region: string; lines: { name: string; contact: string }[] }
```

The dialog and Chat show the **same** conversation. `context` tells her what
the user was looking at.

- **Her side.** A `Mind` (design_agent §4.1) drives the conversation. `send`
  becomes a `message` perception, `answer` a `consent` perception after the
  platform has run or dropped the stored call. `status` mirrors the mind's.
- **Bubbles.** Her `say` is split at blank lines; each part is one bubble
  with its own id. Bubbles are delivered one at a time from a queue. While a
  bubble waits, `activity` is `typing` for `clamp(length / cps, 0.6 s, 6 s)`, where
  `cps` is the persona's typing speed for the UI language; the persona's
  pause separates bubbles. In the demo she types three times as fast,
  `clamp(length / 3cps, 0.3 s, 2 s)`, with 0.4 s between bubbles
  (design_agent §4.10). Live text is
  never shown. She holds a bubble while the user has typed within 2 s, for
  15 s at most.
- **What she is doing** shows at the foot of the conversation:
  - `typing`, three moving dots: a bubble waits, or the model has her request
    and she is thinking or speaking;
  - `working`, once she uses a work tool or says what she is busy with
    (design_agent §4.5): her figure lays blocks, with her own words (`doing`)
    beside it. What she says first is typed before the work shows;
  - `reconnecting`: a line of text while a dropped connection is tried again;
  - `none`: no turn runs, or the message has not reached the model yet.

  With reduced motion these stand still.
- **How far a message got.** The user's last message, while nothing follows it,
  says that it was sent, or read once the provider has accepted the request
  with it. Read does not promise an answer (design_agent §5.2). A failure
  (`unreachable`, `provider-busy`, `rate-limited`, `reply-failed`) is marked on
  its message instead: whether it never arrived or the answer broke off, and
  that a tap tries again. The mark goes when a later turn gets through.
- **While the app is away** nothing runs on time. On return, the bubbles she
  would have sent meanwhile are there. If she had yet to answer, the time away
  is taken off her typing, so an answer that comes after a longer absence is
  shown as soon as it is written. The same holds when the app was closed before
  she answered. It ends with that turn, or when the user writes again.
- **A message sent while she is typing stops her.** It is shown at once.
  The bubble being typed and every queued one are withdrawn and never
  shown; the dots stay while she thinks again. The withdrawn text goes
  to her with the message, and she answers with both in mind, as a person
  who stops mid-sentence and starts over (design_agent §4.1, §5.2).
  Bubbles already delivered stay, and so do system items.
- **System items** are styled as the system, never as her, and sit after the
  message they belong to (`replyTo`), or at the end:
  - a **notice** (`no-key`, `bad-key`, `budget-reached`) in the system's
    voice; the other failures only when their message is not shown. `no-key`
    and `bad-key` link to settings. A notice with `retry` offers Retry, which
    resends that message;
  - **consent** chips, Allow and Decline, under her question. An answered
    chip shows its answer; an expired one is disabled;
  - an **undo** notice under her message, naming the record and the change.
    Its Undo is offered while `state` is `open`;
  - the **helpline card**, at most one per user message;
  - in debug mode, a small line for each use of her memory (design_agent
    §4.9). Otherwise it is not shown.
- **Pictures.** A button left of the input offers the album and the camera; on
  Android the keyboard's stickers and GIFs go in too, and on web a pasted
  picture. Up to 4 wait above the input, each removable, and go with the next
  message, with or without words. How they are prepared and kept is
  design_agent §4.14. A model that takes no images is named before sending. A
  tap on a sent picture opens it full screen; one whose file is gone says so.
- **Stickers of hers** stand without a bubble. One that moves plays for about
  8 s, then rests; a tap plays it again. With reduced motion it is still.
- **The user's own stickers** (design_agent §4.16). In Chat, a long press on a
  sticker of hers, or on a picture or sticker of theirs, offers to save it
  beside deleting the message. "Stickers", next to the album and the camera,
  opens them above the input: a tap sends one at once and leaves the draft
  alone, a long press offers to remove it.
- A long press on a picture or a sticker does what it does on the message.
- **Persistence.** After a restart, `messages` holds the current session's
  messages; `loadEarlier` reads earlier sessions (design_agent §4.7).
  Deleted messages never reappear.
- **The dialog** shows the latest of her bubbles and any open consent or
  undo item; Chat shows everything.
- Without a mind binding (a build without the agent), an interim in-memory
  store answers with a fixed placeholder line and supports only `messages`,
  `loadEarlier` and `send`.

### 4.8 Her body

```ts
type BodyPlacement =
  | { edge: 'start' | 'end'; at: number }   // peeking from an edge; at: 0..1 along the band
  | { x: number; y: number }                // standing free; 0..1 across and down the band, x from the start edge

interface BodyState {
  placement: BodyPlacement
  pinned: boolean               // only the user pins and unpins
  movedBy: 'default' | 'her' | 'user'
}

interface HerBody {
  state(room: string): BodyState
  /** Her own move: she walks there. No effect, and false, while pinned. */
  move(room: string, to: BodyPlacement): boolean
  subscribe(listener: () => void): () => void
  onEvent(listener: (event: BodyEvent) => void): () => void
}

/** What she is told, so she can react (records for her side; §5.6). */
type BodyEvent =
  | { kind: 'dragged'; room: string; to: BodyPlacement }
  | { kind: 'pinned' | 'unpinned'; room: string }
```

- The **band** spans the window below the top safe area and the current
  page's measured header. Its lower edge follows the page's bottom inset,
  which reserves space for the dock on base pages. Coordinates run from 0
  to 1 across the travel available to the whole visible figure. Increasing
  `x` moves her toward the reading direction's end.
- `move` is called by her side (the companion's own decisions), never by
  room scripts, templates or patches; rooms have no access to her body.
  A move with non-finite coordinates returns false. Finite coordinates
  outside the band are clamped. Only an accepted move starts the room's
  ten-second cooldown.
- The user's drag, pin and unpin come from gestures (§5.6) and are reported
  to her as `BodyEvent`s.

## 5. Runtime / Lifecycle Semantics

### 5.1 Launch, resume and deep links

- **Cold start** opens her home with Today in front.
- **Resume** from the background keeps everything where it was (the OS keeps
  the app's state; nothing is restored by us).
- **Deep link** (a notification, a web URL) on cold start: her home opens with
  Today in front and the target is pushed above it, so back leads to Today. This
  also applies to links to Chat and her room. A link to Today opens it directly.
- **Deep link while the app is running or in the background:** the dialog
  closes, and the target is pushed on the current stack, so back returns to
  where the user was (e.g. Chat, if they left the app there). An open sheet
  stays beneath it. If the same page with the same params is already on top,
  nothing is pushed.
- A link to an unknown room or page opens Today (cold start) or changes
  nothing (running), and is reported.

The shell applies the cold-start rule on launch. For links received while
running, the stack model defines the rule above. Expo Router handles URL
delivery; integration of that rule with incoming platform links is pending.

### 5.2 The stack

| Action | From | Effect |
|---|---|---|
| Tap a dock entry, or swipe sideways | Her home on top | The camera moves to that place (world engine §4.4). The base entry becomes that room when it settles; no page is mounted or left. Tapping the current entry scrolls its page to the top |
| `push(page)` | A page instance on top | Push `page` of the same room (platform slide). It slides in with what is on it (below) |
| `sheet(page)` | A page instance on top, no sheet open | Present `page` as a sheet over the top page. One sheet at a time |
| `go(room, …)` | A page instance on top | Go to the target room's page (root page if none): back to it when that page, with the same params, lies below; to its place in her home for the root page of a dock room; otherwise a push |
| `back()` | The calling instance on top | Pop it (or close the sheet) |
| Back button, edge swipe, Android back, browser Back | Any | Pop the top entry, a sheet too; close the dialog first if open (in the browser the dialog holds one history entry, so Back closes it and stays on the page). With Today as base and nothing above, Android back leaves the app; with another base, it switches the base to Today |
| Profile button | A base or root page | Push `/profile` (settings is pushed from there) |

The shell refuses a request and changes nothing when: the target page or
room does not exist; the request comes from an instance that is not on top
(a room may navigate only from what the user is looking at); the room's
visit would exceed 4 pages; the global stack would exceed 12 entries; a
sheet would push or open a second sheet; params are not flat or too long.

**No page twice.** `push`, `go` and the rooms list never lay a second copy of a
page above the first: one that lies below, with the same params, is gone back to,
and what was above it leaves. Going to the page that is on top scrolls it to its
top. A sheet does not count as the page. So "home" in a sub-page leads to her
home, not to another one above it.

**A page comes in with what is on it.** A block room's page or sheet that is not
drawn yet is made first, for 0.7 s at most; the control that was tapped stays down
meanwhile (world engine §4.5). Then it slides in, and is filled as soon as it can be
if that was not enough. Further requests to open a page are dropped while one is
made. If the user goes somewhere else meanwhile, it does not open.

**Decided from where the last request leads.** The router needs a moment, and until
then the stack is still the old one. A request that comes earlier, such as
`room.push` right after `room.back` in one handler, is decided from the stack as it
will be. While a page is on its way her home does not change the place in front; it
says where the camera came to rest once it is in front again.

**Depth.** A **visit** is a run of consecutive stack entries of the same
room, counted from the bottom; its root page (when present) counts as one,
each pushed page as one, and a sheet does not count. A `go` that pushes starts a
new visit, even to a room already lower on the stack. So Today's root plus
three pushes is the limit, and a fourth push is refused.

**Refusals are diagnostics, not answers.** The script is not told; its
request simply has no effect. The shell reports each refusal as a `problem`
(`nav_refused`, with the reason and the request) through the same reporting
path as the renderer's own problems (`RoomView`'s `onProblem`), which feeds
the platform's problem log for her (building system §12).

### 5.3 Room lifetime

- A room opens in the logic layer when its first page instance appears and
  closes when its last one leaves the stack — **except dock rooms, which stay
  open for the app session**, so switching between dock entries never resets
  them.
- Closing a room releases its live runtime and subscriptions. On reopen the
  engine restores its committed named state. Today stores tasks as shared
  `task` records. Saving a task and clearing its draft commit before the
  sheet closes. Its outstanding count uses the full query total across pages.
- **Her home is one page and stays mounted.** Every dock room has one page instance
  there for the session, from the moment the user first came to it, whether it is
  in front or not. Until then its place shows a prepared picture, and the room is
  not open (world engine §5.1).
- A dock room's scroll position lasts for the session.
- Nothing that must keep running depends on a room being open: timers store
  their end time and schedule a notification, daily work uses recurring
  tasks, and business events are stored and delivered later (building system
  §9). Keeping a room open only preserves what is on screen.

### 5.4 The dock

- A pill floating above the bottom safe area with a gap of `space.m`,
  horizontally inset `space.m` within the content column, height 64.
- Up to 5 entries: her slots in her order, then Chat at the end. Entries
  follow the reading direction (Chat is at the end in right-to-left too).
- **Icons only** on screen; each entry's label is its accessibility label and
  appears as a tooltip on long-press. Icons are 24 within a 48 touch target.
  Each entry has the tab role, and the active one is announced as selected.
- The active entry lies under a **drop of water** that flows from entry to entry
  with the camera, also under the finger (world engine §4.4). It stands out of the
  bar; the user may have it lie in it (world engine §5.7). Icons under it take
  their own colour, the others are muted.
- **Material:** glass, a background blur under a light tint, on every page of her
  home alike. Where blur is unavailable or reduce-transparency is on, the tint is
  drawn solid instead.
- The dock is part of her home, so it is there only while nothing lies above it. A
  page above her home gets a bottom inset without it.
- A slot whose room does not exist is omitted and reported.
- An entry whose room has a page with a pending build of hers shows a small
  mark until each such page has been shown, or its build dropped ([design_block_world.md](design_block_world.md) §5.10.1).

**Unread.** Chat's entry carries a small red mark while the newest message of
hers has not been on screen, in Chat or in the dialog; the entry's label says so
too. It lasts over a restart, for messages of the current session (design_agent
§4.7). The demo has none.

### 5.5 Page chrome

- **Profile menu** (block rooms). On a block room's page the profile
  button opens a small menu, drawn as an overlay anchored to the button and
  closed by a press outside it or by back:
  - **Profile**, which pushes `/profile`;
  - **Arrange this page**, the only way into arrange mode (building
    system, "Use mode and arrange mode"; block world §5.5).

  While arrange mode is on, the button shows **Done**; leaving the page
  ends it. A block room's sub-pages also get the profile button, at the top
  end of their header row, opposite the back button. Sheets have
  a grabber and no header row, so they offer no arrange mode for now.
  Pages of other rooms keep the plain profile button.

- **No fixed top bar.** The status bar is transparent; its icons follow the
  room background's lightness.
- **Header row** (height 56 below the top safe area), part of the page's
  scrolling content:
  - root pages: the profile button (the user's avatar, 36 in a 44 touch
    target) at the end on base pages;
  - sub-pages: space for the back button.
  - A room's pages show no title here, as in the top band (§5.10); the
    shell's own screens (Chat, Profile, Settings, Rooms) show theirs at the
    start in the `title` text role.
- **Back button** on sub-pages: a 40 circle in a 44 touch target, top start,
  in `chrome-button` material. It **floats and stays** while the page
  scrolls, so the way back is always visible.
- A long title wraps; the header row grows with it (visual system §4.2).
- **Sheets** are moved by the shell and look the same on every platform: a grabber,
  no header row, a top inset of `space.l`, and the page below in view under a scrim.
  - A sheet is as high as what is on it, up to 88% of the window; what is higher
    scrolls. It comes up with its content (`motion.base`).
  - It follows a finger down and goes when let go beyond 30% of its height or
    faster than 700 a second. Where all of it is in view the finger may start
    anywhere on it, otherwise at its top. A tap beside it, back, Escape and
    `room.back` close it too.
  - It stands on the keyboard.
  - **It answers to the way back only while it is on top,** and takes only itself
    off the stack. A page that came above it, such as Chat from a notification, is
    closed first and leaves the sheet as it was.
  - With reduced motion it is there and gone at once.

### 5.6 Her body

> Her figure's art is official pixel art on the 3pt block grid ([design_block_world.md](design_block_world.md) §4.7). Placement and dragging rules stay.

Her figure is her body (§0). It is not part of any room's layout: its place
is not in a component tree, changing it is not a patch, and neither the
checker, arrange mode nor the room history is involved.

**While she builds** a room on screen, her body glides beside each piece and
then returns; this is not a move (block world §5.10.1).

**Where it shows.** On every page of every room except her room (where `me`
stands in the scene) and Chat. In her home she is one figure for all places and
walks from one to the next (world engine §5.6). On a page above it she arrives
once that has come in, with one hop, so there are never two of her. Where a page has a `me` she stands
there until she is moved, and is not shown a second time. Hidden while a sheet, the dialog or the
keyboard is up. Each room keeps its own placement (`RoomEntry.body` until
she or the user moves her); all pages of a room share it. Placements last
for the app session until the data layer stores them.

**Two ways of being placed.**
- *Peeking* (`{ edge, at }`): against the start or end edge of the window
  (outside the content column when the window is wider), about 44 of her
  showing (a head and a shoulder); her touch area is that part, at least
  44 × 64.
- *Standing* (`{ x, y }`): her whole figure (size `m`) at that point of the
  band; her touch area is her figure's box.

She may stand over anything in the room: covering room content is allowed.
She never covers the load-bearing walls: a placement whose box would
overlap the dock, the floating back button or the profile button slides to
the nearest place that does not (`motion.base`).

**The user moves her, at any time, in use mode.**
- Press and move beyond the touch slop (6): she follows the finger. On
  release within 24 of the window's left or right edge she settles peeking
  at that edge, at the release height; elsewhere she stands at the release
  point, kept inside the band. Settling uses the `motion.base` spring. Within 48
  of where a dock page has its `me` she stands there again as if never moved; this
  is reported to her as a drag.
- Press and release without moving: the floating dialog opens (§5.7).
- Press and hold (500) without moving: a small menu with **Pin here** or
  **Unpin**.
- Each drag, pin and unpin is reported to her (`BodyEvent`).
- On Android the `body-gesture` module reserves the figure's touch box from
  the system back gesture while she accepts touches. An inward drag can
  start on her at either edge. The rest of the edge still supports Back.

**She moves herself, at any time,** by `move` (§4.8): she walks to the new
place (`motion.gentle`; with reduced motion she appears there). That
includes moving away from where the user just put her; whether and when she
does is her personality. To keep her calm on screen, the platform applies at
most one of her moves per room every 10 seconds; later calls in that window
have no effect and return false.

**The pin.** Only the user pins and unpins. While pinned, her `move` has no
effect, dragging is off (unpin first), and a small pin mark shows on her.
She may grumble about a pin in conversation, as with any pin (building
system §14).

**While the page scrolls** she gets out of the way: peeking, she slides
back to a sliver (`motion.gentle`); standing, she fades to 30% opacity.
Either way she takes no touches until scrolling stops.

**Accessibility.** Her figure is a button ("Talk to {name}"), announced as
pinned when pinned, with actions *Move to the start edge*, *Move to the end
edge*, *Move up*, *Move down*, and *Pin* or *Unpin*, since dragging is not
available to everyone. With the figure focused on the web, Left and Right
move her to the corresponding physical edge. Up and Down adjust her height.
Shift+F10 or the context-menu key opens the pin menu. A pinned figure
remains available for conversation and offers Unpin.

Placeholder art until the art direction. Her final art needs the states
this section uses: peeking, standing, walking, being dragged and pinned;
`me`'s `mood` will drive her expression.

### 5.7 The floating dialog

- Opens over the current page when her figure or any `me` node is tapped.
- **Scrim:** the whole window under a `chrome-scrim` dark layer (dark gray,
  semi-transparent), so the room recedes but stays visible.
- **Layout**, bottom up: the input row (picture button, text input, then the
  microphone, or send once there is something to send, and an "open Chat"
  button), and above it the recent history in a scrolling column
  beside her standing figure (size `l`, at the end edge).
- **History:** the latest messages of the shared conversation, newest at the
  bottom; the column is at most 60% of the window height and its top edge
  fades out (a transparency gradient over its top 20%). Scrolling up shows
  older messages and loads earlier ones at the top.
- Message bubbles keep their own component colors (hers: `bubble`; the
  user's: `action-primary` with `ink-on-accent`), so readability does not
  depend on the room underneath.
- The input is not focused on open, so the history is visible first. With the
  keyboard up, the dialog stands above it and the history gives way, never the
  input.
- In the demo, the input row carries the demo's bar and next line, as
  Chat's does (design_agent §4.10).
- **Close:** tap the scrim above the history, swipe down, or back.
- **"Open Chat"** closes the dialog and **pushes** Chat above the current
  page, at the same point in the conversation; back returns to that page.
  Chat becomes the base only from the dock.
- Motion: the scrim fades in (`motion.base`); her figure and the history
  rise with `pop`. With reduced motion, nothing animates: the dialog, the
  dock, the figure's ducking and the transitions jump to their end state
  (visual system §5); only platform-owned transitions follow the platform's
  own reduced-motion behavior.

### 5.8 Chat

Chat is a platform room and the last dock entry: the last place of her home, and a
pushed page at `/chat` when opened from the dialog. It shows the full
conversation with the same input, with the time above a message that comes on a
new day or half an hour after the one before; later it also hosts groups and friends.
The peeking figure is not shown there. The input stays above the keyboard. Its
content is the chat design's.

### 5.9 Language, direction and text size

- Dock order, the back button, the header row, and her body's `start`/`end`
  edge and `x` follow the reading direction.
- Dock icons do not scale with text size; header titles and dialog text do,
  and the header row and bubbles grow.
- Room titles and dock labels of official rooms are translation keys; the
  room titled after her uses her display name. SPEC §3 lets the user call
  her anything; this doc settles that the name shown in copy is stored per
  user, and a placeholder name is used until the meeting flow exists. The
  product name is never used as her name.

### 5.10 Chrome around block rooms

> Built (2026-11-28). On block pages this replaces §4.6 and §5.5.
> Pages that are not block pages (Chat, profile, settings) and sheets
> keep §4.6 and §5.5.

A block page is a scene, so the chrome stops taking rows from it. The page
is drawn from the top of the screen to the bottom, and everything the shell
adds floats above it in the navigation band (block world §5.8).

```
 ┌────────────────────────────────────┐
 │ status bar (icons follow the page) │  ┐
 │ Today                         (you)│  ┘ top band: floats, takes no rows
 │                                    │
 │      her page, drawn from y = 0    │
 │                                 ╭──┤  her body (unchanged, §5.6)
 │                                 ╰──┤
 │   ╭───────────────────────────╮    │  ┐
 │   │  ◯   ▢   ▢          💬    │    │  │ bottom band: the bar (§5.4 geometry)
 │   ╰───────────────────────────╯    │  ┘
 └────────────────────────────────────┘
```

**Space.**

| | Today's shell | Block rooms |
|---|---|---|
| Rows taken at the top | safe area + header row (56) | none; the top band floats |
| Area covered at the top | the same | `$chrome.top`: at least safe area + 52 (a 44 row and `space.s`), more when the title is taller |
| Area covered at the bottom | safe area + `space.m` + 64 | unchanged |
| End of a scrolling page | bottom inset reserved | unchanged |

**Where her page starts.** Her page's origin (`x 0`, `y 0` of a root
canvas, the first row of a flow page) is the top edge of the screen, behind
the status bar. Her art there is visible, and works where no button of the
band is over it (hit priority, block world §5.5).

**The covered area.** Two numbers, in blocks, rounded up:

```ts
$chrome.top      // safe area top + max(the title's height at rest, 44) + space.s
$chrome.bottom   // the bar's band on base pages (safe area + space.m + 64), else the safe area
```

- `top` is measured with the page at rest at its top: the title as laid
  out there (one or two lines, at the current text size and language), or
  the 44 button row if that is taller. It stays fixed while the page
  scrolls and the title fades. It changes only when the safe area, text
  size, language, the title's text or the block size changes; nodes placed
  from it then move with the pieces' move transition (block world §5.10).
- The checker (block world §7.1) uses the same rule with the tallest bands
  a phone has, not the device's own: a top safe area of 62 pt and a bottom
  one of 34 pt, with the 44 row for the title. A page she checks on the web
  or a short phone is then clear on every phone; `clear="chrome"` and
  `y-from="chrome"` follow the real device when the page is shown. It
  reports a functional block whose box, with the page at rest at its top,
  meets the top band, or meets the bottom band on a page that does not
  scroll. A warning on her pages (her_view §4.4, `under-chrome`), an error
  on official rooms.
- The render side sends the values with each page instance in `pages`,
  `chrome: { top, bottom }` (§4.4); a change resends `pages`. A page's
  first `pages` carries the value with no title measured yet (the 44 row);
  once the title is laid out, a taller title resends it, so a two-line
  title moves the page once after it opens.

**Placing clear of the band.** Two literal attributes, checked by the
compiler, so no coordinate of hers is bound to a value:

- `y-from="chrome"` on a canvas child: its `y` counts from `$chrome.top`
  instead of the page top. The default is `y-from="page"`. A canvas still
  grows to its lowest child, so flow content after it clears the band too.
- `clear="chrome"` on a `<page>`: the page's top padding becomes its
  `padding` plus `$chrome.top`; the other sides keep `padding`. The
  backdrop still fills to the top of the screen.
- `$chrome.top` and `$chrome.bottom` are also readable in bindings,
  `:art-value` included, like `$sky` (block world §4.11, §5.9), as
  information. Pages that do not read them re-evaluate nothing. Script art
  reads them once script art is delivered (block world §8).
- **Arrange mode.** A drag keeps the node's `y-from` when the dropped box
  starts at or below `$chrome.top`, storing `y` from the band; a box
  dropped higher is stored with `y-from="page"` and its `y` from the page
  top. The structural patch's `cell` carries `from` (block world §4.10), so
  undo and restore bring the attribute back with the place.

A page whose scenery runs under the band while the things that matter stay
clear of it, on any device:

```html
<page name="main" gap="2">
  <canvas>
    <stack art="sky" depth="far" x="0" y="0" w="94" h="60" />
    <stack art="window" x="2" y="0" w="40" h="30" y-from="chrome" />
    <stack id="progress" art="jar" :art-value="progress" x="74" y="14" w="12" h="16" y-from="chrome" />
    <stack art="desk" x="0" y="30" w="94" h="4" y-from="chrome" />
  </canvas>
  <stack padding="3" gap="2">
    <stack skin="notebook" gap="1">…the tasks…</stack>
    <button id="add" @click="startAdd">{{ t('rooms.today.add') }}</button>
  </stack>
</page>
```

The sky starts at the screen's top edge and fills the band; the window,
jar and desk start below it; the notebook follows the canvas. A flow page
with no scenery uses `<page clear="chrome" padding="3">`.

**The top band.**
- **No title.** The band draws no title on any room's page, official or
  hers: a title on a room is drawn on its page by whoever made the page, so
  no page shows two. Screen readers read, as a header, the room's `title`
  on root pages and the page's title on sub-pages.
- **Profile button**, at the top end, fixed while the page scrolls: the
  user's avatar, 36 in a 44 touch target, in a ring (`pixel`: an official
  half-grain ring; `smooth`: `chrome-button` material). It opens the
  profile menu of §5.5 on root and sub-pages. While arranging it shows
  **Done** in the same place.
- **Back button** on sub-pages, at the top start, fixed (§5.5), drawn in
  the variant of the pack. A base page covered by a sheet or a pushed page stays a
  base and draws none.
- **Her diary**, on her room's root page only: a small book in half blocks
  beside the profile button, which opens `/diary`. It is the platform's and
  not part of the room, since the room is hers to change and an existing room
  takes no update from the app. It is hidden while arranging.
- **Status bar.** Its icons are light or dark by the lightness of what is
  drawn under the band: her art there, lit by the sky of the moment
  (`skyAt`), estimated on the render side from block colours. It is
  recomputed when the page or the sky changes and when the band's
  content scrolls.
- The band draws no backdrop of its own: no bar, no blur, no gradient.
  It takes every touch that starts inside it, taps and drags alike, so a
  drag that starts under the band does not scroll the page.
- **Reading the lightness.** Without the shader layer, the status bar
  reads the first composited frame under the band; with it, the shader's
  material buffers tinted by the sky of the moment. Scrolling regions
  report what they show under the band.

**The bar and the band's buttons.** The bar is the glass of §5.4 whatever the pack;
its icons for official rooms are drawn on a coarse grid of their own, and a room of
hers brings its art. `chrome.navBar` in the pack picks the look of the buttons in the
band: `pixel`, the pack's official ring, or `smooth`, `chrome-button` material.
Geometry and tap targets are the same in both. The bands are drawn above the shader
layer and never lit by the page's light or sky, so they read the same at every
hour. A night look is deferred.

**Pack additions.** The pack's `chrome` (block world §4.3) gains the text
colours named above and three skins; the icons are the pack's `icons`
under the names `today`, `her`, `chat`, `back` and `avatar`:

```ts
chrome: {
  navBar: 'pixel' | 'smooth'
  ink: string; inkMuted: string; inkActive: string; outline: string   // text colour names
  bar: Art; tab: Art; ring: Art                                       // official skins; the shell uses `ring`
}
```

The pack gate checks, at 3:1 or better (§7):
- `ink` over `outline`;
- `inkMuted` over the `bar` skin's worst colour, and over the smooth bar
  composited on black and on white, blurred and solid;
- `inkActive` over the `tab` skin's worst colour (`pixel`), and over the
  raised circle's `surface-raised` (`smooth`): what the active icon is
  actually drawn on.

**Official rooms.** Today and her room place what matters with
`y-from="chrome"` (or `clear="chrome"`), so nothing functional sits under a
band, and their scenery (wall, window, sky) runs under both.

## 6. Invariants

1. From every screen, the way back is visible or a system gesture away, and
   repeated back actions reach a base page.
2. The dock appears in her home and nowhere else.
3. The shell alone changes the stack; scripts only request (§4.3).
4. All page instances of a room share one script instance and its state.
5. Dock rooms stay open for the app session once the user has been there, and her
   home is never unmounted by going from one to another.
6. Her figure or a `me` node is on every room page except Chat, and tapping
   either opens the dialog.
7. Scrolled to its end, no room content lies under the dock or the bottom
   safe area.
8. Chrome text and icons meet the visual system's contrast rules over any
   room background (§7).
9. Cold start shows Today; a deep link on cold start has Today beneath it.
10. The dock holds at most 4 slots of hers plus Chat, and every entry shown
    points to an existing room.
11. Her body moves only by her own move or the user's drag (or the
    accessibility actions); rooms cannot move it. While pinned, nothing moves
    it until the user unpins.
12. Her body never stays over the dock, the floating back button or the
    profile button.
13. On block pages the shell takes no rows from her page; the bands float
    above it, and their size reaches her as `$chrome` (§5.10).

## 7. Failure Modes and Validation

| Failure | Behavior |
|---|---|
| Navigation request to a missing page or room, from an instance not on top, over a limit, or with bad params | No effect; reported as `nav_refused` to the problem log, not to the script (§5.2) |
| A room fails to open (unknown room, broken description) | Its page shows the room background with a platform message and the way back; the problem is reported |
| A dock slot points to a missing room | The slot is omitted and reported |
| Deep link to a missing target | Today opens; reported |
| Her body released or moved over the dock, back button or profile button | Slides to the nearest free place |
| Her `move` while pinned, or a second move within 10 seconds | No effect; `move` returns false |
| Blur unavailable / reduce transparency | Solid dock tint (§5.4) |
| A page cannot be drawn as a still picture | It is shown live (world engine §5.9) |
| A page takes longer than 0.7 s to make | It opens as a bare wall and is filled when it is ready (§5.2) |
| A functional block of hers under a band (§5.10) | The band's buttons and the bar keep the tap; the checker warns (an error on official rooms) |
| A pack without `chrome` colours or skins (§5.10) | The buttons of the band in the visual system's chrome tokens; the pack gate fails official packs |

**Navigation acceptance cases** (model and routed tests live in
`app/src/shell/__tests__/`):

- the stack rules of §5.2 as a pure model: base replacement, push, sheet,
  go and back, Android back at Today and at another base, every refusal;
  the depth limit at its boundary (root + 3 pushes allowed, a fourth
  refused; a sheet not counted; a `go` that pushes starts a new visit); no page twice:
  back to one that lies below, and to its place in her home for a dock room's root;
- back and on to another page in one handler lands on the second, with the first gone;
- Chat opened above a sheet closes alone, the sheet can still be used, and a sheet on
  its way down takes nothing with it that came above it;
- a page opened while the camera is on its way: on return the bar and the camera are in
  the same place;
- from Today → list → detail, two back actions return to Today with the
  dock shown;
- cold start lands on Today; a cold-start deep link has Today beneath it;
  a deep link while in Chat in the background pushes onto Chat, and back
  returns to Chat;
- the first `pages` of a room opened on a detail page lists only that
  instance and is answered by a snapshot; later `pages` by patches; a
  refused request reaches the problem log and nothing else;
- from a detail page, dialog → "Open Chat" pushes Chat; back returns to the
  detail page;
- switching dock entries keeps a dock room's state; a pushed non-dock room
  closes when popped;
- the logic layer expands only open instances, prefixes ids, answers `pages`
  with one patch, and sends `navigate` without changing anything itself;
- the dock is shown in her home only; insets change with it;
- her body is absent in her room and Chat and hidden while the dialog,
  a sheet or the keyboard is up; tapping her or a `me` node opens the dialog;
  back closes the dialog before popping;
- her body: a drag released near an edge peeks there, elsewhere stands at
  the release point inside the band; a press without movement opens the
  dialog and a long press opens the pin menu; while pinned, dragging is off
  and `move` returns false; her move is limited to one per room per 10
  seconds; a placement over the dock, back button or profile button slides
  off; each room keeps its own placement; drags, pins and unpins produce
  `BodyEvent`s; the accessibility actions move and pin her;
- params keep numbers and booleans through a URL and cannot replace
  `roomId` or `page`;
- right-to-left mirrors the dock order, the back button and the figure edge;
- chrome contrast: dock icons over the dock material composited on pure
  black and pure white, in both the blurred and solid forms, reach 3:1;
  the profile and back buttons likewise;
- block pages (§5.10): `$chrome.top` covers a two-line title
  at text size ×2 and stays fixed while the title fades; `y-from="chrome"`
  places below the band on a short and a tall safe area; an arrange drag
  above the band stores `y-from="page"`, and undo restores the attribute;
  the active icon reaches 3:1 over `tab` and over the raised
  circle.

**Manual browser and phone acceptance cases:** transitions and the edge swipe,
the dock's material over her room, the dialog's fade, the browser's Back
with the dialog open, dragging her (following the finger, settling, the pin
menu), her walking, ducking and fading while scrolling, text size ×2 and the
pseudo-locale.

The [renderer](design_renderer.md) owns page rendering and scroll callbacks.
The [visual system](design_visual_system.md) owns chrome materials and icons.
System navigation and access to her are defined in [the product spec](../SPEC.md)
and [the building system](../design_building_system.md).

## 8. Deferred Scope

- The house map and global search; the house's areas.
- `tabs` within a page.
- Arrange mode: dragging dock entries, pinning components.
- Her changing the dock by structural patch, the limits on dock changes, and
  the notice and history entry for each.
- Her side calling `move`, and how she reacts to `BodyEvent`s.
- Persisting the room registry, the dock and her body's placements.
- Groups and friends in Chat.
- Wide screens: the dock as a side rail, the dialog beside the room.
- Phone landscape.
- A night look for the bar and top band (§5.10).

## 9. Changelog

Full history: [Navigation Shell Changelog](../changelog/design_navigation.md).
