# app — the Expo / React Native app

Expo working rules (install with `npx expo install`, lint + `npx tsc --noEmit`
before done, never hand-edit native folders) live in `AGENTS.md`; read it first.

```
app/
|-- CLAUDE.md          # this map
|-- AGENTS.md          # Expo's agent rules (from the template)
|-- App.tsx            # root: fonts, i18n and theme providers; shows the dev gallery for now
|-- index.ts           # entry point, registers App
|-- app.json           # Expo config: name "Strawberry", slug "strawberry"
|-- package.json       # dependencies, scripts (start, web, test, typecheck, tokens:showcase), jest config
|-- package-lock.json  # npm lockfile
|-- tsconfig.json      # TypeScript config (extends expo/tsconfig.base)
|-- eslint.config.js   # eslint-config-expo (run via `npx expo lint`)
|-- LICENSE            # MIT license shipped with the Expo template
|-- modules/           # local QuickJS Expo module
|-- public/            # browser worker and WebAssembly build
|-- assets/            # icons, splash, favicon
|-- scripts/           # generate-showcase-tokens.mjs: writes design/showcase.html's token block from tokens.ts
`-- src/
    |-- design/        # tokens.ts (single token source), contrast, fonts, theme context, components/
    |-- i18n/          # locale registry, locales/*.json, store (switching, preference), hooks, formatting
    |-- engine/        # host, sandbox runtime and platform adapters
    |-- protocol/      # room protocol types and pure tree validation
    |-- logic/         # room logic, expression evaluation and tree expansion
    |-- template/      # room compiler and syntax tree
    |-- render/        # room renderer and page sessions
    `-- dev/           # development-only screens (component gallery)
...
```

Tests sit in `__tests__/` beside the code (`npm test`). Never hand-edit the
token block in `design/showcase.html`; edit `src/design/tokens.ts` and run
`npm run tokens:showcase`.
