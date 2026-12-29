# Building System

> **Scope:** The system that lets her build UI and mini-apps: rooms and navigation, the Vue-like template language and component tree, layout, official blocks and functional blocks, scripts and capability APIs, runtime, data layer, patches, quality assurance, decorating rules, user collaboration, her manual and view, blueprints and languages.
> **Version:** 0.13.4
> **Status:** Approved for implementation
> **Prerequisite:** [SPEC.md](SPEC.md); [ADR-0001](decisions/ADR-0001-store-compliance.md) (store compliance and release strategy); [ADR-0004](decisions/ADR-0004-pixel-block-art-direction.md) (pixel blocks as the visual system)
> **Location:** `docs/design_building_system.md`

Pre-implementation contract for the long-term architecture. It owns no code
yet; as the renderer, checker, sandbox and data layer are built, their code
roots are added here as a `> **Code:**` line (or split into module design docs
that take this one as prerequisite). Phasing and open questions live in
[plan_roadmap.md](in_process/plan_roadmap.md). Official blocks, style packs,
art and how blocks are drawn live in
[design_block_world.md](ui/design_block_world.md).

## 0. Design Intent

**We build a building game that an AI can play.** We are the game designers: we provide the building blocks (official block types with materials and properties), the working parts (functional blocks such as buttons and inputs), the sockets in the wall (capability APIs) and the rules. Like Minecraft, every visible thing is built from blocks, and she builds it: every component, room and page. She uses a Vue-like template language plus JavaScript to build her own room and to build all kinds of useful little apps for you.

### Goals

1. **Redstone-level creativity:** like Minecraft's redstone and command blocks, she can combine general-purpose blocks into complex works, including state machines, automation and mini-games, instead of just picking from a designer's handful of components.
2. **The universal app:** she can build personal mini-apps such as a budget book, flashcards, habit tracking, timetables and a reading log, replacing most small apps. These apps all live in her home; their data can flow between them within granted permissions, and they are customized for you.
3. **Reliable:** she may be silly, but the system holds the floor: pages don't break, user data isn't lost or altered (an amount is stored exactly as written), and unauthorized operations cannot run. The business logic she writes can't be proven fully correct, so three layers of assurance (§12) catch as many errors as possible and allow recovery when they slip through.
4. **Good-looking:** however she builds, the aesthetic floor holds, through official blocks, curated named colours and style packs (ADR-0004).
5. **Good feel:** the real product is built with React Native, so interaction feels close to a native app.

---

## 1. Overview

### Design principles

| Principle | Meaning |
|---|---|
| **Official blocks, free building, free logic** | Everything visible is built from official block types and functional blocks, so the system can understand it and the aesthetic floor holds. What she builds from them has no fixed shape, and logic is real JavaScript with no ceiling on capability. |
| **Freedom matches the world's resolution** | Her world has one resolution, the 3pt block. She can build anything her imagination reaches at that resolution, instead of picking from ready-made pieces (ADR-0004). |
| **Limits come from walls, not self-discipline** | Her scripts run in an isolated sandbox and can use only the sockets already in the wall. Code that oversteps simply can't run. |
| **The component tree is the original** | Templates are parsed into a JSON component tree for storage. The tree is the only original; the template is just a text view for her to read and write, and the two convert losslessly. |
| **Programs compute, she doesn't** | Arithmetic, statistics and decisions are executed exactly by scripts. She writes the code; she doesn't do mental math. |
| **Three layers of assurance** | Pre-release checks (the checker + her self-check), runtime limits, and recovery after failure. The more important something is, the more checking it gets. |
| **The platform provides the floors** | Data ownership and permissions, transactions and deduplication, important reminders, formatting values for the user's language and region: the platform implements these; her code only combines them. The platform builds only what her sandbox cannot do (PRINCIPLES.md §2.2); domain logic, including arithmetic on amounts, is hers. |
| **The system decides on whose behalf** | That she wrote the code doesn't mean every operation is on her behalf. An operation triggered by the user tapping a button is on the user's behalf; one she initiates is on hers. The host system decides this; a script cannot claim it. |
| **Data is never destroyed** | Data structures can evolve, but old data is never deleted or corrupted. |
| **Versions are traceable; undo has boundaries** | Every change is a version in the room's history ([design_patch_log.md](design_patch_log.md)). Layout and code can be undone, but undoing a layout never deletes data the user entered (§11). |
| **System controls mean what they say** | Controls the user explicitly operates, such as pin and lock, she must respect. Her personality shows in how she responds, not in ignoring them (§14). |
| **As close to Vue as possible** | She naturally writes Vue-style code. Every difference from Vue needs extra explanation and invites mistakes, so copy Vue wherever possible. |

### The house analogy

| Technology | In the house |
|---|---|
| Template | Floor plan and furniture list: what's there, where, what it looks like |
| Official blocks + style packs | Building materials and the house's paint scheme: she builds the furniture herself, from official materials only |
| JavaScript scripts | Smart-home rules: "remind me when the kettle boils" |
| Capability APIs | Sockets in the wall: rules can use appliances only through sockets |
| Sandbox | The walls: no door to the outside |
| DLC (capability kind) | Installing a new socket |

### Layers

```
┌──────────────────────────────────────────────────────────────┐
│  Rooms         Her room / service spaces / apps she builds     │
├──────────────────────────────────────────────────────────────┤
│  Blueprints    Official blueprints + her blueprint book         │
│                (all template + script)                          │
├──────────────────────────────────────────────────────────────┤
│  Template      Functional blocks + art (blocks) + directives    │
│  language      → component tree                                 │
│  Scripts       JavaScript + capability APIs (sockets)           │
├──────────────────────────────────────────────────────────────┤
│  Data layer    Data types + records + queries                   │
├──────────────────────────────────────────────────────────────┤
│  Checker (phone; server too) + sandbox (phone and server)       │
└──────────────────────────────────────────────────────────────┘
```

### From her writing code to you seeing the page

```
 ┌─────────────────── Server ───────────────────┐        ┌──────────── User's phone (React Native) ────────────┐
 │                                               │        │                                                     │
 │ ① She (the LLM) writes template + script      │        │  ⑤ Render layer                Logic layer          │
 │   (plain text)                                │        │   ┌──────────────────┐ messages ┌─────────────────┐ │
 │        │                                      │        │   │ Reads the tree    │◀───────▶│ Isolated JS      │ │
 │        ▼                                      │ ④ sync │   │ Draws blocks and  │         │ engine runs her  │ │
 │ ② Checker                                     │ ─────▶ │   │ functional blocks │         │ scripts          │ │
 │   · template → component tree (JSON), checked │        │   └──────────────────┘         └─────────────────┘ │
 │   · script → static checks + type checks      │        │           ▲ you tap / drag        ▲ sockets only   │
 │   · test runs in the sandbox                  │        │           │                       ▼                │
 │        │                                      │        │          you             data store / notifications │
 │        ▼                                      │        │                                                     │
 │ ③ Storage: component tree + script, versioned │        └─────────────────────────────────────────────────────┘
 └───────────────────────────────────────────────┘
```

1. **She writes plain text:** a template plus JavaScript.
2. **The checker parses and validates:** the template is parsed into a JSON component tree and checked item by item; the script goes through static checks and type checks and runs tests in the sandbox (§12).
3. **Storage:** the component tree and script are stored with a version number.
4. **Delivery:** the phone receives a checked component tree and script, ready to render.
5. **Running:** the render layer draws the UI; the logic layer runs the script in an isolated engine; the two communicate only through messages (§9).

---

## 2. Core Concepts
| Concept | Explanation |
|---|---|
| **Room** | A complete space, equivalent to a page or an app. Made of one template and one script. |
| **Block** | One 3pt grid cell of an official block type, such as `wood:oak` or `wool:red`. Block types, their named colours and their properties are official; she only places blocks (design_block_world §4.2). |
| **Style pack** | Official data that decides what every material looks like: colours, patterns and fonts. Swapping it restyles everything she built without touching it. |
| **Art** | A stack of sheets of blocks she draws, with optional state variants, data steps and frames. Her components get their look from art. |
| **Functional block** | A part with platform behaviour: text frame, button, input, checkbox, switch, scroll, image, portal, `me`, tap area. Its look is her art (a skin). Implemented in React Native. |
| **Component** | Anything she builds: art plus functional blocks and layout, usually kept as a blueprint. The platform ships no ready-made visual components. |
| **Template** | Her description of the UI, which looks like a Vue template. It can't run; it only describes. |
| **Component tree** | The structured data (JSON) a template is parsed into; the stored original. |
| **Script** | JavaScript she writes; runs in the sandbox and handles logic. |
| **Capability API (socket)** | Everything a script can call, such as reading and writing data, asking her to speak, or sending a notification. If a socket doesn't exist, it can't be used. |
| **Blueprint** | A reusable component written as a template and a script, like a Vue single-file component. |
| **Data type / record** | The structure definition of one kind of data, and one concrete piece of it. |
| **Checker** | A program (not an AI) that parses, validates and test-runs; it runs on the phone before a change is committed, and also on the server where she writes code there. |
| **Sandbox** | An isolated JavaScript runtime. Scripts can act only through sockets. |
| **Patch** | One change. There are structural patches and source patches (§11). |
| **`me`** | How code refers to her: the component `<me>` is her figure on the page, and the API `me.say()` is her speaking. She writes the code, so it's first person, and it's gender-neutral. Prose still uses "she". |

---

## 3. Rooms and Navigation
### Three kinds of rooms

| Kind | Examples | Her freedom | Rules |
|---|---|---|---|
| **Her room** | Her bedroom | Fully free | Must only be valid and not laggy. It's her self-expression and can reflect her mood and recent life. |
| **Service spaces** | The "Today" home page, chat, notebook | Serious effort | The user's comfort comes first. Their layout is hers; what keeps them familiar and predictable is her manual and guidance (§13, §15), never a system restriction. Change frequency follows what she knows about the user. |
| **Rooms she builds (apps)** | Budget book, flashcard room, habit wall | Serious building | First of all usable and correct. Layout is locked by default, like a proper app. |

### Load-bearing walls

These are provided by the app itself; however the rooms change, their **mechanism** stays fixed:
- Her body (her figure): it opens the floating dialog, and it is the one thing that moves freely (§14); Chat is also reachable from the dock.
- The navigation framework: the dock, the house map, the back gesture, how pages transition (the content is hers to arrange; see "Navigation" below)
- Global search
- System settings and the entry to data rights

### Navigation

She may build many rooms, rooms have sub-pages, and pages jump to each other. The navigation principle is: **the mechanism is ours, the content is hers.** We design how navigation works, how it looks and how it feels; she decides what goes into it.

#### Level 1: between rooms (global navigation)

| Part | Who decides | Notes |
|---|---|---|
| **The dock** (a few fixed entries at the bottom of the screen, like a phone's home-screen dock) | Mechanism ours, she arranges the content | Up to four slots for her rooms, followed by a fixed Chat entry. The MVP bundles Today and her room. Pinning and rearranging follow the later editing design. |
| **The house map** (an overview of all rooms) | Mechanism ours, she organizes the groups | Always reachable from a fixed entry. With many rooms she can group them into areas such as "Study" and "Life". The home becomes a house slowly growing new floors. |
| **The way to talk to her, the back gesture** | Entirely ours | Always present, so you can never get lost. |

A scrolling header row and a floating back button provide page chrome. The [navigation shell](ui/design_navigation.md) owns the global stack and return path.

Dock changes affect muscle memory, so:
- Change frequency is limited and adjusted to what she knows about you (the same principle as service-space change frequency).
- Every change shows a system notice and is recorded in the room history.
- Entries you pinned follow the pin rules (see §14).

#### Level 2: inside a room (sub-pages)

A room can have several pages, which she defines in the template with `<page>`:

```html
<page name="list">    ...list of expenses...    </page>
<page name="detail">  ...details of one expense...  </page>
```

Transitions between pages can only use the three most common patterns on phones:

| Pattern | Example | How to go back | How to write it |
|---|---|---|---|
| **Push** | Tap an expense to open its details | Back button at top-left or swipe | `room.push('detail', { id })` |
| **Tabs** | "This month / Stats / Settings" at the top of the budget book | Tap a tab | Deferred until an official room needs page-local tabs |
| **Sheet** | An "Add expense" form sliding up from the bottom | Swipe down to close | `room.sheet('add')` |

The look, animation and gestures of transitions come from our navigation framework (React Native has mature navigation libraries); she only decides "from where to where, and which pattern". So the back button and swipe-back feel the same everywhere, and she can't break going back.

#### Level 3: jumping across rooms

For example, tapping "Guitar fund" in the budget book jumps to the matching page in the goals room:

```js
room.go('goals', { page: 'detail', id: 'guitar' })
```

The system manages the jump history centrally, so going back returns exactly to the budget book.

#### Navigation rules (validated by the checker)

- Every page is reachable; no orphaned dead pages.
- Every page has a way back; no dead ends that trap the user.
- Page nesting depth stays under a limit (e.g. 4 levels).
- Jumps can target only rooms and pages that exist.
- The number of dock entries stays under a limit, and all point to existing rooms.

### Room lifecycle

1. **Proposal:** she sees the need for a new room and proposes it to you (a new room is a major change; see §14).
2. **Building:** define data types, write the template and the script.
3. **Trial run:** the checker runs tests with fake data (§12).
4. **Handover:** she hands the room to you and explains how to use it.
5. **Maintenance:** she keeps adjusting it based on how you use it.
6. **Demolition:** an unused room can be torn down, but **the data is kept**, so it can be rebuilt later or used by another room.

In the showcase build (design_agent §4.5) steps 1 to 3 are one `room.change`
that creates the room, behind the user's consent; the trial run is the code
trial on the room's own pages rather than fake data. Demolition is
`room.remove`, and a removed room can be brought back.

---

## 4. Template Language
### Basic principles

- **Write it as much like Vue as possible:** interpolation, prop binding, events, conditions and loops all use Vue syntax.
- **Tags can only be ours:** functional blocks, layout containers, `<art>` and blueprint instances; no arbitrary HTML tags.
- **No `<style>`:** appearance comes only from art made of official blocks, drawn as a node's `art` or `skin` (§6).
- **Expressions in templates must be simple:** variables, property access, arithmetic, comparisons, calls to functions in the script. No statements. This guarantees the system can understand the page structure without running code.

### Syntax at a glance

| Syntax | Meaning | Relation to Vue |
|---|---|---|
| `{{ cups }}` | Show a value from the script; updates automatically when it changes | Same |
| `:value="cups"` | Bind a prop to a value from the script | Same |
| `@click="drink()"` | Call a script function when clicked | Same (a "tap" on phones) |
| `v-if` / `v-else` | Conditional display | Same |
| `v-for="card in cards"` | Repeat for each item in a list | Same |
| `v-model="amount"` | Two-way sync between an input and a script value | Same |
| `ref="timer"` | Name a component so scripts and patches can refer to it | Same |
| `x y w h` | Position and size on a canvas (unit: blocks) | **New** |
| `skin="card"`, `art="jar"` | Draw her art behind a node, or as the node | **New** |

### A minimal example

```html
<template>
  <stack skin="note" padding="2" gap="2">
    <text-frame size="title" colour="ink">{{ cups }} / 8 glasses of water today</text-frame>
    <stack art="jar" :value="cups / 8" />
    <button skin="wood-button" @click="drink()">
      <text-frame colour="ink">Had a glass</text-frame>
    </button>
  </stack>
</template>

<art name="note"> … sheets of paper:lemon with a washi-tape strip … </art>
<art name="jar" steps="0, 0.25, 0.5, 0.75, 1"> … glass:clear, one step of water per quarter … </art>
<art name="wood-button"> … wood:oak, with a pressed state one block lower … </art>

<script setup>
const cups = useState('cups', 0)        // state that gets saved
function drink() {
  cups.value++
  if (cups.value === 8) me.say('That\'s enough water for today!')
}
</script>
```

### The component tree

The checker parses the template into a JSON component tree as the stored original. The template above becomes:

```json
{
  "type": "stack", "id": "c1",
  "props": { "skin": "note", "padding": 2, "gap": 2 },
  "children": [
    { "type": "text-frame", "id": "t1", "props": { "size": "title", "colour": "ink" },
      "text": "{{ cups }} / 8 glasses of water today" },
    { "type": "stack", "id": "p1", "props": { "art": "jar" },
      "bind": { "value": "cups / 8" } },
    { "type": "button", "id": "b1", "props": { "skin": "wood-button" },
      "on": { "click": "drink()" },
      "children": [ { "type": "text-frame", "id": "t2", "props": { "colour": "ink" }, "text": "Had a glass" } ] }
  ],
  "arts": { "note": "…", "jar": "…", "wood-button": "…" }
}
```

- Every node has a stable `id`; user drags, her patches and the room history all locate nodes by it.
- When she wants to change a room, the system **converts the component tree back into template text** for her to read. Because the template language is restricted, this round trip loses no information (formatting is normalized).

---

## 5. Layout
### Two kinds of containers

| Container | Tags | Arrangement | Good for |
|---|---|---|---|
| **Flow containers** | `<stack>`, `<row>`, `<list>` | One after another; grows as content grows | Lists, forms, long text, chat |
| **Canvas container** | `<canvas>` | Placed by block coordinates; may overlap and stack | Decoration, her room, dashboard-style pages |

The two can nest inside each other.

### The block grid

- Everything is placed on one grid of **3pt blocks**, aligned to physical pixels. A block is a whole number of physical pixels, so on some screens it is slightly under 3pt. The exact geometry, the narrowest column (106 blocks) and hit boxes are in [design_block_world.md](ui/design_block_world.md) §4.1.
- Children of a canvas use `x y w h` in blocks, with an anchor (start, center or end); `w` is fixed and `h` is a minimum, so text can grow an item downward. Gaps and padding in flow containers are whole blocks too.
- **One resolution, every room kind.** Her room, service spaces and apps all use the same grid and the same blocks. There is no coarser snap for service spaces and no finer grid for decoration (ADR-0004). Room kinds differ in consent and locking (§3, §14), not in what she can build.
- **Depth comes from stacking.** Later nodes stack above earlier ones. Shadows, glass and light follow from block thickness and properties, never from a layer index (design_block_world §4.5, §5.1). There is no rotation and there are no filters.
- The content column and its width limits are in [design_renderer.md](ui/design_renderer.md) §5.3.

---

## 6. Blocks, Functional Blocks and Art
### Appearance: built, not chosen

There is no CSS and there are no ready-made visual components. Everything she
sees and builds is made of **official blocks**: 3pt cells of block types such
as `wood:oak`, `brick:red` or `paper:kraft`. She refers to them by name only;
colour values never appear in her source. Each block type has properties
(thickness, opacity, light, and reserved ones such as gravity and
flammability) that decide shadows, glass and light automatically, and later
behaviours. The style pack decides what every material looks like. Full
contract: [design_block_world.md](ui/design_block_world.md).

She draws **art**: stacks of sheets of blocks, with optional state variants
(pressed, disabled, focus, checked, selected), data steps (a jar that fills
with the value) and animation frames. Art is drawn as a node's `art`, or
behind it as its `skin`.

### Functional blocks

Behaviour belongs to the platform; their look is her art.

| Functional block | Use |
|---|---|
| `text-frame` | Text: transparent frame, real fonts from the pack, size by role, colour, outline and glow (§13) |
| `button` | Buttons |
| `input` | Text or number input |
| `checkbox` / `switch` | Yes/no options |
| `scroll` | A scrolling region |
| `image` | The user's photos and assets, shown unpixelated in her frame |
| `portal` | A door to a room or page, through the navigation rules (§3) |
| `me` | Herself: official pixel art; tapping her always opens the dialog |
| `tap-area` | Reports taps on her art in block coordinates and the block tapped |

**Layout containers:** `stack`, `row`, `list`, `canvas` (§5).

**Navigation:** `page`, `tabs` and `sheet` stay platform structure (§3). Her
speech bubble and the floating dialog are the platform's (navigation design).

**Open needs:** choosing a date, time or category, and showing charts. Each
goes through the sandbox test (PRINCIPLES.md §2.2) before the platform
builds anything. A date picker likely needs the platform (localized
formats, keyboard and screen reader). A bar chart is likely hers, built from
`v-for` and art with data steps (§19).

Every control's hit box is at least 44pt, whatever the size of its art,
validated by the checker.

---

## 7. Scripts and Capability APIs
### Scripts

- Written in **JavaScript**, in the style of Vue 3's Composition API (`<script setup>`), which she knows very well.
- All of JavaScript's language features are available: functions, loops, array methods, objects, classes, closures.
- **No** global feature that isn't provided: no networking (`fetch`), no dynamic code execution (`eval`), no importing external modules.
- Interaction with the outside world only through the capability APIs below.

### First-version capability APIs (sockets)

| API | What it does | Examples |
|---|---|---|
| **State** | Declare state that gets saved, computed values, watch for changes | `useState`, `computed`, `watch` |
| **Data** `db` | Declare live queries and buffer writes to permitted record types | `useQuery({type:'task', where:{done:false}})`, `db.insert('task', {title})` |
| **Her** `me` | Say preset lines, make expressions; improvise (calls the LLM, counts toward quota) | `me.say('...')`, `me.think(...)` |
| **Intelligence** `ai` | Have the LLM process some content and return a structured result: understand, classify, extract, summarize (counts toward quota) | `ai.extract(text, schema)` |
| **Time** `time` | Current time, date arithmetic, timers, recurring schedules | `time.today()`, `time.every('day 00:00', fn)` |
| **Notifications** `notify` | Schedule system notifications (fired on time by the OS) | `notify.at(date, '...')` |
| **Random** `random` | Random numbers, draws, weighted draws, shuffling (results can be fixed in tests) | `random.weighted(items)` |
| **Room** `room` | In-room navigation (push, sheet, back), cross-room jumps, playing animations, scrolling to a spot | `room.push('detail', { id })`, `room.go('ledger')` |
| **Signals** `signal` | UI signals: messages between components within one open page; gone when the page closes | `signal.emit('card.flipped')` |
| **Events** `events` | Durable events: record a fact that has happened; the platform reliably delivers it to other rooms, whether or not their pages are open (§9) | `events.record('pomodoro.completed')`, `events.on(...)` |

### New sockets and charging

New sockets will be added over time. Under Apple's App Review Guideline 4.10, **the phone's built-in capabilities (camera, step counting, notifications, location, etc.) cannot be unlocked for a fee**, so there are two kinds:

| Kind | Examples | Charged? |
|---|---|---|
| **Device built-in capabilities** | `camera.capture()`, `sensor.steps()`, `location.current()`, `calendar.events()` | **Free.** Usable once the user grants permission (how permission works: §18) |
| **Value-added features and services** | "Receipt scanning and auto-filing" (with an AI recognition cost behind it), official blueprint packs, style packs, gifts | May be charged; check the review rules against each actual feature |

In other words, DLC sells complete features and content, "what it can do for you", not "permission to use some hardware".

When a socket is backed by a system capability, our host code makes the call on her script's behalf; her script never touches system APIs directly (see §18 and ADR-0001).

---

## 8. Logic Capabilities
Logic is the most important part of this system. Because scripts are real JavaScript, all seven kinds of capability below come naturally. Where her scripts are switched off (ADR-0001), the same capabilities are planned as **logic blocks**: official blocks that carry signals and rules, like redstone (plan_block_world §13).

### 1. Signals and linkage

Components and rooms can be wired together, like redstone wire. Two kinds:
- **UI signals** (`signal`): valid only within an open page, e.g. telling the progress bar to update after a card flips.
- **Durable events** (`events`): record facts such as "completed a pomodoro" or "completed a task". They aren't lost even if the receiving room isn't open; the platform delivers them reliably (§9).

Linkage across rooms always uses durable events. For example, when a pomodoro completes it records an event, and the room holding the badge processes it later, whether or not it was open.

### 2. State machines

A thing has several states and switches from one to another under certain conditions. Many interesting creations are state machines at heart:

```
Pomodoro: idle ──start──▶ focus 25 min ──end──▶ short break 5 min ──▶ focus ...
                              │            (every 4th round: long break 15 min)
                              └──give up midway──▶ idle (log one "interruption")

Plant:    seed ──3 days checked in──▶ sprout ──7 days──▶ leaves ──21 days──▶ bloom
           ▲                                                          │
           └──────────────── 3 days in a row missed: wilt ◀────────────┘
```

### 3. Collection processing

Filter, sort, group and aggregate a set of data, "do this for each item", draw randomly, shuffle. Budgeting, flashcards and reading lists all depend on this.

### 4. Time and flow

Sequencing, delays, waiting, recurring schedules, deadline reminders, "wait until something happens, then continue".

### 5. Randomness and probability

Random numbers, weighted draws, shuffling. They bring surprise and playfulness, e.g. a "what to eat today" wheel that lowers the odds of recently eaten dishes.

### 6. Functions and encapsulation

Write a piece of logic as a function, or package it as a blueprint for others, and reuse it everywhere. Like the command block's `/function`, this is the key to "small circuits forming big circuits".

### 7. Intelligent nodes: a block redstone doesn't have

In the middle of deterministic logic, insert a step handled by the LLM: understand a sentence, classify, extract information, summarize, write a paragraph. **The fuzzy part goes to her, the exact part to the program**, cooperating in one chain of logic.

For example, you type "hotpot with coworkers at lunch 86" into the budget box; `ai.extract` extracts `{ amount: 86, category: "Food", note: "hotpot with coworkers" }`, and the following script stores it exactly in the database and computes totals.

Intelligent nodes cost money; their calls count toward quota.

### What can be built

| Creation | Capabilities used |
|---|---|
| Flashcard review (spaced repetition) | State machine + collections + time |
| One-sentence budgeting | Intelligent node + data |
| A plant that grows | State machine + time + animation |
| "What to eat today" wheel | Collections + weighted randomness |
| Automatic weekly report | Time + collections + intelligent node |
| Daily-question mini-game | Randomness + state + scoring |
| Mood vs. sleep chart | Collections + grouping + charts |
| A growing-up mini-game whose levels are your to-dos | Almost all of the above |

---

## 9. Runtime
### Two layers

The phone app is built with **React Native**, and the runtime is split into two isolated layers:

| Layer | Responsibility | Technology |
|---|---|---|
| **Render layer** | Reads the component tree and draws the UI with the component library; turns user actions into messages | React Native + our component library (TypeScript) |
| **Logic layer** | Runs her scripts in an isolated engine | A separate JavaScript engine (see below) |

The two layers **can only pass messages**:
- You tap a button → the render layer sends "`drink()` was called" → the logic layer executes it.
- State in the logic layer changes → it sends "`cups` is now 4" → the render layer updates the UI.

Scripts can't touch the screen or the app itself; they act only through messages and sockets. This is the same architecture as WeChat mini programs.

### The isolated engine

Her scripts **must never** run in the app's own JavaScript engine, or they could access everything in the app. There are two different problems here, solved separately:
- **Isolation** (what it can access): a separate engine instance (candidate: embedding a lightweight engine such as QuickJS) containing only the capability APIs we inject. QuickJS provides memory limits and execution interruption, but the call rate of host APIs and message sizes still need their own limits.
- **Scheduling** (where it runs): run that engine on its own thread so her scripts can't freeze the UI.

The concrete approach needs technical validation (see [plan_roadmap.md](in_process/plan_roadmap.md)). Trial runs on the server use the same engine so results match.

### Runtime semantics

Expressions in templates, `computed`, `watch`, `v-for` and so on are **all evaluated inside the sandbox**. The render layer executes none of her code; it only receives the computed render description.

```
Sandbox: run the script → evaluate every expression in the template → produce a "render description" (component tree + current values)
  │                                                                          │
  │ ◀── user actions (numbered events: button n was tapped) ───────────────── │
  └──── send the diff of the render description ─────────────────────────────▶ render layer (React Native)
```

Basic rules:
- **State ownership:** named `useState` values belong to the room and are shared by its page instances. The device restores these values on reopen. User records belong in `db`. Blueprint instance scoping is deferred.
- **Lifecycle:** each open room has one script instance. Closing the room releases the instance and its live subscriptions. Logic that must keep working after the page closes must use durable events or recurring tasks (next subsection).
- **Message boundary:** the render layer sends back only event numbers and values the user typed, never executable content.

Details are settled in the technical-prototype phase.

### Resource limits

| Limit | Purpose |
|---|---|
| Steps and duration per execution | Stop infinite loops from freezing the phone |
| Memory cap | Stop memory exhaustion |
| Maximum timer frequency | Stop battery drain |
| Chain depth triggered by one event | Stop infinite signal loops |
| Daily calls to intelligent nodes and improvisation | Control cost; counts toward the fatigue quota |

When a limit is exceeded, the logic involved pauses and the checker reports the problem to her.

### Events and time: not dependent on pages being alive

Mobile operating systems strictly limit background execution, and most rooms are closed most of the time. So logic that must run reliably falls into three kinds:

| Kind | Examples | After the page closes | Mechanism |
|---|---|---|---|
| **UI events** | Animations, card flips, scrolling, input contents | Gone with the page | UI signals `signal` |
| **Durable business events** | Completed a pomodoro, completed a task, logged an expense | Never lost | Store the fact first, then the platform delivers it to subscribing rooms |
| **Recurring tasks** | Reset at midnight daily, write a weekly report on Sundays | Caught up per policy at the next run | `time.every(spec, fn, { catchUp })` |

**Reminders** still go through `notify` to schedule system notifications, fired on time by the OS, independent of scripts running.

#### Delivering durable events

- Every event has a unique ID and is stored in the event log.
- Each subscribing room has its own "processing position". The next time the room's script runs (opened, or briefly woken by the platform), it continues from its last position.
- **Deduplication is guaranteed by the platform, not her code:** processing an event and the data writes that processing produces are committed as one unit; either all succeed or none count. If the app is killed midway, the event is processed again next time, without double-counting points or expenses.

#### Catch-up policies for recurring tasks

When she writes a recurring task she must choose a catch-up policy; the checker verifies it:

| Policy | Meaning | Good for |
|---|---|---|
| **Each** | Catch up every missed run, in order | Runs whose every result matters, e.g. daily logs |
| **Merge** | Catch up once for many misses, but know how many were missed | Daily resets: back after 7 days away, reset only once |
| **Latest** | Catch up only the most recent run, skip older ones | Weekly reports, LLM-calling tasks: after missing three weekly reports, write only the latest week, avoiding a burst of quota use |

This is the same idea as "write up her life while you were offline when you return".

---

## 10. Data Layer
The data layer is the foundation of the universal app. All rooms share one data store, so data **can** flow between them, but each room can access only what it's authorized for (see "Permissions").

### Data types

The first device release supports the four built-in types below. The planned schema-patch system will let her define new types with these field kinds:

| Field type | Examples |
|---|---|
| Text | Notes, book titles |
| Number | Page count, times |
| Money | 32.50. Stored exactly as an integer in minor units (cents) plus its currency; the platform stores and displays it, and her scripts do the arithmetic |
| Date / time / duration | Nov 21, 8:00, 25 minutes |
| Boolean | Done |
| Single / multiple choice | Category: food, transport, entertainment |
| Reference | This expense belongs to the goal "save for a guitar" |
| Image | A receipt photo |

The system has four built-in base types: **task, note, goal, calendar event**. Her types can reference them.

Defining and changing data types is a **structural change** and can only happen through patches (§11), never freely while a script runs. At runtime, scripts can only read and write records.

### Ownership

The ownership rules from the product concept apply:

| Data | Owner |
|---|---|
| Data she creates (work notes, etc.) | Her |
| Data the user creates (the user's notes, expenses they log) | The user |
| Data the user enters through an app she built (every expense, every vocabulary card) | The user |

### Permissions: who wrote the code and on whose behalf an operation runs are different things

She wrote the code of every room, but **on whose behalf** an operation runs depends on what triggered it. The host system decides this; a script cannot claim it.

| Action | On whose behalf | Rule |
|---|---|---|
| You tap "Got it", and the program updates this card's level and date | **You** | Runs directly within the scope you authorized |
| You tap "Add expense", and the program adds an expense | **You** | Same |
| She adjusts the review plan of the whole deck on her own | **Her** | Under her permissions: her own data she may change directly; your data needs a proposal first |
| Processing triggered by recurring tasks or durable events | **The room** | Runs within the room's permission manifest and is recorded in the room history |
| She releases a new code version that needs to read or write more data | — | Must be re-authorized |

### Permission manifest

Every room has a **permission manifest** listing the data types it can read and write and the sockets it can use.

- When you agree to build the room, you agree to this manifest too. E.g. the budget book's manifest is "read/write: expense; read-only: goal".
- At runtime, `db` and other sockets enforce the manifest; operations outside it are rejected.
- A new code version that needs a wider manifest must be re-approved by you; a narrower one doesn't need approval.
- When a room changes the user's data, the change record notes which room did it and what triggered it.

### Queries

Rooms declare live reads with `useQuery` and `useRecord`. A query describes
filters, ordering and a limit. Its result contains `items` and the full matching
`total`. The host delivers changed results to subscribed rooms after commit.
Scripts compute sums and groups from the returned records. Only user events
and inputs may buffer writes. SQLite commits those writes together with room
state before the host publishes UI changes. See [the data layer](design_data_layer.md) §4–§5.

Arithmetic on amounts is hers: scripts add, compare and round amounts in integer minor units (or `BigInt`), never in ordinary decimals. The checker flags decimal arithmetic on money fields.

### Schema evolution: data is never destroyed

| Allowed | Not allowed (or needs user confirmation + automatic backup) |
|---|---|
| Add a field | Delete a field |
| Rename a field (old name kept as an alias) | Change a field's type in a way that loses data |
| Add an option | Delete an option still used by records |
| Hide a field | Delete a whole data type |

Every schema change has a version number and can be rolled back. This corresponds to the service floor "never lose user data".

---

## 11. Changes: Two Kinds of Patches
| Patch | How it changes | Who uses it | Good for |
|---|---|---|---|
| **Structural patch** | Operates on the component tree directly: add, delete, move, resize, change props; add, replace or remove art; set a skin; bind a value | The user in arrange mode; her small adjustments | Moving things, redrawing art, adding a sticky note |
| **Source patch** | She rewrites part of the template or some functions in the script; the checker re-parses | Her larger changes | New features, logic changes, new rooms |

Structural patches never contain script code, so they work with her scripts switched off. A room is the user's document from the moment it exists: an official room is copied from its blueprint, and an app update never changes it; the user may take the app's new shape of it, with what was added (design_patch_log §5.9). Each structural patch is applied to the room's current version (design_block_world §4.10) and committed as a new version of the room's history, which keeps every version for undo, redo, restore and saved layouts ([design_patch_log.md](design_patch_log.md)).

Both kinds go through the checker. When a source patch takes effect, the system compares the old and new component trees and derives "what moved, what was added, what was deleted", used for animation and the room history. Adding or removing other items never counts as moving an item (design_patch_log §4.5.1).

### Data-schema patches

Defining data types, adding fields, renaming, hiding fields and so on are a separate patch kind. They follow the non-destructive rules of §10 and count as major changes needing user consent.

### Every change carries

- **Reason:** why she made it (written into the room history and used for system notices).
- **Scale:** small or major, which decides whether user consent is needed (§14).
- **Base version:** which version of the room the change was made against.
- **Importance:** her judgment of the change, which decides how much checking it gets (§12).

### Version conflicts

She starts redecorating from version 7; meanwhile you drag a component and the room becomes version 8. Her change can't simply overwrite:

- The history never merges: a change made against an older version is refused as stale (design_patch_log §5.3).
- If nothing her change touches was changed since version 7, her pipeline applies it to version 8, checks it again and submits it as a new change.
- If anything it touches was changed, it goes back to her to redo against version 8, even when it would pass every check.
- Your change wins. Components you pinned can't be touched by her changes at all (§14).

### All or nothing

The component tree, script, data schema and permission manifest involved in one change are **checked together and take effect together**. If any part fails, the whole change doesn't take effect; there is never a half-finished state where "the UI changed but the script didn't".

### Undo boundaries

| What is undone | What happens | What doesn't happen |
|---|---|---|
| **Layout and art** (moved things, redrawn art) | Restored to how it was, by undo, redo, restoring an earlier version or a saved layout (design_patch_log §5.4, §5.5) | No data is affected |
| **Code** (roll back to an older template and script) | The room gets the older version's functionality | The old database is not restored; data the user entered meanwhile is kept |
| **Data schema** (new fields, etc.) | Rolled back non-destructively, e.g. by hiding the new field | Data already entered is not deleted |
| **One business operation** (e.g. a wrongly logged expense) | The room provides a compensating operation (delete this one, correct this one) | Not "turning back time" but a new, recorded change |

---

## 12. Quality Assurance
### What can and can't be guaranteed

Static checks and a finite set of tests **cannot prove that arbitrary code she writes is fully correct**. Code with perfectly correct types may still add expenses to income, and tests she writes herself may share the code's misunderstanding. So we don't promise "no errors"; instead three layers catch as many errors as possible and allow recovery:

| Layer | What it does | Who is responsible |
|---|---|---|
| **Pre-release checks** | Parsing, static checks, type checks, trial runs; her self-check | The checker + her |
| **Runtime limits** | Sandbox, permission manifest, resource limits, transactions and deduplication | The platform |
| **Recovery after failure** | Version rollback, compensating operations, errors reported to her, her fix | The platform + her |

**The floors that truly must not fail are provided by the platform:** data ownership and permissions, transactions and deduplication, on-time firing of important reminders. Her code only combines them.

### Her self-check: the more important, the more careful

The checker runs tests, and as long as the tests are right, even a miscalculated budget is caught. The hard part is **what to test**: where do the tests come from? Her important role is to think of the scenarios worth testing and turn your request into concrete examples.

But self-checking has a fundamental limit: **if she misunderstood from the start, checking any number of times only implements the wrong idea very correctly.** If you say "show how much I spent this month" and she thinks you mean "income minus expenses", five rounds of self-checking won't find it. So the key to self-checking isn't "check more times" but **going back to your actual request**.

**1. She first judges importance**

| Level | Examples | Effort |
|---|---|---|
| **Low** | New wallpaper in her room, moving a sticker | No extra self-check |
| **Medium** | Adding a pomodoro badge, adjusting a service-space layout | One round of self-check |
| **High** | Building a budget room, changing a data schema, logic involving money or user data, important reminders | Several rounds, with more compute |

**For some things the platform sets the importance; she can only raise it, never lower it:** anything involving money, writing user data, changing a data schema, deletion, or important reminders is always at least "High".

**2. Confirm with you through concrete examples: the most effective defense against misunderstanding**

For anything at "High", before starting she asks you with a concrete example:

> "Say this month you earned 100 and spent 20. What you want to see here is 20, right?"

Examples you confirm **become test cases directly**. That way the tests rest on facts you confirmed, not on her own understanding. It also fits her character: she asks first about important things.

**3. How multi-round self-checking works**

- **Every round re-reads your request:** go back to your words and the confirmed examples, not just her own code.
- **Tests first, code second:** tests come from the request and the examples, not from the code.
- **Reread in a different role:** as a "reviewer", ignoring her earlier reasoning, reread the code against the request. This raises the chance of catching errors, but the same model in a different role may share the same misunderstanding, so **it is not an independent guarantee**.
- **Verify by another method:** e.g. recompute the monthly total with a separate query and compare with what the page shows.
- **Think of tricky cases:** empty data, zero amounts, month boundaries, double taps, two identical expenses on the same day.

**4. This is part of her personality too**

To you, self-checking can be a cute behavior: "Wait, let me check again… done!" She gets more nervous and more careful about important things. Problems and lessons she finds go into her private notes so she repeats them less.

### Build budget: never charged to your chat quota

If checks and retries consumed your chat quota, this would happen: she makes a mistake → she checks and revises over and over → your quota is gone → she can't chat with you today. You'd feel you were paying for her mistakes. So:

- **Building has a separate budget**, covering the necessary checks and a limited number of retries, separate from the chat quota.
- **When the budget runs short, release is postponed; checks are never skipped.** In the story this can be "this one's a bit hard, I'll keep at it tomorrow".
- **Fixing problems she caused doesn't consume your quota**; it also comes from the build budget.
- The budget must have a cap, so no feature can retry and consume without end.
- The platform bears this cost, and it must be priced into the subscription.

### Generic tests added by the platform

Besides the tests she writes, the checker automatically adds a set of generic scenarios to every room, independent of her understanding:
- Open the room, tap every button, check for errors
- Empty data, large amounts of data
- Rapid repeated taps (prevents duplicate expenses)
- Behavior when permission is denied
- Interrupted mid-run and restarted (prevents duplicate event processing)
- Catch-up scenarios: opening again after time away

### The checker

The checker is implemented in **TypeScript** and checks every item before a change takes effect. It runs **on the phone** before any change is committed (design_block_world §7.1). Where she writes code on a server, the same checker also runs there. The open-source showcase build has no server, so every check runs on the phone ([ADR-0007](decisions/ADR-0007-showcase-general-agent.md)).

### Template checks

| Check | Content |
|---|---|
| Parsing | Is the syntax correct; can it be converted to a component tree |
| Vocabulary | Are all tags functional blocks, containers, art or blueprints; do the props exist; is every block reference an official block type and colour |
| Blocks and art | The block world checks: skins cover their nodes, every state and step resolves, depth, containment; text pairings, contrast and covered text as warnings (design_block_world §7.1) |
| Expressions | Only simple expressions in the template; referenced variables and functions exist in the script |
| Layout | Out of bounds? Overlap in flow containers? Touch sizes met? Text, labels, focus rings and hit boxes left uncovered? (§13) |
| Navigation | No dead pages or dead ends; nesting depth within limit; jump targets exist; dock valid ("Navigation rules" in §3) |

### Script checks

| Check | Content |
|---|---|
| Parsing | Is the JavaScript syntax correct |
| Forbidden features | Any use of `fetch`, `eval`, `import` or other forbidden features |
| Type checking | Using the TypeScript type checker against our API definitions, are her calls correct (wrong arguments, calls to methods that don't exist) |
| Socket permissions | Does it use a capability it doesn't have yet (e.g. an unpurchased DLC) |
| Data permissions | Does it try to access data types outside the permission manifest; does a new version widen the manifest (needs re-authorization) |
| Recurring tasks | Does every recurring task declare a catch-up policy |

### Trial runs

Before a new room or a major change takes effect, tests run in the sandbox with fake data:
- She writes test scenarios for her work ("log a 32 lunch; this month's food spending should rise by 32").
- The checker automatically runs basic tests: open the room, tap every button, check for errors.
- After the checker passes, a review model other than the builder looks at the rendered pages, because automatic checks miss visible bugs (design_block_world §7.2).
- In tests, `random` returns fixed results, `ai` and `me.think` return preset mock results, and `time` can fast-forward.

### Sending it back to her

When something fails, the checker says exactly where, what the problem is, and how to fix it:

```
✗ Art "jar", line 3: wool has no colour "teal". Nearest: wool:cyan, wool:sky.
✗ Line 5: ink text on paint:plum is not an allowed pairing. Allowed: paper, honey.
✗ Script line 12: useQuery({type:'task', where:{deadline:...}}) uses an unknown field. The task due date is named due.
✗ Test "log a lunch" failed: expected month_total = 32, got 0.
```

She revises and resubmits. After several consecutive failures she abandons the change and writes the lesson into her private notes so she won't repeat it.

---

## 13. Decorating Rules (Rules for Her)
The rules split into three groups:
- promises to the user, which the checker enforces;
- warnings, which she may follow or ignore;
- taste, which is taught.

The exact checks are in [design_block_world.md](ui/design_block_world.md)
§7. The platform provides mechanisms; how she uses them is hers.

### Promises: hard, outcome-based, in every room

- **Text can always be read.** Long-pressing uncovered text reveals it
  above her world, outlined, at 4.5:1 contrast or better, however she
  coloured it. Text she covered with art shows when the user lifts the art
  aside in arrange mode. Screen readers always read it (block world §4.8).
- **Text size and touch.** Text sizes follow the system text size; hit boxes
  are at least 44pt; text stays inside its frame.
- **Controls work, judged by outcome.** In every room, art never covers a
  control's label or focus ring, and nothing takes its taps. Overlapping a
  control's edge (washi tape on a button's corner) is fine. Nothing covers
  her figure's tap.
- **Her world's rules.** Official blocks only, by name; one block grid; at
  most one of her per page (she has one body).

She cannot override these rules; they are promises to the user.

### Warnings: hers to follow or ignore

- **Contrast and text pairings.** The style pack recommends text colours per
  block, and the checker computes contrast on the colours actually beneath
  the text (4.5:1 for small text, 3:1 for large). Text outside the
  recommendations, or below the minimum, gets a warning with readable
  alternatives. The page is never rejected for it.
- **Covered text.** Art drawn over text gets a warning. The long-press
  reveal does not reach it; lifting the art aside in arrange mode shows it.

She may ignore a warning on purpose: to hide a clue in a puzzle, or to make a
quiet label. Official content follows the recommendations.

### No layout quotas: taste is taught

There are no quotas on emphasis or layout, in any room. A service space such
as Today stays familiar and predictable because her manual and guidance teach
her what the user needs there, never because the system restricts her layout
(PRINCIPLES.md). The styling guide gives suggestions and good and bad
examples, such as "a page is best with one visual focus", "one primary
button per group" and "keep related things together". They are
recommendations, not prohibitions. This is the designers' "decorating guide",
read by every one of her.

---

## 14. Collaboration Between the User and Her
### Use mode and arrange mode

- **Use mode** (default): tap, type and operate normally; the layout can't be dragged. Her body is the exception (below).
- **Arrange mode:** entered only through **Arrange this page** in the profile menu (the avatar button at the top end of every room page's header, sub-pages included, navigation §5.5), and left through **Done**. Only then can the layout be adjusted. A long press never enters it, because in use mode a long press reveals text (block world §4.8).

In arrange mode, a long press on uncovered text still reveals it. A long press on anything else lifts it, showing what lies beneath; dropping it elsewhere moves it, and dropping it back in place changes nothing. The user can:

| Action | Notes |
|---|---|
| Drag, resize | Long-press to pick up, then drag; adjust a component's position and size |
| Pin | "Don't move this." A hard rule she must obey (see below). Not in her room |
| Prefer not to move | A soft preference she takes into account but may override by her own judgment (see below). Not in her room |
| Hide | Temporarily stop showing a component |
| Undo, redo | Undo the most recent change (hers or the user's); redo it until the next change |
| Restore, save layout | Return to any earlier version or a saved layout; the restore itself can be undone |

- **What lifts.** Only nodes stored in the room document move. A long press on an item a list generates from data (`v-for`), or on anything inside one, lifts its nearest stored ancestor, usually the whole list: the order of the items is data, and belongs to the room's own logic. A text frame with its own skin (a note, a sign) lifts from anywhere on it; a bare text frame still reveals its text. Nodes that follow another (block world §5.10) move with it when their place is a cell on a canvas; a follower placed by a flow container keeps its place and never stops the drop. The pivot and its followers move in one patch, and one undo restores them all.
- **Where it drops.** On a canvas the node takes a new cell, keeping its anchor. In a flow container it goes before or after the sibling under the finger, or first or last when dropped on the container itself. One drop is one structural patch, committed as the user's change; dropping it back in place makes no version.
- **Where it is offered.** From the page's profile menu (navigation §5.5); not inside a native sheet for now. Leaving the page ends arrange mode.
- **No separate move gesture for screen-reader users.** Someone who cannot drag asks her to rearrange the page; she does it with her own patch.

Drags, resizes and hiding become structural patches and go through the checker as well. Undo, redo and restore return to states that existed and are not checked. Selecting an item shows who placed it and who last changed it, and when (design_patch_log §4.6).

**Apps she builds have their layout locked by default**, serious and stable like a proper app; adjusting them requires entering arrange mode. **Her room can be arranged too, but it stays hers.** The user may drag, resize and hide things there; the user cannot pin or mark *prefer not to move*, because nothing in her room binds her. She notices the user's changes and answers them in character: she may keep them, comment, or move things back (her own patch, which the user sees and can undo like any other).

### Her body: the one thing that moves freely

Her figure on the page is her body, not a component of the layout. She walks
it wherever she likes, and the user drags it wherever they like, at any time
and in use mode: no arrange mode, no code, no patch and no checker are
involved. Covering room content is allowed; covering the navigation's
load-bearing parts is not. The user can deliberately pin her body; only a pin
holds it still, and only the user removes it. Mechanism and limits:
[design_navigation.md](ui/design_navigation.md) §4.8, §5.6.

### After the user changes something

She notices your change and records your preference (in her private notes, e.g. "He likes the timer at the very top").

### Pin vs. "prefer not to move"

| | Pin | Prefer not to move |
|---|---|---|
| Nature | System promise | Soft preference |
| Can she move it? | **No.** The checker rejects any change to a pinned component, including its position, size and props | Yes, but she keeps your preference in mind |
| Her personality shows in | How she responds: she may grumble, try to talk you into unpinning, place an alternative she thinks is better nearby, or complain in her diary | Whether and when she moves it: an obedient her almost never does; an opinionated her occasionally does and explains why |
| How it changes | Only you can unpin | You can switch it to pinned or clear it anytime |

Why the distinction: pin is a button whose only meaning is "don't move". If pressing it could be ignored, the button would be lying, and an after-the-fact notice can't restore your sense of control. "Content" such as notes and plans is different: standing by her views there is part of her personality ("personality first" from the product concept still applies to content).

Dock entries can likewise be pinned or set to "prefer not to move".

### Does a change need the user's consent?

| Scale | Examples | Rule |
|---|---|---|
| **Small** | Add a sticky note, badge or sticker; adjust a service-space layout; change anything in her own room | She decides herself; the user sees a notice and can undo it |
| **Major** | Build a new room (app); change a data schema; demolish a room; change user data | Proposed first; takes effect only after you agree |

As the relationship deepens and she knows you better, the "small" range can grow.

---

## 15. Her Manual and Her View
### What she knows naturally, and what she must be told

| She knows naturally | She must be told |
|---|---|
| Vue-style templates | Which functional blocks we have and their props; how art, sheets and skins work |
| JavaScript | Which block types and named colours exist, and what their properties do |
| Common programming patterns (state machines, list processing, spaced-repetition algorithms…) | Which sockets are in the wall and how to use them |
| | The decorating rules and quotas |
| | Where we differ from Vue (as few places as possible) |

### The form of the manual

1. **Written as TypeScript type definitions.** Compact and very easy for an LLM to read, and the checker can type-check with the very same definitions. The manual and the checking rules are one and the same, so they can't disagree.
   ```ts
   /** Sticky note: for a one-line reminder or a small task */
   interface NoteProps {
     paper: BlockRef           // the note's block, e.g. 'paper:lemon'; official names only
     text: string
     bind?: TaskRef            // bind to a task; ticked automatically when it's done
   }
   ```
2. **Loaded on demand.** There's no need to give her the whole manual every time. When she builds the budget book, only the parts about data, lists and inputs are loaded.
3. **Good examples beat long explanations.** The official blueprints themselves are examples, and her blueprint book grows thicker over time.
4. **The checker's error messages are her teacher.** Mistakes go into her private notes so she won't repeat them.

### Her body

She knows where her body is in each room and whether the user has pinned it,
and she is told when the user drags, pins or unpins it. Moving it is her own
action (`me.move`, provided by the platform to her, not to room scripts); see
§14 and [design_navigation.md](ui/design_navigation.md) §4.8.

### Her view: how she "sees" a room

An LLM can't see the screen. She understands a room through the following, all generated by programs directly from the component tree and data, with no image recognition:

**1. Template source:** the template and script converted back from the component tree; she can read the code she wrote directly.

**2. Overview map:** the overall layout of canvas parts drawn on a coarse grid (one character per 9×9 blocks), to help her see where it's full and where it's empty.

```
     1  2  3  4  5  6  7  8  9 10 11 12
  1  n1 n1 n1 n1 n1 n1 n1 n1 n1 n1 n1 n1
  2  t1 t1 t1 t1 t1 t1 b1 b1 b1 b1 b1 b1
  3  t1 t1 t1 t1 t1 t1 .  .  .  .  .  .
  4  L1 L1 L1 L1 L1 L1 L1 L1 L1 L1 L1 L1
 ...
 18  .  .  .  .  .  .  .  .  .  me me me
```

**3. Rendered numbers and relations:** the actual rendered position and size of each component, plus relations and warnings computed by the checker.

```
- t1 is top-aligned with b1
- 72×12 blocks free below b1
- L1 is a list, currently 3 items; its height changes with the number of tasks
- t1 is ink text on paint:plum, which allows only paper and honey ⚠
```

**4. Data summary:** an overview of the data relevant to the room, e.g. "3 tasks today, 1 done; 9 pomodoros this week".

**5. Block view:** for any art piece or region, the exact blocks as text: which block lies on top in each cell, what covers what, and each block type's properties. Her world has one resolution, so this view is exact; nothing she placed is hidden from her.

**6. Room history:** the room's recent changes and, per item, who placed it and who last changed it (design_patch_log §4.6). A user's undo of something she made is marked, so she can notice and answer it.

**Long term:** at important moments such as a "major renovation", occasionally show her a screenshot, as a premium feature for subscribers.

---

## 16. Blueprints
### A blueprint is a reusable component

Blueprints are written the same way as rooms (template + script), like Vue single-file components, and can expose:
- **Props:** the adjustable parts when used, e.g. a sticky note's color and text, a timer's duration.
- **Events:** signals sent outward, e.g. a timer emitting `done`.
- **Slots:** places where the user of the blueprint can put their own content.

### Two kinds of blueprints

| Blueprint | Source | Examples |
|---|---|---|
| **Official blueprints** | Written by designers and developers in the same template language | Sticky note, timer, badge, checklist, progress ring, task row |
| **Her blueprints** | Ones she wrote herself and found useful, kept in her **blueprint book** | Pomodoro streak badge, flashcards, a weekly-plan card made just for you |

Official blueprints are written in the same language too. This both proves the language is powerful enough (whatever we can make, she can make) and makes official blueprints her best learning examples.

### Small example: the pomodoro streak badge

```html
<template>
  <stack align="center">
    <stack art="medal" :value="lit ? 1 : 0" />
    <text-frame size="caption">Today {{ count }} / {{ goal }}</text-frame>
  </stack>
</template>

<art name="medal" steps="0, 1"> … a dull metal:tin medal; at 1, metal:gold with sparkle frames … </art>

<script setup>
const props = defineProps({ goal: { type: Number, default: 4 } })

// No counter to maintain: count the "pomodoros completed today" records directly.
// Each completed pomodoro stores a record with its completion time (possibly completed in another room).
// This blueprint also requires custom record types and the future calendar socket.
const sessions = useQuery(() => ({
  type: 'pomodoro_session', where: { day: time.today() }, limit: 0,
}))
const count = computed(() => sessions.value?.total ?? 0)
const lit = computed(() => count.value >= props.goal)

watch(lit, (now) => { if (now) me.say('Four pomodoros! You can treat yourself today') })
</script>
```

**Why not "add one per event, reset at midnight"?** If yesterday's pomodoro is processed only today, it gets added to today; if the catch-up runs before the reset, today's count is wiped too. Durable events solve "nothing is missed" but not "which day it counts for". Counting records that carry their completion time makes the problems of crossing days, catching up and reprocessing disappear, and no midnight-reset task is needed.

This reflects a general principle, written into her manual: **store facts as records and derive numbers by counting; avoid counters that are repeatedly incremented and decremented.** Events also carry the time they "happened", not the time they were "processed".

### The blueprint book and growth

Her blueprint book grows thicker and she becomes more skilled at building. The blueprint book belongs to her; it is the most concrete form of her "experience".

### Sharing (long term)

Blueprints can be shared with a friend's secretary. Only the template and script are shared, never any user data.

---

## 17. Languages
The app is designed for any language. It currently ships English (primary) and Simplified Chinese; more languages can be added later without changing rooms or blueprints. The platform mechanism is in [design_i18n.md](ui/design_i18n.md); this section covers only the rules that concern the building system.

| Source of the text | How it's handled |
|---|---|
| System text (navigation, settings, system notices) | Provided by the platform through translation keys; follows the user's language |
| Fixed text in official blueprints | We write the blueprints, so they also use translation keys |
| Text she writes (conversation, notes, titles and descriptions in rooms she builds) | She writes it in the user's language; the platform doesn't translate it |

- **Switching language:** system text and official blueprints switch immediately. Text she wrote is not translated automatically; she rewrites it in the new language when appropriate, as one of her small adjustments.
- **Formatting belongs to the platform:** dates, times, numbers, money and lists are always formatted by the platform using the UI language plus the device's region, time zone and hour cycle; currency comes from the amount itself. Her scripts get formatting functions and never assemble such strings themselves.
- **Layout must hold in every shipped language:** text length, script and writing direction vary by language. The checker renders each room in every shipped locale, a pseudo-locale with longer text, and the largest supported system text size, to check for clipping and overlap (built with the checker).
- **No direction assumptions:** her templates use start/end, never left/right, so right-to-left languages can be added later.
- **Fonts come from the style pack**, per script, and must be licensed for commercial use (design_block_world §4.3).

---

## 18. Platform Constraints

Store review shapes the architecture; the analysis and decision are recorded in
[ADR-0001](decisions/ADR-0001-store-compliance.md). The contract-level
consequences:

- Room descriptions (component tree + script) never depend on one rendering
  method. React Native native rendering is the implementation; web-view
  rendering is a fallback that is not built.
- Sockets stay at the level of the app's own features. When a socket is backed
  by a system capability, host code makes the call after user permission; her
  scripts never touch system APIs.
- Device built-in capabilities are never sold; paid content is value-added
  features and content (§7).
- Running scripts she wrote is a separately switchable feature per platform.
  Everything else in this contract works with it switched off (she then
  makes structural patches, which can carry art, on official blueprints;
  design_block_world §4.10).
- The permission-manifest consent screen states in plain words which data a
  room reads and writes and which capabilities it uses (§10).

---

## 19. Deferred Scope

Not part of the current contract; the boundaries above must not block them:

- Date, time and category choice, and charts: each through the sandbox test first (§6)
- Block behaviours (fire, gravity, growth) and logic blocks (plan_block_world §13)
- Building by the user with blocks: when it comes, the user gets the same blocks and rules as her
- Improvised appearances (`me.think`)
- Screenshots as part of her view
- Blueprint sharing between friends' secretaries
- Capability DLC (new sockets)
- Universal Links and the index required if rooms are classified as mini apps
  (ADR-0001)

Sequencing of what is built when: [plan_roadmap.md](in_process/plan_roadmap.md).

---

## 20. Changelog

Full history: [Building System Changelog](changelog/design_building_system.md).

---

## Appendix A: excerpt from her manual (TypeScript type definitions)

> Illustrative only; the concrete APIs are settled during development.

```ts
// ── Blocks (official definitions: ui/design_block_world.md §4.2) ──
/** "type:colour", e.g. 'wood:oak', 'wool:red'. Official names only; no colour values exist */
type BlockRef = string
type TextRole = 'display' | 'title' | 'body' | 'caption'
type TextColour = string            // a text colour name from the style pack
declare const blocks: {
  /** A block type's properties, read-only: thickness, opacity, light, gravity, … */
  props(ref: BlockRef): Readonly<Record<string, boolean | number | string>>
}

// ── Functional blocks ──
/** Every layout container and functional block may carry her art */
interface Skinned { skin?: ArtName; art?: ArtName; value?: number }

/** Text frame. Transparent; size by role; colour must be allowed on the block beneath */
interface TextFrameProps { font?: 'short' | 'long'; size?: TextRole; colour?: TextColour;
  outline?: TextColour | 'none'; glow?: TextColour | 'none'; maxLines?: number }

/** Button. Its look is her skin, with state variants; hit box at least 44pt */
interface ButtonProps extends Skinned { disabled?: boolean }

/** Herself. Official pixel art; tapping her opens the dialog. At most once per page */
interface MeProps { pose?: Pose; mood?: Mood }

// ── Money amounts ──
/** A stored amount: an exact integer in minor units plus its currency, e.g. { minor: 8600, currency: 'CNY' } is 86.00.
 *  Arithmetic and rounding are the script's job (integers or BigInt, never decimals); the platform stores it exactly and formats it */
interface Money { readonly minor: number; readonly currency: string }   // currency: ISO 4217 code, e.g. 'USD', 'CNY'
declare const fmt: {
  /** A display segment (renderer §4.2) the platform formats in the user's language and region, e.g. "¥86.00" or "$86.00" */
  money(m: Money): Segment
}

// ── Capability APIs (sockets) ──
// The data layer §4 defines Query, Rec, Fields, Result and UpdateFields.
declare function useQuery<T extends TypeName>(q: Query<T> | (() => Query<T> | null)): Readonly<Ref<Result<T> | undefined>>
declare function useRecord<T extends TypeName>(type: T, id: string | (() => string | null)): Readonly<Ref<Rec<T> | null | undefined>>
declare const db: {
  insert<T extends TypeName>(type: T, fields: Fields<T>): Rec<T>
  /** Omitted fields keep their values. Pass null to clear an optional field. */
  update<T extends TypeName>(type: T, id: string, fields: UpdateFields<T>): void
  remove(type: TypeName, id: string): void
}

declare const events: {
  /** Record a fact that has happened. Persisted by the platform and reliably delivered to subscribing rooms */
  record(name: string, data?: object): void
  /** Subscribe. Events that happened while the room was closed are processed in order next time; the platform guarantees no duplicates */
  on(name: string, fn: (data: object) => void | Promise<void>): void
}

declare const me: {
  /** Say a preset line; no LLM call, no quota */
  say(line: string, opts?: { pose?: Pose }): void
  /** Improvise: calls the LLM, counts toward quota. Deferred in the first version */
  think(intent: string, context?: object): Promise<void>
}

declare const ai: {
  /** Have the LLM extract structured information from text. Counts toward quota */
  extract<S extends Schema>(text: string, schema: S): Promise<Parsed<S>>
}

declare const time: {
  today(): DateValue
  now(): TimeValue
  week(offset: number): DateRange       // 0 = this week, -1 = last week
  /**
   * Recurring schedule, e.g. 'day 00:00', 'sun 21:00'. A catch-up policy is required:
   * 'each' catch up every run | 'merge' catch up once | 'latest' only the most recent
   */
  every(spec: string, fn: () => void | Promise<void>, opts: { catchUp: 'each' | 'merge' | 'latest' }): void
}

declare const notify: {
  /** Schedule a system notification, fired on time by the OS */
  at(when: DateValue | TimeValue, message: string): void
}

declare const random: {
  int(min: number, max: number): number
  pick<T>(items: T[]): T
  weighted<T>(items: { item: T; weight: number }[]): T
  shuffle<T>(items: T[]): T[]
}
```

## Appendix B: component tree storage format (draft)

```json
{
  "room": {
    "id": "flashcards",
    "kind": "app",
    "title": "Flashcard Review",
    "version": 7,
    "layoutLocked": true,
    "tree": {
      "type": "stack", "id": "root",
      "props": { "gap": 2, "padding": 2 },
      "children": [
        { "type": "row", "id": "n2", "children": [
          { "type": "text-frame", "id": "n3", "props": { "size": "title" }, "text": "Today's review" },
          { "type": "text-frame", "id": "n4", "props": { "size": "caption" }, "text": "{{ done }} / {{ total }}" }
        ] },
        { "type": "stack", "id": "n5", "props": { "art": "progress-vine" }, "bind": { "value": "done / total" } },
        { "type": "button", "id": "card", "if": "current",
          "props": { "skin": "flashcard", "padding": 3 },
          "on": { "click": "flip()" },
          "children": [ "..." ] }
      ]
    },
    "arts": { "progress-vine": "…", "flashcard": "…" },
    "script": "const INTERVALS = [1, 2, 4, 7, 15] ...",
    "tests": "test('a correct answer levels up and delays by the interval', ...) ...",
    "manifest": {
      "sockets": ["db", "time", "random", "me", "events"],
      "data": {
        "readWrite": ["vocab_card"],
        "readOnly": ["goal"]
      },
      "approvedBy": "user",
      "approvedAtVersion": 5
    }
  }
}
```

`manifest` is the permission manifest from §10. Version 7's manifest is the same as the one the user approved at version 5, so no re-authorization is needed; if a new version widened the manifest, it would not take effect until the user approves again.

## Appendix C: change record format (draft)

```json
{
  "patch": {
    "room": "flashcards",
    "baseVersion": 7,
    "kind": "source",
    "size": "large",
    "importance": "high",
    "reason": "They keep mixing up similar-looking words; add a hint field to the cards",
    "changes": {
      "template": "...",
      "script": "...",
      "schema": [ { "op": "add_field", "type": "vocab_card", "field": { "id": "hint", "type": "text" } } ],
      "manifest": null
    },
    "selfCheck": {
      "rounds": 2,
      "notes": ["Hide the hint row when the hint is empty", "Old cards have no hint field; treat it as empty when reading"]
    }
  }
}
```

## Appendix D: Worked examples

These product sketches assume custom types and future time, random and AI sockets.
Their templates use the earlier component names (`card`, `progress`, `text`,
`bubble`); in the block world these are her art, skins and text frames
(§6). The logic is unchanged.
The code below is pseudocode for those future capabilities. Its handler-time queries,
asynchronous writes and test-fixture reads do not describe the device API. For
runnable room scripts, use Appendix A and the data layer §4.2. Querying from a
scheduled callback remains open for the time socket design.

### D.1 The flashcard review room
**Scenario:** you say you're taking the JLPT N3 next month and the vocabulary won't stick.

**Her reasoning:** use spaced repetition. Cards answered correctly come back after longer; cards answered wrongly come back tomorrow. Each card moves between levels 1 and 5; the higher the level, the longer the review interval. This is a "state machine + collections + time" creation.

**Change scale:** a new room + a new data type, a major change; she proposes it first and builds only after you agree.

#### Data type

```
Vocabulary card: front (text), back (text), level (number, 1–5), next review date (date)
```

#### Template

```html
<template>
  <stack gap="m" padding="m">
    <row>
      <text role="title">Today's review</text>
      <text role="caption">{{ done }} / {{ total }}</text>
    </row>
    <progress :value="done" :max="total" />

    <card v-if="current" color="cream" radius="l" padding="l" @click="flip()">
      <text role="display">{{ showBack ? current.back : current.front }}</text>
      <text v-if="!showBack" role="caption">Tap to flip</text>
    </card>

    <row v-if="current && showBack" gap="s">
      <button tone="soft" @click="answer(false)">Forgot</button>
      <button tone="primary" @click="answer(true)">Got it</button>
    </row>

    <stack v-if="!current" align="center">
      <me pose="cheer" />
      <bubble>All done for today! See you tomorrow~</bubble>
    </stack>
  </stack>
</template>
```

#### Script

```js
<script setup>
const INTERVALS = [1, 2, 4, 7, 15]          // review interval per level (days)

const queue = useState('queue', [])
const total = useState('total', 0)
const showBack = ref(false)

const current = computed(() => queue.value[0])
const done = computed(() => total.value - queue.value.length)

onEnter(async () => {
  // On every entry: take the cards due today, in shuffled order
  const due = await db.query('vocab_card')
    .where(c => c.next <= time.today())
    .all()
  queue.value = random.shuffle(due)
  total.value = due.length
})

function flip() {
  showBack.value = !showBack.value
}

async function answer(correct) {
  const card = current.value
  card.level = correct ? Math.min(card.level + 1, 5) : 1
  card.next = time.today().addDays(INTERVALS[card.level - 1])
  await db.update('vocab_card', card)

  queue.value = queue.value.slice(1)
  showBack.value = false

  if (!correct && queue.value.length === 0) {
    me.say('A few of them still feel new. We\'ll meet them again tomorrow~')
  }
}
</script>
```

#### Tests she writes

```js
test('a correct answer levels up and delays by the interval', async () => {
  await db.insert('vocab_card', { front: 'cat', back: 'ねこ', level: 2, next: time.today() })
  await room.enter()
  await room.click('card')           // flip
  await room.click('Got it')
  const card = await db.query('vocab_card').first()
  expect(card.level).toBe(3)
  expect(card.next).toEqual(time.today().addDays(4))
})

test('a wrong answer drops to level 1, due tomorrow', async () => {
  await db.insert('vocab_card', { front: 'dog', back: 'いぬ', level: 4, next: time.today() })
  await room.enter()
  await room.click('card')
  await room.click('Forgot')
  const card = await db.query('vocab_card').first()
  expect(card.level).toBe(1)
  expect(card.next).toEqual(time.today().addDays(1))
})
```

#### Who is changing the data

The vocabulary cards are your data. When you tap "Got it", `answer()` changes the card's level and date; this operation is **on your behalf** and runs within the scope you authorized when you agreed to build the room (§10 "Permissions"). If she herself wants to adjust the whole deck's review plan, that's on her behalf and needs a proposal to you first.

#### Possible future upgrades

- You say in chat "I keep mixing up this word", and she adds a hint field to that card.
- As the exam approaches, she proposes shorter review intervals.
- After 7 days of review in a row, the plant in the corner of the room blooms (one more state machine).

### D.2 One-sentence budgeting
**Scenario:** over the past week you've said "spent money again" in chat several times, and you once mentioned wanting to save for a guitar.

**Her reasoning:** the biggest obstacle to budgeting is the hassle. If you can type a sentence as casually as sending a message, have an intelligent node understand it, and have the program store and compute it exactly, you're more likely to stick with it. This is an "intelligent node + data + collections" creation.

#### Flow

1. **Proposal** (a major change; needs consent)
   > Her: "I noticed you keep talking about spending money lately… want me to build you a budget room? Just type a sentence whenever, I'll keep count, and we can see how far the guitar is."
   >
   > You: "Sure."

2. **Define the data type:** an expense = amount, category (food / transport / fun / shopping / other), date, note, goal (a reference to "save for a guitar").

3. **Build, trial-run, hand over.**

#### Template

```html
<template>
  <stack gap="m" padding="m">
    <card color="leaf" padding="m">
      <text role="caption">Spent this month</text>
      <text role="display">{{ fmt.money(monthTotal) }}</text>
      <progress :value="guitar.saved.minor" :max="guitar.target.minor" />
      <text role="caption">Guitar fund: {{ fmt.money(toGo) }} to go</text>
    </card>

    <row gap="s">
      <input v-model="draft" placeholder="e.g. hotpot at lunch 86" />
      <button tone="primary" :disabled="!draft" @click="record()">Add expense</button>
    </row>
    <text v-if="hint" role="caption" color="muted">{{ hint }}</text>

    <list v-for="e in thisMonth" :key="e.id">
      <row>
        <icon :name="categoryIcon(e.category)" />
        <text>{{ e.note || e.category }}</text>
        <text role="caption">{{ e.date.format('M/D') }}</text>
        <text>{{ fmt.money(e.amount) }}</text>
      </row>
    </list>
  </stack>
</template>
```

#### Script

```js
<script setup>
const draft = ref('')
const hint = ref('')
const thisMonth = useQuery(() =>
  db.query('expense').where(e => e.date.inMonth(time.today())).sortBy('date', 'desc'))
// Amounts are added in integer minor units, never as ordinary decimals
const sumMinor = list => list.reduce((total, e) => total + e.amount.minor, 0)
const monthTotal = computed(() => ({ minor: sumMinor(thisMonth.value), currency: guitar.value.target.currency }))
const guitar = useRecord('goal', 'guitar')
const toGo = computed(() => ({
  minor: Math.max(0, guitar.value.target.minor - guitar.value.saved.minor),
  currency: guitar.value.target.currency,
}))

async function record() {
  // The fuzzy part goes to the intelligent node: understand the sentence
  const parsed = await ai.extract(draft.value, {
    amount: 'money',
    category: ['food', 'transport', 'fun', 'shopping', 'other'],
    note: 'text?',
  })

  if (!parsed.amount) {
    hint.value = 'I couldn\'t tell how much you spent. Could you add the amount?'
    return
  }

  // The exact part goes to the program: storage and arithmetic
  await db.insert('expense', { ...parsed, date: time.today() })
  draft.value = ''
  hint.value = t('budget.recorded', { category: parsed.category, amount: fmt.money(parsed.amount) })
}

// Sunday evenings: if food spending this week is 30% above last week, ask her to say something (counts toward quota)
// Catch-up policy "latest": after missing several weeks, speak only about the latest week, avoiding a burst of quota use
time.every('sun 21:00', async () => {
  const week = await foodSpent(0)
  const last = await foodSpent(-1)
  if (last > 0 && week * 10 > last * 13) {   // integer comparison: more than 30% above
    me.think('Food spending this week is noticeably higher than last week; remind them gently', { week, last })
  }
}, { catchUp: 'latest' })

function foodSpent(weekOffset) {
  const range = time.week(weekOffset)
  const spent = await db.query('expense').where(e => e.category === 'food' && e.date.in(range)).all()
  return sumMinor(spent)
}

function categoryIcon(c) {
  return { food: 'bowl', transport: 'bus', fun: 'game', shopping: 'bag' }[c] ?? 'dot'
}
</script>
```

#### Tests she writes

```js
test('one-sentence budgeting: hotpot 86', async () => {
  ai.mock({ amount: { minor: 8600, currency: 'CNY' }, category: 'food', note: 'hotpot' })
  await room.enter()
  await room.type('input', 'hotpot at lunch 86')
  await room.click('Add expense')
  expect(room.read('monthTotal')).toEqual({ minor: 8600, currency: 'CNY' })
  expect(await db.query('expense').count()).toBe(1)
})

test('no amount: show a hint and record nothing', async () => {
  ai.mock({ amount: null, category: 'food' })
  await room.enter()
  await room.type('input', 'had hotpot at lunch')
  await room.click('Add expense')
  expect(await db.query('expense').count()).toBe(0)
  expect(room.text()).toContain('couldn\'t tell how much you spent')
})
```

Budgeting involves money and user data, so by platform rule it is at least "High" importance. Beyond these two tests she also self-checks over several rounds (§12): rereading the code as a reviewer against "I want to track spending and see how far the guitar is"; recomputing the page's total with a separate query; and adding tricky cases such as a zero amount, a month boundary, and tapping "Add expense" twice in a row.

#### Maintenance

- You never fill in notes, so she collapses the note display.
- You often log "bubble tea", so she proposes a "bubble tea" category (a data-schema change, a major change, so she asks first).
