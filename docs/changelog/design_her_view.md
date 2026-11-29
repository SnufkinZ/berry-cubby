# Her View and Checker Changelog

Source: [design_her_view.md](../design_her_view.md)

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
