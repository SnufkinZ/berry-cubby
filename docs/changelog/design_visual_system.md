# Visual System Changelog

Source: [design_visual_system.md](../ui/design_visual_system.md)

## 0.1.0

- First contract: token layers (palette, semantic, tint, her palette, type roles with per-script line heights, space, radius, shadow, motion, animation presets), room scopes, invariants, first component props. Values taken from the approved design showcase draft v0.1.
- Review revisions: themes (skins) with fixed token names and per-theme values; tint names are hue families; outcome-based contrast (4.5:1 small text, 3:1 large text) with checker-suggested alternatives; `control-border` and 3:1 for controls; placeholders meet text contrast, `ink-faint` becomes `ink-disabled`; decorative text only in her room; tiered quotas; component defaults and token mapping; text color inheritance; text-layout policy (wrap, grow, `maxLines`, never clip) and system text size up to `fontScaleMax`; berry.600 → `#B8344F`, lavender.500 → `#8A66AE`.
