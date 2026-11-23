# Navigation Shell Changelog

Source: [design_navigation.md](../ui/design_navigation.md)

## 0.2.0

- Implemented the Expo Router shell, Today and her room, dock switching, page and sheet navigation, the floating dialog and shared conversation with Chat. The development gallery lives behind Settings.

## 0.1.1

- Revised after review: a room's first `pages` lists the instances actually opening and is answered by its first snapshot; refused navigation requests go to the problem log, never back to the script; deep links while running push onto the current stack (back returns there); "Open Chat" from the dialog pushes Chat; depth counts per visit (root + 3, sheets excluded, `go` starts a new visit); the active dock entry is announced as selected; reduced motion jumps to end states; a ducked figure takes no touches; the goal of never being lost matches invariant 1.

## 0.1.0

- First draft for review: one global page stack with a dock-room base, a floating icon-only dock (at most 4 of her slots plus Chat) shown on base pages only, no fixed top bar (a scrolling header row and a floating back button), `push`/`sheet`/`go`/`back` as requests the shell decides, page instances in protocol v0 (`pages`, `navigate`, `roots`), dock rooms kept open for the session, her peeking figure placed per room and ducking while scrolling, a floating dialog with a fading, scrollable history over a dark scrim, Chat as a platform room, cold start on Today.
