# docs/ui — design docs for the app's UI layer

```
docs/ui/
|-- CLAUDE.md                 # this map
|-- design_visual_system.md   # design tokens, room scopes, base components, motion (owns app/src/design/**, design/showcase.html)
|-- design_i18n.md            # languages, translation keys, switching, formatting (owns app/src/i18n/**)
|-- design_renderer.md        # render protocol v0, vocabulary, layout and canvas, engine connection (owns app/src/{protocol,template,logic,render}/**)
|-- design_navigation.md      # navigation shell: page stack, dock, page chrome, her figure, floating dialog (implemented)
|-- design_world_engine.md    # kept places, change tracking, camera, touch, speed test (owns app/src/world/**, app/modules/frame-times/**)
`-- design_block_world.md     # official 3pt blocks, style packs, sheets/art, elevation, block renderer (approved, ADR-0004/0005)
```
