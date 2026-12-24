# app — the Expo / React Native app

Prioritize mobile-first patterns, performance, and cross-platform compatibility.

```
app/
|-- CLAUDE.md          # this map and app working rules
|-- AGENTS.md          # compatibility pointer to this file
|-- index.ts           # entry point: Intl polyfills, then Expo Router (routes in src/app)
|-- app.json           # Expo config: name "BerryCubby", slug "berrycubby"
|-- package.json       # dependencies, scripts (start, web, test, typecheck, tokens:showcase, rooms), jest config
|-- package-lock.json  # npm lockfile
|-- tsconfig.json      # TypeScript config (extends expo/tsconfig.base)
|-- eslint.config.js   # eslint-config-expo (run via `npx expo lint`)
|-- LICENSE            # MIT license shipped with the Expo template
|-- assets/            # icons, splash, favicon
|-- modules/           # local Expo modules for the QuickJS engine, the Android body gesture area, pictures from the Android keyboard, a shared folder and the frame record on Android
|-- public/            # browser Worker and compiled WebAssembly
|-- scripts/           # generate-showcase-tokens.mjs (showcase token block); compile-rooms.mjs (*.room -> generated/*.ts)
`-- src/
    |-- app/           # Expo Router routes: _layout (providers, page stack, shell overlays), room/, chat, profile, settings, dev
    |-- shell/         # navigation shell: stack rules, room host, her home, page chrome, her figure and dialog, screens
    |-- rooms/         # bundled official rooms: *.room (+ generated/)
    |-- design/        # tokens.ts (single token source), contrast, fonts, theme context, components/, icons
    |-- i18n/          # locale registry, locales/*.json, store (switching, preference), hooks, formatting
    |-- protocol/      # room messages, pure tree validation, shared persistence contracts and data limits
    |-- data/          # SQLite records, durable room checkpoints, schemas, grants and queries
    |-- history/       # room history: snapshot versions, undo/redo, restore, layouts, pins
    |-- engine/        # host, guest bundle, platform adapters and engine acceptance tests
    |-- template/      # build-time room compiler: template -> component tree, expression subset
    |-- logic/         # shared evaluation and expansion; the interim reference is a test fixture
    |-- render/        # renderer: RoomView, node store, adapter, vocabulary, registry, layout/ (column, canvas)
    |-- agent/         # showcase brain (design_agent): Mind, prompts/ (constitution, personas), runner/ (turn loop, moment), log/ (session log), model/ (adapters, record/replay), foundation/
    |-- time/          # appClock: the app's wall clock, which the demo sets
    |-- profile/       # the demo profile: its marker, database and prefixed storage
    |-- world/         # world engine: kept places, still pictures, camera, touch on the UI thread, what the speed test measures
    |-- demo/          # the demo: script, recordings, the replay session, its bar
    `-- dev/           # development-only: component gallery, RoomsDemo, rooms/*.room (+ generated/)
...
```

Never hand-edit `generated/` folders; edit the `.room` source and run `npm run rooms`.
For the engine guest, rebuild with `npm run engine:guest`. Android and iOS native projects are generated locally by Expo prebuild.

## Working rules

- Before writing code that touches Expo, EAS, or React Native APIs, read the
  `expo` major version in `package.json` and consult the matching docs at
  `https://docs.expo.dev/versions/v<major>.0.0/`. For other topics, start at
  https://docs.expo.dev/llms.txt and follow its links; do not rely on memory.
- Install dependencies with `npx expo install <package>` to resolve
  SDK-compatible versions. Prefer recommended Expo modules and check available
  skills before adding dependencies.
- Run `npx expo lint` and `npx tsc --noEmit` before declaring a task done.
  Run tests with `npm test`.
- Never hand-edit the token block in `design/showcase.html`; edit
  `src/design/tokens.ts` and run `npm run tokens:showcase`.
- If `ios/` and `android/` are absent, configure native behavior through
  `app.json` and config plugins; do not create or edit generated native folders
  by hand.
- Expo Go includes only its bundled native modules. After adding native code,
  use a development build (`npx expo run:ios` / `npx expo run:android` locally,
  or EAS with `build --profile development`).

## Commands

Use `bunx` instead of `npx` if the project uses Bun (`bun.lock` present).

```bash
npx expo start              # start the dev server
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions
```

## Navigation

The entry is `index.ts`. When adding navigation, use Expo Router:
routes belong in `src/app/`, `_layout.tsx` files define navigators, and
non-route components, hooks, and utilities stay outside `src/app/`.
Use `useRouter()` in components so actions follow the currently mounted router.
Docs: https://docs.expo.dev/router/introduction.md

## EAS

Use EAS for cloud builds, signing, submission, and over-the-air updates
(`build`, `submit`, `update`). Invoke it as `npx eas-cli@latest <command>`
in this npm project, or `bunx eas-cli <command>` in a Bun project.
Docs: https://docs.expo.dev/eas/index.md
