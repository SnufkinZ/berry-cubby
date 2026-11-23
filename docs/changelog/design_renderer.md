# Renderer Changelog

Source: [design_renderer.md](../ui/design_renderer.md)

## 0.1.0

- First draft for review: protocol v0 (render description, ordered messages, value segments, `resync` recovery), component vocabulary with prop kinds, layout containers, content column and 48-column square-cell canvas (changes building system §5), canvas text that wraps and grows per the visual system, control boxes of at least 44×44, failure containment, input kept until acknowledged, and an interim logic layer for bundled rooms with its own scheduling over `@vue/reactivity`.
