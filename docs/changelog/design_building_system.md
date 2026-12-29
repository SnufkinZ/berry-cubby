# Building System Changelog

Source: [design_building_system.md](../design_building_system.md)

## 0.13.4

- §11: the user may take the app's new shape of an official room (design_patch_log §5.9).

## 0.13.3

- The checker runs on the phone before any change is committed, matching block world §7.1, and also on the server where she writes code there. The showcase build runs every check on the phone (ADR-0007).

## 0.13.2

- Arrange mode: canvas followers move with their pivot in one patch;
  followers placed by flow containers keep their place.

## 0.13.1

- Arrange mode, as built for block rooms: only stored nodes lift (a
  generated list item lifts its list); skinned text frames lift from
  anywhere; followers move with what they follow; drops land beside a
  sibling or first/last in a container; offered from the profile menu, not
  in native sheets; screen-reader users ask her instead of dragging.

## 0.13.0

- The decorating diary is the room history (design_patch_log). A room is the user's document from creation, and structural patches commit versions of it. Version conflicts are no longer merged automatically: her change is reapplied only when nothing it touches changed, otherwise it goes back to her. Arrange mode gains redo, restore and saved layouts, and selecting an item shows its provenance. Her view gains the room history.

## 0.12.0

- §13: readable text is promised by mechanisms, not by restricting her: a
  long-press reveal for uncovered text, and lifting covering art aside in
  arrange mode. Contrast, text pairings and covered text become warnings she may
  ignore on purpose. Controls working, touch and her figure's tap stay hard.
  Official content follows the recommendations.
- §14: arrange mode is entered only from **Arrange this page** in the
  profile menu, on every room page including sub-pages, never by a long
  press. The user may now arrange her room as well, without pins or
  preferences; she may keep, comment on or move back the user's changes. In arrange mode a long press on text
  reveals it, and on anything else lifts it, showing what lies beneath.

## 0.11.0

- Pixel blocks replace components and tokens as the visual system (ADR-0004, design_block_world.md):
  - Everything visible is built from official 3pt blocks with materials and properties; she draws art and uses it as skins. The platform ships functional blocks (text frame, button, input, checkbox, switch, scroll, image, portal, `me`, tap area) and no ready-made visual components.
  - §5: the 48-column fine grid and per-room-kind snapping are replaced by one 3pt block grid for every room kind; depth comes from stacking; no rotation or filters.
  - §6 is rewritten around blocks, art and functional blocks; pickers and charts are still to design.
  - §11: structural patches can carry art, skins and bound values, and are stored as a per-room overlay for bundled rooms.
  - §12, §13: block world checks and an independent visual review; layout quotas are removed in favour of teaching. Readability, touch, uncovered controls and one of her per page stay hard.
  - §15: her manual covers block types and properties; her view gains an exact block view.
  - §8 points to logic blocks; §19 adds block behaviours, logic blocks and user building.
  - Appendices A and B use the block world; Appendix D notes its older component names.
  - Covering is judged by outcome in every room. Pickers and charts are open needs, each to pass the sandbox test.

## 0.10.0

- Align the room lifecycle, data socket and Appendix A with durable named state, declarative reads and synchronous buffered writes. Document optional-field clearing and distinguish the future custom-type sketches from the device API.

## 0.9.0

- The sandbox test (PRINCIPLES.md §2.2) applied to money: the platform stores amounts exactly (integer minor units plus currency) and formats them (`fmt.money`); arithmetic, comparison and rounding are her scripts' job. Removed the `Money` arithmetic API and `db.sum`; the budgeting example (Appendix D.2) totals in integer minor units.

## 0.8.0

- Her figure is her body (§3, §14, §15): the one thing that moves freely, by her or the user, in use mode and without patches; only a user's pin holds it.

## 0.7.1

- Align the navigation framework with the shell: four configurable room slots plus Chat, a floating dialog opened from her figure, and page-level headers. Page-local tabs remain deferred.

## 0.7.0

- §5: canvas cells are square (rows no longer a fixed 8pt), so a canvas keeps
  its proportions and cell count on every width; `h` is a minimum. Geometry
  details moved to `design_renderer.md` §5.3.

## 0.6.0

- Converted from the standalone "Building System Spec v0.6" into an L2 design
  doc: kit header, sections renumbered (Blueprints §16, Languages §17), new
  §18 Platform Constraints and §19 Deferred Scope, worked examples moved to
  Appendix D. Phasing and open questions moved to
  `docs/in_process/plan_roadmap.md`; store-compliance analysis moved to
  ADR-0001.
- Design tokens use the official names from `design_visual_system.md`;
  Languages section generalized to any shipped language.
- Review revisions: service-space stickers may rotate up to ±6°; §13 states
  outcome-based readability (hard) and tiered quotas; formatting uses the
  device region, time zone and hour cycle; `Money` carries its currency.

## 0.5.0

- Self-check adds confirming concrete examples with the user; building uses a
  separate budget, never the user's chat quota; device built-in capabilities
  are free and DLC sells value-added features and content (Apple 4.10); the
  "store facts as records, derive numbers by counting" principle, fixing the
  pomodoro badge; store compliance and release strategy; rendering layer only
  requires room descriptions to be independent of the rendering method.

## 0.4.0

- After an external review: permission manifest and "on whose behalf";
  durable events and catch-up policies; three-layer quality assurance and her
  self-check; runtime semantics; version conflicts and undo boundaries; hard
  pins and soft preferences; three-phase scope; store review as a gate.

## 0.3.0

- Navigation design (rooms, dock, house map, in-room push/tabs/sheet,
  cross-room jumps); her name in code changed from `her` to `me`.

## 0.2.0

- Logic moved from JSON configuration to a "template + JavaScript"
  architecture; full rewrite.
