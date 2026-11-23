# docs/ui — design docs for the app's UI layer

```
docs/ui/
|-- CLAUDE.md                 # this map
|-- design_visual_system.md   # design tokens, room scopes, base components, motion (owns app/src/design/**, design/showcase.html)
|-- design_i18n.md            # languages, translation keys, switching, formatting (owns app/src/i18n/**)
|-- design_renderer.md        # render protocol v0, vocabulary, layout and canvas, interim logic layer (owns app/src/{protocol,template,logic,render}/**)
`-- design_navigation.md      # navigation shell: page stack, dock, page chrome, her figure, floating dialog (approved for implementation)
```
