# app — the Expo / React Native app

Expo working rules (install with `npx expo install`, lint + `npx tsc --noEmit`
before done, never hand-edit native folders) live in `AGENTS.md`; read it first.

```
app/
|-- CLAUDE.md          # this map
|-- AGENTS.md          # Expo's agent rules (from the template)
|-- App.tsx            # root component (placeholder screen for now)
|-- index.ts           # entry point, registers App
|-- app.json           # Expo config: name "Strawberry", slug "strawberry"
|-- package.json       # dependencies and scripts (start / android / ios / web)
|-- package-lock.json  # npm lockfile
|-- tsconfig.json      # TypeScript config (extends expo/tsconfig.base)
|-- LICENSE            # MIT license shipped with the Expo template
`-- assets/            # icons, splash, favicon
```
