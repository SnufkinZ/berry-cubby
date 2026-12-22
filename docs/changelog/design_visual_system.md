# Visual System Changelog

Source: [design_visual_system.md](../ui/design_visual_system.md)

## 0.3.6

- The icon set gains `image`, for the chat's picture button.

## 0.3.5

- §4.3: `Input` gains `height`: a multi-line field that scrolls inside (used for her prompts).

## 0.3.4

- §4.3: `Input` gains `kind: 'secret'`: masked, with no autocorrect, capitalization or autofill (used for API keys).

## 0.3.3

- §4.3: `Button` gains `checked`; when set, it is announced as a radio
  button with its checked state (used by the navigation bar setting).

## 0.3.2

- Add the pin icon and its visible treatment on the companion's body.

## 0.3.1

- Define overlay, dock and floating-button materials and the icon set used by navigation chrome.

## 0.3.0

- `input` gains `onSubmit` (the keyboard's submit key), used by the renderer's `submit` event.

## 0.2.0

- Implemented in `app/src/design/`; status Current. The showcase token block is generated from `tokens.ts` by `app/scripts/generate-showcase-tokens.mjs`, and a test keeps them equal.
- Her room colors (`herRoom`, day and night, night 19:00–06:00) and readability `limits` are tokens.
- Component props gain callbacks and small layout options (`onPress`, `onChange`, `value`/`onChangeText`, `gap`, `align`, ring `size`).
- Component motion table (§4.4); ghost buttons press with a 60% `action-soft` glow; reduce-motion is honored before the setting is known, and entrances are decided at mount.
- Controls expose role and state through cross-platform `aria-*` props; expandable text is a 44-tall button; buttons never exceed their container.

## 0.1.0

- First contract: token layers (palette, semantic, tint, her palette, type roles with per-script line heights, space, radius, shadow, motion, animation presets), room scopes, invariants, first component props. Values taken from the approved design showcase draft v0.1.
- Review revisions: themes (skins) with fixed token names and per-theme values; tint names are hue families; outcome-based contrast (4.5:1 small text, 3:1 large text) with checker-suggested alternatives; `control-border` and 3:1 for controls; placeholders meet text contrast, `ink-faint` becomes `ink-disabled`; decorative text only in her room; tiered quotas; component defaults and token mapping; text color inheritance; text-layout policy (wrap, grow, `maxLines`, never clip) and system text size up to `fontScaleMax`; berry.600 → `#B8344F`, lavender.500 → `#8A66AE`.
