# Music Changelog

Source: [design_music.md](../design_music.md)

## 0.3.1

- Approved for implementation by the author (2026-12-06).

## 0.3

- Music plays on across rooms. The shell keeps a small record, peeking
  from an edge like her body, while a score plays, waits or is paused; a
  tap opens the music page (the score sheet as was), which gains stop.
  Leaving a room no longer stops its music.
- Only what she sets out plays: the platform builds no library or
  playlist; she may build a music room of her own. `music.playing` turns
  null when a score ends, so her code can play the next.
- The wall shows a few bars at a time (at most 4), grown by whole factors,
  and turns its pages as the music plays. It is sized by its cell.
- A new score is named `new.N` in her change, and a wall may name it in
  the same change.

## 0.2.1

- Approved for implementation by the author (2026-12-06).

## 0.2

- Review fixes:
  - the drum table is spelled an octave lower (`C,,` is the kick), and a
    drum voice ignores the key and carries no accidental past its note;
  - her hand on the wall works in exact time (`at`, `len`), not columns;
    a lift names its note exactly; an overlapped note is cut around a new
    one; a place or lift that meets a repeated bar is refused; worked
    examples;
  - a score is a dependency of the `music` nodes that name it, for pins and
    for the pages the checker renders; old manifests read `scores: {}`;
  - `music` calls run only after the turn commits; requests have numbers so
    a stale one never sounds; `stop` reaches only the room's own music; a
    changed score stops playing;
  - the browser's hold on audio until a touch;
  - a planned limiter on one gain node in place of a live compressor;
  - limits on `L`, length denominators, bars, tempo and the wall's grid;
  - the loudness table's method, and a limiter row.

## 0.1

- First draft for review: an ABC subset she writes, official recorded
  instruments calibrated to one loudness, scores in the room document,
  the music wall (she may place and lift blocks on it; each change is
  written back into the score), a drum kit, the score sheet, the `music`
  socket and the score checks.
