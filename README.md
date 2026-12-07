# BerryCubby

An AI companion who lives in your phone. The app is her home: a small world of
pixel blocks. You talk to her, and she builds for you: rooms and pages, tools
with their own logic, pixel art, music she composes. You watch her build it,
block by block, and anything she builds you can undo.

She has a stable character, remembers you across sessions, and can wake up on
her own to greet you or follow up.

This is an open-source showcase, not a product. It runs on the web and on
Android.

## Run it

You need Node.js and an OpenAI API key.

```sh
cd app
npm install
npm run web
```

Open the page, go to **Settings**, paste your key under her **brain (AI
model)**, and start talking. Any service that speaks the OpenAI Responses API
works; set its base URL in the same place.

For Android, `npm run android` makes a development build (it needs the Android
SDK).

A scripted demo that plays without a key is on the way.

## How it works

- **Her mind** is an on-device agent loop ported from
  [OpenAI Codex](https://github.com/openai/codex): turns, tools, compaction,
  memory. It talks straight to the model provider; there is no server.
  [design_agent.md](docs/design_agent.md)
- **Rooms** are templates she writes and patches; each change is checked
  before it lands and kept in a history you can undo or restore.
  [design_building_system.md](docs/design_building_system.md),
  [design_patch_log.md](docs/design_patch_log.md)
- **Her code** runs in an isolated QuickJS engine.
  [design_isolated_engine.md](docs/design_isolated_engine.md)
- **Music** is ABC notation played on recorded instruments, drawn as a wall
  of blocks. [design_music.md](docs/design_music.md)
- **The block world** is drawn with Skia.
  [design_block_world.md](docs/ui/design_block_world.md)

The docs are the source of truth; start at [SPEC.md](docs/SPEC.md) and
[PRINCIPLES.md](docs/PRINCIPLES.md). The project is built with AI coding
agents under the rules in [CLAUDE.md](CLAUDE.md) and
[WORKFLOW.md](docs/WORKFLOW.md).

## License

The code is [Apache-2.0](LICENSE). The art (blocks, style packs, rooms'
art, characters) is all rights reserved. See [NOTICE](NOTICE) for the
details and third-party credits.
