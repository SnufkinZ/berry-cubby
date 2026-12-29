# Navigation Shell Changelog

Source: [design_navigation.md](../ui/design_navigation.md)

## 0.11.1

- §4.1: the settings offer the app's new shape of its own rooms, and the way back (design_patch_log §5.9).

## 0.11.0

- §5.2: no page twice. `push`, `go` and the rooms list go back to a page that lies below, and `go` to the root of a dock room leads to its place in her home; `go` was always a push. A page or sheet comes in with what is on it, after 0.7 s at most. Requests are decided from where the last one leads.
- §5.5: sheets are moved by the shell: as high as what is on them, under the finger, on the keyboard. They answer to back only on top. §5.1: a link opened above a sheet leaves it there.
- §4.1: `/trouble`, in debug mode. The row of `/world`, gone since 0.10.0, is removed.
- §5.6: on a page above her home the engine draws her too; she arrives after the page.

## 0.10.0

- §4.1, §5.1, §5.2: one base, her home at `/?at=…`, with the dock rooms and Chat side by side. A dock tap or a sideways swipe moves the camera; nothing cross-fades or mounts. `/room/…` and `/chat` are always pushed. `/world` is gone.
- §5.3: a dock room keeps its page for the session; it opens when the user first comes to it.
- §5.4: the dock is the same glass on every page, with a drop of water that flows with the camera. §5.10: the pack chooses only the look of the band's buttons; the development setting for the bar is gone.
- §5.6: one figure for her home; near a page's `me` she can be put back.
- §4.1: `/feel` measures the app itself; settings hold how her home moves.

## 0.9.3

- §4.1: `/world`, the prototype of the world engine, in debug mode.

## 0.9.2

- §4.1: `/feel`, the speed test, in debug mode.
- §4.6: a block page loads on the lit colour of its wall.

## 0.9.1

- §4.1: `/folder`, a check of the shared-folder module, in debug mode on Android.

## 0.9.0

- §5.4: Chat's dock entry marks a message of hers the user has not seen.
- §4.7: an answer she had yet to give when the user left is shown without typing on return.
- §4.7: the user saves stickers with a long press in Chat and sends them from above the input.

## 0.8.0

- §4.7: `typing` becomes `activity`: thinking or typing, at work with words of her own, or reconnecting. The user's last message shows sent or read, and a failure is marked on it with a retry. She holds her bubbles while the user types, and what she would have sent while the app was away is there on return.
- §4.7: pictures from the album, the camera, the Android keyboard and the web clipboard; her stickers.
- §5.8: Chat shows the time over a message that comes a while after the one before.
- §5.10: the top band takes only the taps on its buttons; the rest reach the room.

## 0.7.1

- §4.1: `/prompts`, in debug mode.

## 0.7.0

- §4.1: `/diary` and, in debug mode, `/memory`. §5.10: a book on her room's root page opens her diary.
- §5.7, §5.8: the dialog's and Chat's inputs stay above the keyboard. §5.10: a covered base page draws no back button.
- §4.7: debug mode's memory lines.

## 0.6.4

- §4.7: in the demo bubbles are typed three times as fast, each in 0.3–2 s, with 0.4 s between them.

## 0.6.3

- §5.7: in the demo the dialog's input row carries the demo's bar and next line.

## 0.6.2

- §5.4: a dock mark also clears when her build on a page is dropped because the page is gone or no link reaches it (block world §5.10.1).

## 0.6.1

- §5.4: a dock entry marks a room with a pending build of hers. §5.6: her body glides beside her build, which is not a move (block world §5.10.1).

## 0.6.0

- §4.7: `Conversation` is driven by her mind (design_agent §4.1). It gains `typing`, `status`, `answer` (consent chips), `undo`, `retry` and `delete`; `loadEarlier` reports whether anything was found. `Message` gains system items: notices, consent chips, undo notices and the helpline card. Her replies are paced into bubbles by the shell, using the persona's typing speed. A message sent while she is typing withdraws her undelivered bubbles, and she answers again. The interim placeholder store remains for builds without the agent.

## 0.5.2

- §4.1 route table: settings also hold her model settings (design_agent §5.7).

## 0.5.1

- §5.9 says the product name (BerryCubby), formerly "the codename", is never
  used as her name. No behaviour changes.

## 0.5.0

- §5.10 is built: block pages are drawn from the top of the screen with the
  floating top band, `$chrome` reaches bindings (not script art, which is
  not delivered yet), `y-from` and `clear` place clear of the band, both
  bars share one frame, and settings in development builds switch the
  variant. Recorded as built: the first `pages` carries `$chrome` before
  the title is measured; the band takes drags as well as taps; how the
  status bar reads lightness. Ownership rows for the new files; invariant
  13 and the acceptance cases are current.

## 0.4.0

- §5.10 (in review): chrome around block rooms. The page is drawn from
  the top of the screen; the title, profile and back buttons float in a top
  band; `$chrome` tells her the covered blocks; the bar's `pixel` and
  `smooth` variants share §5.4's geometry; a development switch compares
  them. Invariant 13, two failure rows, one deferred item.
- After review: `$chrome.top` is measured from the title at rest (at least
  safe area + 52) and stays fixed while scrolling; `y-from` and `clear`
  place clear of the band without bound coordinates, with the arrange-mode
  rule; both bars share one 64 frame; the pack gate checks the active icon
  over `tab` and the raised circle.

## 0.3.6

- §5.5: the profile menu (Profile, Arrange this page) is built for block
  rooms, as an overlay; Done while arranging; sub-pages of block rooms get
  the button; native sheets offer no arrange mode.

## 0.3.5

- `/dev` gains a Pages tab with sample block rooms.

## 0.3.4

- `/dev` gains tabs for the block canvas demo and the shader spike. The
  room package source also reads art by hash for block rooms.

## 0.3.3

- Bundled rooms are blueprints, and rooms open from their history heads; page names come from the head. The `/dev` route and its development modules are excluded from release builds, which fail if any other development module is reachable.

## 0.3.2

- Describe durable room state on reopen and Today’s task, draft and sheet-close behavior at commit.

## 0.3.1

- Shipped per-room placement, drag, pin, companion moves and user events. Android reserves the figure's touch box for dragging. Web keyboard users can move the figure and open its pin menu.
- Cold-start links to Chat and her room put Today underneath. Typed URL parameters preserve keys containing separators. Profile and Settings use the active router after Android recreates the screen on a system font-size change.

## 0.3.0

- Her figure becomes her body (§4.8, §5.6): it moves live, by her own `move` or the user's drag, without arrange mode, patches or the checker; it may peek from an edge or stand anywhere in the band, may cover room content but never the dock, back button or profile button; only a user's pin holds it, set from a long-press menu; her moves are limited to one per room every 10 seconds; drags and pins are reported to her as `BodyEvent`s; accessibility actions move and pin her. Room configuration holds only her starting place (`body`).
- Her room's id is `me`; params refuse `roomId`, `page` and `_` names and keep numbers and booleans through a URL (`_t`); the browser's Back closes the dialog first.

## 0.2.0

- Implemented the Expo Router shell, Today and her room, dock switching, page and sheet navigation, the floating dialog and shared conversation with Chat. The development gallery lives behind Settings.

## 0.1.1

- Revised after review: a room's first `pages` lists the instances actually opening and is answered by its first snapshot; refused navigation requests go to the problem log, never back to the script; deep links while running push onto the current stack (back returns there); "Open Chat" from the dialog pushes Chat; depth counts per visit (root + 3, sheets excluded, `go` starts a new visit); the active dock entry is announced as selected; reduced motion jumps to end states; a ducked figure takes no touches; the goal of never being lost matches invariant 1.

## 0.1.0

- First draft for review: one global page stack with a dock-room base, a floating icon-only dock (at most 4 of her slots plus Chat) shown on base pages only, no fixed top bar (a scrolling header row and a floating back button), `push`/`sheet`/`go`/`back` as requests the shell decides, page instances in protocol v0 (`pages`, `navigate`, `roots`), dock rooms kept open for the session, her peeking figure placed per room and ducking while scrolling, a floating dialog with a fading, scrollable history over a dark scrim, Chat as a platform room, cold start on Today.
