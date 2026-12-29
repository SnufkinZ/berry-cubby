# Her View and Checker Changelog

Source: [design_her_view.md](../design_her_view.md)

## 0.3.2

- §4.3: the bundled rooms no longer fit into one view with all parts; each part by itself is whole.

## 0.3.1

- §7: on a phone a check has 60 s.
- The art rules also check her stickers (design_agent §4.15).

## 0.3.0

- Status: built, but the optional visual review. Code: `app/src/view/**`, `app/src/checker/**`.
- §4.3: `relations` lists the page's lights as the shader resolves and picks them.
- §4.4: `CheckResult.advice`; layer 2 `light-range`; layer 3 measures contrast under the room's light too, a warning at the brightest light and advice at the darkest, whose fix names light first.
- §4.5: advice lines follow the warnings, marked `·`, at most 5 of their own.

## 0.2.1

- Approved for implementation by the author (2026-11-28).

## 0.2.0

- Review fixes:
  - pages are expanded by a trial turn inside the isolated engine (JSON render nodes, plus a state revision), instead of host-side expansion from a bindings snapshot;
  - the render cache is keyed by page instance and state revision;
  - pins bind only her, matching patch_log §5.2;
  - a committed-result lookup comes before the check;
  - arrange mode's commit path goes through the checker;
  - `blocks` by node shows every layer.
- New open request to patch_log: the committed-result lookup.

## 0.1.0

- First draft for review:
  - one offscreen trial render, built on the renderer's own layout and block stages, in two variants (current, and narrow at the largest text size);
  - her view in six text parts;
  - a three-layer checker (structure, vocabulary and art, rendered layout), with fix-carrying findings;
  - the author's size rules of 2026-11-28 (removing or hiding the user's node, or changing more than half a page, is major);
  - optional visual review by the `aux` model.
