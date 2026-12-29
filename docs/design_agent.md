# General Agent (Her Brain in the Showcase Build)

> **Scope:** The on-device agent that is her brain in the open-source showcase build. It covers: the `Mind` interface the app talks to; the turn loop; the provider-neutral model interface and its adapters (OpenAI, Anthropic, Gemini, OpenAI-compatible; the user's own key); the context she is given each turn; her tools and the consent flow; compaction; the session log; the pictures the user sends, her stickers and the user's own; her memory files and their two-phase consolidation; the demo mode; the turn trace; and the crisis floor.
> **Version:** 0.14.0
> **Status:** Current (the non-OpenAI adapters are fixture-tested only, §4.3.2)
> **Prerequisite:** [ADR-0007](decisions/ADR-0007-showcase-general-agent.md); [SPEC.md](SPEC.md) §5, §7, §8, §11; [design_building_system.md](design_building_system.md) §11, §12, §15; [design_patch_log.md](design_patch_log.md) §4.4, §4.6; [design_data_layer.md](design_data_layer.md) §4.1, §5.8; [design_navigation.md](ui/design_navigation.md) §4.7, §4.8; [PRINCIPLES.md](PRINCIPLES.md) §1, §2
> **Location:** `docs/design_agent.md`
> **Code:** `app/src/agent/**`, `app/src/shell/modelSettings.tsx`, `app/src/demo/**`, `app/src/profile/**`

The binding that replaces the placeholder reply in the interim conversation
store (design_navigation §4.7) belongs to this doc.

---

## 0. Design Intent

The real mind is closed and comes later (ADR-0007). The showcase needs her
alive now, so this agent **transplants a production coding agent, Codex CLI,
into a domain that is not code**. Her "codebase" is her home: rooms built
from blocks, the user's records, her notes. Codex's pieces map onto it like
this:

- `apply_patch` becomes a structural patch through room history;
- the shell sandbox becomes the checker and the isolated engine;
- `AGENTS.md` becomes her persona and manual;
- skills become manual chapters loaded on demand;
- the memory pipeline becomes her diary and what she knows about the user.

Two rules shape everything else:

1. **She is thin, not fake.** She has a persona, a voice, notes and a
   diary. Nothing here imitates the mind's internals: no emotion model, no
   beliefs, no layer 4. Everything she keeps is external memory, readable on
   the device.
2. **The `Mind` interface is the durable part.** The app sees only `Mind`
   (§4.1). This agent is one implementation of it, and the closed mind will
   be another.

## 1. Overview

```
 App (shell, dialog, rooms, records, body)
        │  Perception                     ▲  MindEvent
        ▼                                 │
 ┌─────────────────────── Mind (§4.1) ───────────────────────┐
 │ Turn runner — one turn at a time (§5.2)                   │
 │   ├─ Context builder: prefix layers + history + moment     │
 │   ├─ Model interface → adapter per provider (§4.3)        │
 │   └─ Tool router → room / records / memory / chat search /  │
 │                    manual / body tools (§4.5)              │
 │ Session log, append-only JSONL (§4.7)                      │
 │ Compaction (§5.4)       Memory pipeline (§5.6)             │
 │ Her wakes, time and trigger, within limits (§4.11)         │
 │ Crisis floor — independent of the runner (§5.8)            │
 └────────────────────────────────────────────────────────────┘
        │ only via public interfaces
        ▼
 RoomHistory (patch_log §4.4, §4.6) · data layer (§4.1) · HerBody (navigation §4.8)
```

How Codex's parts map here (upstream: `openai/codex` at commit `065e18b`,
`codex-rs/`):

| Codex | Here | How |
|---|---|---|
| Op submissions in, EventMsg stream out | `Mind.perceive` → `MindEvent` stream | Ported |
| `core/src/session/turn.rs` `run_turn` (sample; run any tool calls; sample again) | Turn runner §5.2 | Ported |
| `core/src/client.rs` `build_responses_request`: stateless (`store: false`), streams, includes `reasoning.encrypted_content`, sends a stable `prompt_cache_key` | The `openai-responses` adapter §4.3 | Ported; the other adapters follow the same stateless shape |
| `context_manager/normalize.rs`: every call gets an output; orphan outputs are removed | Invariant §6.3 | Ported |
| `tools/parallel.rs` `failure_response`: tool errors go back to the model | Invariant §6.4 | Ported |
| `compact.rs` + `prompts/templates/compact`: summary plus recent user messages replace history | Compaction §5.4 | Adapted: first-person framing (§6.8) |
| `agents_md.rs` layered instructions; `skills` named by a one-line description, body read when used | Prefix layers and the manual §4.4 | Adapted |
| `memories/`: phase 1 extracts per session, phase 2 consolidates into `memory_summary.md`; ranked by use; deleted sources drop their claims | Memory pipeline §5.6 | Adapted: a single model call, not a sub-agent; deleting chat leaves what she remembers |
| `rollout` session JSONL | Session log §4.7 | Adapted |
| Patch and exec approvals | Consent flow §4.6 | Adapted |
| Shell and exec, OS sandboxes, MCP, TUI, cloud tasks, git and worktrees, plugins, realtime voice, multi-agent | — | Dropped |

## 2. Goals and Non-Goals

**Goals**

- She answers in the dialog and Chat in her own voice, in the language the
  user writes in.
- She reads rooms through her view and changes them with structural patches
  that go through room history. That covers placing and adjusting official
  blueprints, and drawing her own art from blocks (`art.put`). Her changes
  can be undone, are animated, and show who made them.
- She can wake herself, on a time or a trigger she sets, within a daily
  limit (§4.11).
- Four hand-tuned characters ship. Each install chooses one (§5.7).
- She reads and writes the user's records (tasks, notes, goals, events).
- She remembers across sessions through her memory files, and looks things
  up instead of making them up (SPEC §7, service floor 4).
- It runs fully on the device with the user's own key for any supported
  provider; only OpenAI is verified (§4.3.2). With no key, a
  demo mode plays a recorded conversation against the real app.
- Every turn can be inspected in the trace view (§4.9).

**Non-goals (showcase build)**

- Billing, quotas, fatigue, store release, accounts, any server.
- Running a model in the background. While the app is closed she can only
  leave a notification she wrote in advance (§4.11).
- The mind's mechanisms: emotion, beliefs, subconscious, personality
  parameters, layer 4.
- Live verification of providers other than OpenAI.

## 3. Boundary and Ownership

**This doc owns** the `Mind` implementation, the turn runner, the model
client and model routing, context assembly, the tool definitions and their
adapters, consent requests, her wakes and their limits, the session log, the pictures and stickers of the chat, the chat index, the memory files and
pipeline, key storage, the demo mode, the trace view and the crisis floor.

**It does not own:**

- room history and its change rules (design_patch_log);
- the checker and its size classifier (building system §12);
- records and their schemas (design_data_layer);
- her body (design_navigation §4.8);
- the dialog and Chat UI. These keep the `Conversation` interface of
  design_navigation §4.7, which this agent drives.

Tools call those modules' public interfaces and nothing else. The agent never
writes another module's storage.

## 4. Interfaces and Data Shapes

### 4.1 The Mind interface

```ts
interface Mind {
  /** Queue a perception. Events for the turn it joins or starts are streamed to subscribers. */
  perceive(p: Perception): void
  subscribe(listener: (e: MindEvent) => void): () => void
  /** Abort the running turn at the next safe point (§5.3). */
  interrupt(): void
  status(): MindStatus
}

type Perception =
  // these start a turn (§5.2)
  | { kind: 'message'; id: string; text: string; at: string
      context: { room: string; page: string }
      pictures?: PictureRef[]                               // kept before the message is sent (§4.14)
      sticker?: SentSticker                                 // from the user's own stickers, alone (§4.16)
      withdrawn?: Withdrawn[] }                             // her bubbles the user wrote over (below)
  | { kind: 'consent'; request: string; granted: boolean; at: string
      outcome?: string }                                    // the stored call's result, when granted (§4.6)
  | { kind: 'wake'; wake: string; at: string }              // one of her own wakes fired (§4.11)
  // these never start a turn; they wait for the next one (§5.2)
  | { kind: 'app-opened'; at: string }
  | { kind: 'called-over'; at: string }                     // the app moved to another window (§4.13)
  | { kind: 'body'; event: BodyEvent; at: string }          // navigation §4.8
  | { kind: 'room-changed'; room: string; entry: HistoryEntry; at: string }
      // only entries with actor 'user' and affectsHers (patch_log §4.6)
  | { kind: 'room-opened'; room: string; at: string }
  | { kind: 'room-fault'; room: string; version: number; detail: string; at: string }   // her code failed (engine §5.4)
  | { kind: 'record-changed'; type: TypeName; id: string; by: 'user' | 'room'; at: string }

type MindEvent =
  | { kind: 'turn-start'; turn: string }
  | { kind: 'say-delta'; message: string; text: string }   // streaming text of one message
  | { kind: 'say'; message: string; text: string }         // that message, final
  | { kind: 'sticker'; message: string; sticker: Sticker; turn: string }   // a message of its own (§4.15)
  | { kind: 'read'; messages: string[] }                   // the provider accepted a request that carries these for the first time
  | { kind: 'reconnecting'; ms: number }                   // the connection dropped; it is tried again after `ms`
  | { kind: 'working' }                                    // she used a work tool in this turn
  | { kind: 'doing'; text: string }                        // what she says she is busy with (`me.doing`)
  | { kind: 'act'; call: string; tool: string; summary: string; ok: boolean }
  /** She wrote a note, read a memory file or searched the chat; shown in debug mode only (§4.9). */
  | { kind: 'memory'; id: string; act: { op: 'write' | 'read' | 'search'; target: string; text?: string } }
  | { kind: 'consent-request'; request: string; question: string; tool: string; about: Deed }
  | { kind: 'undo-offer'; notice: string; deed: Deed }
  | { kind: 'item-state'; id: string; state: 'open' | 'allowed' | 'declined' | 'undone' | 'expired'
      restore?: boolean }                                  // an open consent or undo item changed
  | { kind: 'model-reasoning'; text: string }               // reasoning summary, for the trace only
  | { kind: 'notice'; level: 'info' | 'warning'; code: NoticeCode }
  | { kind: 'turn-end'; turn: string
      reason: 'done' | 'interrupted' | 'failed' | 'step-cap' | 'budget' }

/** One thing she did or asks to do, as data; the shell words it in the UI language. */
type Deed =
  | { kind: 'room'; room: string; version?: number }        // version: the committed one
  | { kind: 'record'; op: 'create' | 'update' | 'delete'; type: TypeName; id: string; title: string
      changes: { field: string; from?: Json; to?: Json }[] }

/** Bubbles of one `say`, from index `from` on, that were never shown. */
interface Withdrawn { message: string; from: number; text: string }

type MindStatus = 'ready' | 'thinking' | 'needs-key' | 'offline' | 'demo'
type NoticeCode = 'no-key' | 'bad-key' | 'unreachable' | 'provider-busy' | 'rate-limited' | 'budget-reached'
                | 'helpline' | 'reply-failed'
```

- The shell maps `say` to a `Message` with `from: 'her'`. Text split by a
  blank line becomes separate bubbles.
- **She texts like a person.** The shell delivers bubbles one at a time.
  While a bubble is "being typed", her typing indicator shows. The time
  depends on the bubble's length and on the persona's pacing (§5.7), with a
  pause between bubbles. `say-delta` only drives the indicator; live text is
  not shown. Pacing is the shell's job, so the runner never waits for it.
- **The user sees how far a message got** (navigation §4.7). `read` comes when
  the provider accepts the request, not when she answers, so a message can
  stay read and unanswered.
- **She stops when the user writes.** A message sent while bubbles wait in
  the shell's queue withdraws them (navigation §4.7) and carries them as
  `withdrawn`. History stays append-only: her `message` item keeps its
  full text, and the new user item's moment block says which of her words
  were not sent, because the user wrote first. She may say them again, or
  not. The log records a `withdrawn` line, and the read filter (§4.7)
  treats withdrawn bubbles as never said: they are left out of
  `loadEarlier`, the carried-over messages, the chat index and phase 1.
- Passive perceptions (`app-opened`, `called-over`, `body`, `room-changed`,
  `room-opened`, `room-fault`, `record-changed`) are collected. They appear in the next turn's moment
  block as "since we last spoke…" lines, newest last, at most 20; older ones
  are counted, not listed. They also feed her trigger wakes (§4.11).
- `perceive` returns at once. A `message` perception is written durably to
  the session log before anything else happens (§6.9).
- `say` carries its turn, and a failure `notice` names the user message it
  is about (`replyTo`), so the shell can offer Retry.
- **What the shell binding uses besides `Mind`.** This agent also offers
  `start()` (load the open session and resume, §5.1), `messages()` (the
  current session through the read filter, §4.7), `earlier()` (the
  previous session's messages, one session per call, for `loadEarlier`),
  `retry(message)` (answer a kept message again after a failure, with no
  new user item), `composing()` (the user is typing, §5.2) and
  `deleteMessages(ids)` (§4.7).
- Which `room-changed` entries are delivered is the shell's choice. The
  agent receives only the ones that changed something of hers.

### 4.2 History items

History is our own provider-neutral item list, plus metadata. Adapters map
it to each provider's wire format (§4.3.3).

```ts
type Item =
  | { type: 'message'; role: 'user' | 'assistant'; text: string
      pictures?: Picture[]; meta: Meta }                     // the user's (§4.14)
  | { type: 'tool-call'; call: string; name: ToolName; args: string; meta: Meta }
  | { type: 'tool-output'; call: string; ok: boolean; output: string; meta: Meta }
  | { type: 'reasoning'; adapter: AdapterKind; model: string
      opaque: unknown                                         // the provider's reasoning payload, replayed unchanged (§4.3.3)
      summary?: string; meta: Meta }
  | { type: 'summary'; text: string; meta: Meta }            // compaction result (§5.4)

interface Meta {
  turn: string
  at: string                                                // ISO 8601 instant
  source: 'user' | 'her' | 'tool' | 'system'
  perception?: string                                       // id of the perception a user item came from
  message?: string                                          // her `say` id, or the message a carried-over copy repeats
  bubbles?: string[]                                        // ids of the bubbles in the text, when they are not simply 0, 1, 2…
}
```

The prefix layers (§4.4) are not items. They are rebuilt for every request
and never stored in history.

### 4.3 Model interface and adapters

The runner speaks one provider-neutral interface. Each provider's wire format
lives in one adapter. Every request is stateless: it carries the whole input,
as in Codex, and no server-side conversation state is used with any
provider.

#### 4.3.1 The unified interface

```ts
interface ModelRequest {
  model: string
  layers: { constitution: string; persona: string; manual: string; known: string }  // §4.4, slowest first
  history: Item[]                      // §4.2, ending with the new user item
  tools: ToolSpec[]                    // §4.5, JSON Schema
  toolChoice: 'auto' | 'none'
  effort: 'low' | 'medium' | 'high'    // mapped per adapter (§4.3.3)
  cacheKey: string                     // stable per profile
  maxOutputTokens: number
}

type ModelEvent =
  | { kind: 'text-delta'; text: string }
  | { kind: 'message'; text: string }
  | { kind: 'tool-call'; call: string; name: string; args: string }
  | { kind: 'reasoning'; opaque: unknown; summary?: string }
  | { kind: 'usage'; input: number; cachedInput: number; output: number; reasoning: number }
  | { kind: 'done'; stop: 'end' | 'tool-calls' | 'max-tokens' | 'refused' }

interface ModelAdapter {
  kind: AdapterKind
  stream(req: ModelRequest, signal: AbortSignal): AsyncIterable<ModelEvent>
  /** Typed errors: 'auth' | 'rate-limit' | 'overloaded' | 'context-too-long' | 'bad-request' | 'network'. */
}

type AdapterKind = 'openai-responses' | 'anthropic-messages' | 'gemini' | 'openai-chat'
```

The runner, the context builder, the tools, compaction and the memory
pipeline use only these types. No provider field leaks past an adapter.

#### 4.3.2 Providers

| Adapter | Profiles (§4.12) | Status in the showcase |
|---|---|---|
| `openai-responses` | OpenAI; Azure OpenAI | OpenAI is **verified**: tested live with the author's key. Azure OpenAI is unverified |
| `anthropic-messages` | Claude | Format supported; checked against recorded fixtures only |
| `gemini` | Gemini (`streamGenerateContent`) | Format supported; fixtures only |
| `openai-chat` | OpenAI-compatible Chat Completions: DeepSeek, Kimi, Qwen, GLM, OpenRouter, a local model (Ollama, vLLM, LM Studio), and a custom endpoint | Format supported; fixtures only |

The settings label each profile *verified* or *unverified*. An unverified
profile works but shows that label. On the web, a provider that refuses
requests from a browser fails as `network`; the app on a phone is not
affected.

#### 4.3.3 How each adapter maps the interface

| Concern | `openai-responses` | `anthropic-messages` | `gemini` | `openai-chat` |
|---|---|---|---|---|
| Layer 1 | `instructions` | `system` block 1 | `systemInstruction` | `system` message |
| Layers 2–4 | `developer` messages | `system` blocks 2–4 | further `systemInstruction` parts | `system` messages, merged into one unless the model's record takes several |
| Tool call / result | `function_call` / `function_call_output` items | `tool_use` / `tool_result` blocks (`is_error` on a failure); results go in the next `user` message; consecutive same-role turns are merged | `functionCall` / `functionResponse` parts (`output` or `error`); schemas as `parametersJsonSchema` | `tool_calls` / `tool` messages; a picture follows the tool messages in a `user` message |
| Reasoning replay | `reasoning` items with `encrypted_content` (`include`) | `thinking` and `redacted_thinking` blocks, passed back unchanged | thought signatures, passed back on the parts they came with | `reasoning_content` on the next assistant message, where the model's record says so (DeepSeek, Kimi K2, GLM 4.5 and later) |
| Prompt cache | automatic, plus `prompt_cache_key` | `cache_control` breakpoints: after layer 4 and on the last history item | implicit; no explicit cache in the showcase | automatic where the provider has it; nothing to send |
| Effort | `reasoning.effort` | adaptive thinking with summarized display, and `output_config.effort` | `thinkingLevel` (Gemini 3) or `thinkingBudget` (Gemini 2.5), with thought summaries | `reasoning_effort`, where the model's record has effort levels |
| Strict tool schemas | `strict: true` | `strict: true`, per model capability | not sent | per model capability; none by default |
| Parallel calls off | `parallel_tool_calls: false` | `disable_parallel_tool_use` | — | `parallel_tool_calls: false`, per model capability |

Each adapter keeps a small **capability record per model**: reasoning
replay, cache mode, effort levels, strict schemas, the parallel-call flag,
image input, the context window and, for `openai-chat`, whether the model
takes more than one system message. Unknown models get the adapter's
conservative defaults.

- **Gemini's thought signatures.** A signature reaches the history as a
  reasoning item placed just before the call or message it came with; a
  request puts it back on that part. A call Gemini gives no id gets a local
  one, which is never sent back.
- **A call without an id** from an OpenAI-compatible server also gets a
  local one.

#### 4.3.4 Rules that hold for every adapter

- **Pictures.** A user message may hold pictures; each is preceded by a line
  with its id, and one the model does not get is described by her note
  (§4.14). For `openai-chat`, image input is taken from the capability record
  or from a model name that says it sees (such as `-vl`, `vision`, `omni`).
  A tool output may hold a picture besides its text. It stays in
  the history until compaction, so the cached start of the request does not
  change. The session log keeps the text and the picture's size, never its
  bytes. After a restart, and for a model without image input, the text says
  that the picture is no longer here. A picture counts as one token for every
  32 by 32 pixels, times 1.2, in the compaction estimate.
- **Tool arguments are validated locally** against the tool's JSON Schema,
  whether or not the provider enforced it. A failure becomes an `ok: false`
  output (§6.4).
- **Strict schemas.** Where a model takes strict schemas, every property is
  sent as required and the optional ones as nullable. A `null` for an
  optional property means "absent" and is dropped before local validation.
- **Tool names.** Our names are dotted (`room.view`). Providers accept only
  letters, digits, `_` and `-`, so each request maps names to a wire-safe
  form and maps returned calls back exactly.
- **Unknown models** get the adapter's conservative capability record: no
  effort and no reasoning replay, so a model without reasoning is not
  refused.
- **One call at a time.** If a model returns several calls in one response
  anyway, they run one by one in order.
- **Reasoning is replayed only to the same adapter and model** that produced
  it. When the profile or model changes, reasoning items from the old one
  are left out of requests. The log keeps them.
- **Silence is a failure.** A provider has 60 s to accept a request, and may
  then be silent for 120 s, before its first word (accepting included) or
  between two. A model on the user's own computer has 180 s for both, since
  it may have to load first. Past that, the request is aborted and counts as
  a network error.
- **Retries.** Network errors, rate limits and overload are retried up to 6
  times, waiting 1, 2, 4, 8, 15 and 30 s, or what `retry-after` asks for.
  - No try starts more than 90 s after the provider last sent anything. Time
    the app spent in the background does not count. With the limits above, the
    user hears of a failure within a few minutes at most.
  - An answer that breaks halfway starts again, at most 3 times. Only
    `text-delta` events, which nothing keeps, pass through live; the others
    are held until the stream is whole, so a restart repeats nothing.
  - A `retry-after` longer than 60 s, and an exhausted quota, are not
    retried.
  - `auth` is not retried: the status becomes `needs-key`, with a `bad-key`
    notice.
  - `context-too-long` triggers one compaction (§5.4) and one retry.
- **The key** is sent only in the request header. It is read from the key
  store at call time and never placed in a `ModelRequest`. Error text from
  a provider is redacted, including masked key fragments, before it is kept
  or shown.
- **Record and replay.** Every call can be recorded at this interface: the
  `ModelRequest` and its `ModelEvent`s, or its typed error, one JSON line
  per call, after retries. A replay client returns recorded calls in order
  and can fail a test when a live request drifts from the recorded one.
- **Usage.** Every request records usage in the session log (§4.7). Cost
  estimates use a price table per model, editable in settings.
- **Conformance.** Each adapter has fixture tests:
  - a canonical conversation (text, tool calls, a tool failure, reasoning,
    a compaction summary) must produce the expected request JSON;
  - recorded streams must parse into the expected `ModelEvent`s.

  Only `openai-responses` is also tested live.

### 4.4 Context: what she is given each turn

Layers are ordered from the slowest-changing to the fastest, so the provider's
prefix cache covers as much as possible:

| # | Layer | Role | Changes when |
|---|---|---|---|
| 1 | **Constitution**: what she is, her world (rooms, blocks, records), what she can do for people (notebook, planner, reminders, rooms, music) and that she acts on it, how she speaks (plain chat, briefly, no markdown headings, no lectures, disclaimers or narrated app steps), the service floors (SPEC §7), the safety floors (SPEC §8), how to use tools and when to ask | instructions | app update |
| 2 | **Persona**: the character card. Name, sex, temperament, voice, a few example exchanges | developer | the character changes |
| 3 | **Manual index**: one line per manual chapter (building system §15), read with `manual.read` | developer | app update |
| 4 | **What I know**: `memory/summary.md` (§4.8), at most 8 KB | developer | consolidation runs (§5.6) |
| 5 | **History**: items since the session started or since the last compaction | — | every turn, by appending |
| 6 | **This moment**: a short block appended to the new user item. Local time to the second, and weekday; time since her last message; where she is with the user (a room and page, the chat, or another screen); where her body is; the passive perceptions collected since the last turn (§4.1); wakes skipped since then (§4.11); how many self-started turns are left today | user | every turn |

- The moment block stays in history as part of its user item. History is
  never rewritten between compactions, so earlier moment blocks never break
  the cache.
- Room views are not injected. She asks for them with `room.view`, so the
  context grows only when she needs to look.
- The prompt texts live as versioned modules with the agent's code: the
  constitution, the rules every character shares, and one card per
  character. Layer 2 is the shared rules followed by the card. Their
  version ids are written in the session log's meta line (§4.7).
- In debug mode the author's own wording replaces parts of layers 1 and 2
  (§4.9), never the floors. The texts are read once per turn, so a turn never
  changes voice halfway.
- The moment block lists the local time and weekday, the time since her
  last message, where she is with the user, the passive
  perceptions since the last turn, her words that were not sent
  (§4.1), and why her last answer failed, if she has not been told (§5.2). It is marked `[moment]`, and the constitution tells her to treat
  it as what she notices, never as text to quote.
- Several messages queued for one request become one user item each; the
  last one carries the moment block.
- The constitution tells her that plain short words read colder than she
  means them, and that she may soften a line with an emoji, a kaomoji or a
  sticker, now and then and in her character's taste; that several messages in
  a row are one; and that she says she is on it before work that takes a while.
- Layer 4 also names the stickers in her book (§4.15).
- The prompts are written in English. She answers in the user's language
  (SPEC: the design must work for any language).
- The manual's `helping` chapter maps what people ask to what her tools can
  meet: remembering, their planner, reminders, lists, games, a room for the
  evening. A room is a place with a look of its own, built, looked at and
  fixed over a few rounds; a room in use goes in the dock.

### 4.5 Tools

Every tool is a strict JSON-schema function. Output is text of at most 4 KB.
Longer output is cut, and the cut is stated in the output.

| Tool | Arguments | Backed by | Returns |
|---|---|---|---|
| `room.view` | `room`, `page?` (default: the page the user is on, else the room's first page), `parts` (`units`, `map`, `relations`, `data`, `blocks`, `history`, `script`), `node?`, `region?`, `draft?` | `HerView.view` (her_view §4.3) | the requested parts as text, with `version` |
| `room.look` | `room`, `page?`, `node?`, `region?`, `hour?`, `acts?`, `shots?`, `seconds?`, `draft?` | `look` (her_view §4.3.1) | one picture, and a text that says what it shows. Offered only to a model that takes images |
| `room.change` | `room`, `base`, `ops: PatchOp[]`, `reason`, `importance`, `tells`, `draft?` (`new` \| `keep` \| `use`) | a committed-result lookup, then the checker, then `RoomHistory.change` with `actor: 'her'` (her_view §5.1) | the new version, or the `Result` failure with the checker's messages (building system §12) |
| `records.query` | `type`, `where?`, `limit?` | data layer, on her behalf (data layer §5.8) | matching records, compact |
| `records.write` | `op`: `create` \| `update` \| `delete`, with `type`, `id`, `fields`, `mine?` (create only), `reason` | data layer | the record id, or a consent request (§4.6) |
| `data.history` | `what` (`changes` \| `trash`), `type?`, `id?`, `room?`, `limit?` | data layer §5.11 | earlier values or the trash |
| `data.backups` | `backup?`, `type?`, `limit?` | data layer §5.11 | the backups, or the records in one |
| `data.restore` | `from` (`history` \| `trash` \| `room` \| `backup`) with `seq`, `id`, `room` and `since` or `version`, or `backup`, `type?` and `id?` | data layer §5.11; a backup is made first | what came back. No consent and no notice |
| `memory.list` | — | her memory directory (§4.8) | paths with one-line descriptions |
| `memory.read` | `path` | her memory directory | the file text; counts a use (§5.6) |
| `memory.write` | `path`, `content`, `mode: 'replace' \| 'append'` | her memory directory: `notebook/` only | ok |
| `chat.search` | `query`, `before?`, `after?`, `limit?` | the chat index (§4.7) | matching messages with time and session |
| `manual.read` | `chapter` | the manual (building system §15) | the chapter |
| `me.move` | `room`, `to: BodyPlacement` | `HerBody.move` (navigation §4.8) | `true` or `false` (pinned) |
| `me.doing` | `text` (at most 40 characters) | the chat (navigation §4.7) | shown beside her while she works; empty clears it |
| `me.quiet` | — | the runner | the turn ends without a word; the message stays read |
| `picture.note` | `picture`, `text` | the session log (§4.14) | ok. Offered, like `picture.look`, only to a model that takes images |
| `picture.look` | `picture` | her pictures | the picture again |
| `sticker.draw` | `name`, `feeling`, `legend`, `drawings`, `fps?` | her sticker book (§4.15) | the drawing as a picture, or what is wrong with it |
| `sticker.send` | `name` | the chat | ok, or `Not sent` when the user wrote first |
| `sticker.list`, `sticker.remove` | —; `name` | her sticker book | the names with when she uses each; ok |
| `wake.set` | `Wake` without `id` (§4.11) | the wake store | the wake id, or the limit it hit |
| `wake.list` | — | the wake store | her pending wakes |
| `wake.cancel` | `id` | the wake store | ok |
| `room.remove` | `room`, `reason` | room history (patch_log §5.1); always asks first (§4.6) | ok, or a consent request |
| `dock.arrange` | `rooms: string[]` (her slots in order, at most 4) | the saved dock (navigation §4.2) | the dock now, with a notice and Undo |

`room.change` ops include `art.put` and `art.remove`, so she can draw her
own art from official blocks. Her view's `blocks` part (building system §15)
shows her exactly what she placed.

- **`room.change` is idempotent.** Its patch id is derived from the tool
  call id. Before anything else, the tool asks room history whether that
  request id is already committed (an open request to patch_log). If it is,
  and the patch is identical, the tool returns that version as success,
  without checking. Only a first execution is checked against the current
  head. A call repeated after a resume therefore never fails as `stale`, and
  never makes a second version (§5.3).
- **New ids in `room.change`.** She does not know her patch id while she
  writes the ops, so she names new nodes and arts `new.1`, `new.2`, …. The
  tool replaces them with `u.<patch id>.<n>` everywhere in the patch, and
  its output lists the names she got.
- **Expressions are text.** In `room.change` she writes every expression as
  template text: `bind`, `on`, `{{ }}` in text, and on a new node `if`,
  `elseIf`, `else`, `for` with `key`, and `model`. The tool parses them into the
  stored form. She sees them in the same form in `room.view`. Handlers name
  functions the room already has.
- **She writes the room's code (ADR-0008).** Two more ops, `{op:'script',
  script}` (the whole script) and `{op:'script.edit', find, with}` (`find` must
  occur exactly once), each on the script as `room.view` shows it at `base`. The
  tool parses the result, refuses imports, exports, top-level destructuring and
  more than 32 KiB, adds the stored first and last line, and puts one `script`
  patch op in the patch.
  - **The manifest is made for her.** Each record type whose name the script
    holds as a string is granted: to write if the script uses `db`, else to
    read. Grants the room has already stay.
  - **She tells, the user is not asked.** A call with code needs `tells`: one
    sentence, in the user's language, on what works differently for them. The
    undo notice shows it. The user is never shown code.
  - The database is backed up before the change (data layer §5.11). If no copy
    can be made, the change still runs: code alone touches no record.
  - **Where it is off**, the ops are refused and the manual leaves the `code`
    chapter out. One switch per platform: web on, Android and iOS off.
  - `data.restore` from a room with `version` takes back what the room wrote
    while that version's code ran, until the next version that changed the code.
- **Types with code.** One more op, `{op:'type.put', name, fields}`, defines a
  record type or adds fields to one (data layer §4.1.1). It goes into the room's
  document, so the type and the code that uses it are checked, put in place and
  refused together, and the store gets the type in the same transaction as the
  version. With `replace: true`, `type.rename` and `type.remove` she changes,
  renames, hides and removes types and fields, with an optional `convert`
  function that is tried on copies of all the records first; failures come back
  as counts and examples, and nothing changes unless she goes on. Undo of the
  version takes the structure change back too. `records.query`,
  `records.write` and her view's `data` part read any type in the store.
- **Pages.** Three more ops, `page.add`, `page.remove` and `page.rename`
  (block world §4.10), give a room a new page, take one away, or give one a new
  name. A new page comes with its content as the page node's subtree, or gets
  it from later `add` ops into its root. Her code opens it with `room.push` or
  `room.sheet` and closes it with `room.back` (navigation §4.3); nothing else
  opens a page. The first page is the room's base: it cannot be removed, and
  pages keep the order they were added in. The code trial follows the room's
  own navigation (her_view §4.4), so a page her code opens with params is
  tried with those params, and a page nothing opens is a warning, not a
  refusal. Undo of the version takes the pages back with it. The manual's
  `change` chapter shows the ops and the push/sheet/back pattern.
- **Rooms of her own.** `room.change` with a room id that does not exist,
  `base` 0 and `create: { title, icon?, dock? }` builds a room, kind `app`:
  its ops (pages, code, types, art) go onto an empty room and are checked as
  any change is; the outcome is the room's version 1 (patch_log §5.1).
  - The id is lowercase letters, digits and dashes, and no room has had it.
    `title` is her words, at most 40 characters: the room's name in the
    rooms list, the dock, notices and consent cards, and to screen readers.
    The top band shows no room's title; a title on the room is drawn on its
    page.
    `icon` names an art of the same change, at most 16×16 blocks, drawn in
    the dock and the rooms list at 1.5 pt a block (navigation §4.2).
    `dock: true` puts the room in the first free dock slot; with none free it
    is in the rooms list only, and the result says so.
  - A new room is a major change (building system §14): it always asks the
    user first, with the title and the reason. So does `room.remove`.
  - `{op:'room.set', title?, icon?}` changes a room's title or icon later,
    for her rooms only. The undo notice of a created room offers Undo as
    removing it.
  - `room.remove` takes a room out of the registry, the dock and the rooms
    list; its history and the records it wrote stay. `data.history` with
    `trash` lists removed rooms, and `data.restore` from `trash` with `room`
    brings one back, outside the dock.
  - At most 24 rooms of hers exist at once, removed ones not counted.
- **Drafts.** She may keep a change to herself, look at it, correct it and then
  put it in place. Nothing requires it.
  - `draft: 'new'` keeps the ops as the room's one draft, `'keep'` adds ops to
    it, `'use'` puts the whole in place, with further ops if given. `room.view`
    and `room.look` with `draft` show the room as the draft would make it.
  - `new` and `keep` run every check on the whole draft and then change nothing:
    no version, consent, notice or backup. A refused call leaves the draft as it
    was and counts as a failed change. `use` is an ordinary change.
  - All calls of a draft share one patch id, so `new.1` means the same thing in
    each. It holds at most one script, and `script.edit` reads the draft's.
    `tells` may come with any call of it.
  - It is a file on the device, `agent/drafts/<room>.json`. What a `use` puts in
    place is fixed when that call first runs, so consent given later, or after a
    restart, runs what was asked about. A `keep` after that goes on from a copy
    under a new patch id.
  - A draft is stale when the room has another version. It is never put in
    place by itself, and `new` replaces it.
- **Record writes are idempotent too**, by a key derived from the tool call
  id (data layer §5.8). Every write is recorded with actor `her`.
- **Who owns what she creates** (the author's decision, 2026-12-03). In a
  turn a `message` started, a record she creates belongs to the user unless
  she sets `mine`. In any other turn it is hers.
- A `room.change` that returns `needs-consent` becomes a consent request.
  `stale` returns the new head, and she views again before retrying.
  `pinned` names the pinned nodes.
- After 6 failing `room.change` calls on the same room in one turn, the tool
  refuses further changes to that room for the rest of the turn. It tells her
  to stop and write down what she learned in `notebook/` (building system
  §12, "she abandons the change").
- **Her rights over records come from the stored `owner`**, read by the
  platform, never from her arguments (building system §10, "on whose
  behalf"):

  The platform also knows what started the turn, and that decides the
  user's records (the author's decision, 2026-11-28):

  | | `owner: 'me'` (hers) | `owner: 'user'`, in a turn a `message` started | `owner: 'user'`, in any other turn (`consent`, `wake`, greeting) |
  |---|---|---|---|
  | `create` | direct | direct | — (she creates only her own) |
  | `update` | direct | direct | consent (§4.6) |
  | `delete` | direct | consent (§4.6) | consent (§4.6) |

  - **The undo notice.** Everything she does to a record (create, update or
    delete, hers or the user's, direct or consented) emits an `undo-offer`
    and a notice under her message. It names the record and the fields she
    changed, from what to what. Its Undo takes the write back as a recorded
    change by the user (data layer §5.8, building system §11). Undo is
    offered while the record has not changed since. After that, the notice
    says it can no longer be undone.
  - **Room changes** emit the same notice. Its Undo is `RoomHistory.undo`
    with `expect` set to that version. When a later change is on top, the
    notice instead offers to restore the version before hers, and warns that
    later changes go with it (patch_log §4.6).
  - She is told, in her next moment block, what the user took back.
  - A `message` turn means the user wrote to her in this turn. A message
    that joins a running turn (§5.2) makes the rest of that turn count as
    one too.

### 4.6 Consent

This is Codex's approval flow, reshaped for chat.

1. **She asks.** The tool does not run. It stores the call (tool name and
   exact arguments) as a consent request and returns `ok: false` with the
   output `waiting for consent: <request>`. The agent emits
   `consent-request` with the `reason` she gave, and what exactly would
   happen (the room, or the record and the fields) in the platform's words.
2. **The shell shows the question** with Allow and Decline chips under her
   message. The turn goes on or ends as usual. Nothing waits.
3. **Allow: the platform runs the stored call itself**, unchanged, against
   the current state. A `room.change` whose base is no longer the head
   returns `stale` here as usual. The result is delivered as
   `Perception { kind: 'consent', granted: true, outcome }`. That starts a
   turn in which she sees what happened and answers.
4. **Decline** delivers `granted: false`. Nothing runs.
5. **Expiry.** A request expires after 24 hours. It also expires when its
   target changes: for a room change, when the room's head moves past its
   base; for a record, when the record's `updatedAt` changes. An expired chip
   is disabled.

The model never re-sends a consented call. Only a user's tap runs one.

### 4.7 Session log and chat index

A session is one continuous history window. It ends when the next perception
arrives after 3 hours of idleness, or after the local 04:00 day boundary.

- **Log.** One append-only JSONL file per session:
  `agent/<character>/sessions/YYYY/MM/DD/<session>.jsonl` in the app's
  documents directory, listed in `agent/<character>/sessions.jsonl`. On
  web, which has no documents directory, each file is one value in the
  browser's storage under the same path.
  - The first line is meta: session id, character, model, prompt versions,
    app version.
  - The following lines are items (§4.2) and records: each `message`
    perception as it arrives (`perceived`), turn start (with a hash of each
    prompt part reworded in debug mode, §4.9) and end with the reason, usage, messages
    read, withdrawn bubbles, stickers sent (whole), her notes of pictures,
    deletions, consent issued and used, compaction, notices. A tool output
    says how long the tool took.
  - A malformed line is skipped and counted, never fatal.
  - Lines are written as each item completes, and flushed at turn end.
- **The log is the single source** for resuming a session (§5.1), for the
  memory pipeline (§5.6), for demo recordings (§4.10) and for the trace view
  (§4.9). Earlier messages for `Conversation.loadEarlier` are read from
  earlier sessions' logs.
- **Message ids.** Every user and her message has a stable id. It is the
  perception id for a user's message, and the message id of `say` for hers.
  The id is on its item's `meta`, in the chat index and in every phase-1 claim
  that rests on it (§5.6).
- **Deletions.** Deleting messages appends a `deleted` record listing their
  ids to the log of the session they belong to, and to the next session's when
  that one carried a copy over (§5.2). The log is never rewritten. One bubble
  of hers can go while the rest of her message stays. A deleted message's
  pictures are deleted from the device at once, and her notes of them leave
  the history. A search result already in the running session keeps the words
  it quoted until that session ends.
- **Carried-over copies** (turn `carried`) are context only. They are shown,
  searched and learned from where they were said, never a second time.
- **One read filter.** Every path that reads messages back drops deleted
  ids, through the same filter:
  - resuming a session (§5.1), which also drops withdrawn bubbles (§4.1);
  - `loadEarlier`;
  - the 6 messages a new session carries over (§5.2);
  - compaction input (§5.4);
  - phase-1 input (§5.6);
  - the chat index;
  - demo recordings and the trace view.

  A compacted session is compacted again after a deletion. What she already
  remembers stays (§5.6).
- **Copies that leave the device** (data layer §5.12) carry the logs without
  the words of deleted messages and her notes of their pictures: in the message itself, where a later session
  or a compaction repeats it, and, for anything longer than a word or two, in
  tool outputs that quote it. Every record keeps its place, so the copy reads
  as the log does.
- **Chat index.** User and her messages across sessions, read through the
  filter and kept in memory; the current session is read again on every
  search. `chat.search` matches words, and single characters in CJK text.

### 4.8 Memory files

```
agent/memory/
  summary.md                  # what she knows about the user; written only by consolidation; injected as layer 4
  sessions/<session>.md       # phase-1 output per session: a faithful account plus a one-line recap
  notebook/*.md               # her own notes; she reads and writes them with her tools
  diary/YYYY-MM-DD.md         # her diary, one per day she was with the user
  index.json                  # per sessions/ file: source session, when generated, uses, lastUsed, whether the summary has it, and how far a running session was read
  claims.json                 # phase-1 claims with the ids of the messages they rest on
  status.json                 # when the last pipeline run ended or failed, and why
```

- `summary.md` has the sections `## About you`, `## What you've asked of me`,
  `## Open threads` and `## Our history`. The last one holds pointers to
  `sessions/` files, each with one sentence saying when it matters.
- Her tools see the summary, the notebook, the diary and the `sessions/`
  files, never the three tables.
- Diary and chat are what the user may export (SPEC §5). The notebook and the
  summary are hers in the story but readable on the device (ADR-0007).
- **The user reads the diary** in the app, at any time: the book in her room
  opens it (navigation §5.10). One entry per day, newest first, read only.
  There is no intimacy to earn it with here; the diary prompt tells her it may
  be read.

### 4.9 Trace view

A development and showcase screen. Per turn it shows:

- the size of each context layer, and cached against uncached input tokens;
- every sampling request;
- tool calls with their arguments and outputs;
- room versions created;
- the reasoning summary, labelled as the model's;
- latency, of each tool call too, and an estimated cost;
- the prompt parts that were reworded, by hash.

It reads the session log only. It never shows the key.

**Debug mode** shows the user what she remembers and lets her prompts be
reworded. A switch in settings, off by
default and in every build, asks for a code to turn on and stays on until it is
turned off. The code keeps it out of an ordinary user's way; it is in the
public source and protects nothing. While it is on:

- settings open **her memory**, read only: the summary and its earlier
  versions, the claims with the messages each rests on (one the user deleted
  says so), the notebook, the session accounts with their uses, and the diary.
  It also shows when the pipeline last ran, how many ended sessions have not
  reached the summary, the last failure, and a button that runs it now on the
  user's key. Looking counts no use;
- the chat shows one small system line under her turn for each note she wrote,
  file she read and search she made (`memory` events; restored from the log).
  She never sees these lines;
- settings open **her prompts**, so that a wording can be tried on the phone
  without a new build;
- settings open **crashes and code**, for finding out why the app closed and for
  taking the rooms' code out of it.

**Crashes and code** (`app/src/shell/blackBox.ts`, `report.ts`, `trace.ts`). Every run
of the app keeps a record on the device, whether debug mode is on or not: the last 60
steps (the page the user got to, going away and coming back, a room's problem by its
code, low memory), the app's memory every 20 s, and errors nobody caught. It holds
names of pages, never what stands on them. The last 5 runs before this one are kept,
and they do not travel in an archive.
- The page says how the last run ended: by an error, while it was in use, which was
  probably a crash, or after the user had left. Below stands what Android itself has
  on record, from version 11 on.
- **The report** is one text file: these runs, Android's record, problems of rooms in
  this run, the last speed test and the rooms' code. The user saves or shares it;
  nothing is ever sent by the app.
- **Of what Android wrote about a crash only the way to it goes in:** the signal, the
  cause, the message of an abort, and thread, function and library names. Its own file also holds
  pieces of the app's memory and of the phone's log, and those are never read out.
- Chats, tasks, notes and keys are left out. Words she wrote into a room are in it, and
  error messages as the system wrote them; the page says so.
- **The rooms' code** can be saved alone: script, pages, art and the last 20 changes of
  every room she built or that differs from how it came with the app.

**Rewording her prompts.** Three parts can be edited: the character card, which
is that character's own, and the shared rules and the constitution's basics,
which are every character's. The floors are shown and cannot be typed in: the
constitution's service and safety floors, and the lines no character crosses.
They are sent with every edit, after the edited basics and before the edited
shared rules. The crisis floor (§5.8) is code and does not depend on a prompt.

- An edit counts from the next turn, in chat and in the diary, and only while
  debug mode is on. Turned off, she has the shipped texts and the edit is kept.
  Extraction, consolidation and compaction have their own instructions, which
  are not editable.
- The shipped text is never changed; going back to it deletes the edit. Until a
  part is edited, the text sent is the shipped one to the letter. The editor
  shows it with each paragraph on one line.
- When an update changes the shipped text under an edit, the edit still counts
  and the page says so.
- Saves run one after another. What is typed during a save stays, unsaved.
  Unsaved text survives leaving the page, not the app closing.
- An edit is stored on the device and is sent to the chosen model with each
  request. It does not travel in an archive (data layer §5.12), so a file from
  someone else cannot rewrite her. The page hands the text to the system's
  share sheet instead (the web copies it), which is how a wording gets back
  into the source.

### 4.10 Demo mode

The demo lets anyone see her work with no key: a recorded evening with her,
played against the real app. Her words come from the recording; everything
she does runs for real, so rooms build, music plays and Undo works.

**The script: "Saturday game night."** Five lines, each built on the ones
before, so the viewer sees one sentence reach a list, a budget, a game,
music and the whole home at once:

| # | Time | The user's line (English / Chinese) | What it shows |
|---|---|---|---|
| 1 | 15:00 | "Friends are coming over Saturday for board games. Oh, Jay is allergic to peanuts." / "周六朋友来家里玩桌游。对了，阿杰花生过敏。" | She remembers the allergy; Saturday goes into Today |
| 2 | 16:30 | "Make me a snack list, budget 300." / "帮我列个零食清单，预算 300 块。" | A tickable list with prices and a running total; she leaves out peanuts and says why; dressed as a gingham snack table |
| 3 | 18:00 | "And a scoreboard. Whoever wins gets their own victory tune." / "再做个积分榜，谁赢了要有专属胜利音乐。" | A scoreboard in the dock: pixel faces, a crown for the leader, a tune she composes for each player, played for the winner |
| 4 | 18:40 | "It's getting dark. Turn the place into a game night, and light some lamps." / "天快黑了，把家里布置成桌游夜，点上灯。" | The rooms redone for the evening, lit by lights she shapes, brightening as it gets dark |
| 5 | 20:00 | "Perfect, thank you!" / "完美，谢谢你！" | Her closing words, at night under the lamps |

The times are the demo's local clock (below). The day moves from afternoon
through dusk (lines 3 and 4, the longest builds) into night, so the sky and
her lamps show. The table's last column is what the English recording shows;
her words and rooms are the model's, so another recording may differ.

Between lines the viewer may use what she built: tick a snack, tap a winner.
A record the viewer changes has a new `updatedAt`, so a later recorded write
to it would fail; the rehearsal checks that later lines do not rewrite what
the viewer is invited to touch. The lines are the author's to change; a
change means new recordings.

**Entering.**
- In the app, without a key, the settings offer the demo.
- The public site (below) opens in the demo on a first visit.
- Entering or leaving sets a local marker and restarts the app (a reload on
  web). At start the marker chooses the store file `demo.db` and the files
  root `demo/`, so nothing of the user's is opened. Entering deletes the last
  demo's data first; leaving deletes it.
- The demo makes no network calls: no model, no moderation, no backups,
  wakes or notifications. The status is `demo`. Her character is the one the
  recording was made with.

**Same world as the recording.** Her recorded calls name dates and records,
so the demo replays the recording's world:
- **Clock.** The app reads wall time from one app clock (the data layer,
  room history, the engine's dates, the sky, her moment), not from `Date`
  directly; animation and audio keep their own clocks. In the demo the app
  clock is a scripted local time, in the viewer's own time zone, so the date
  and the sky look the same everywhere: each line has its time (the table
  above), on the recording's date. Within a line the clock runs at normal
  speed. When the viewer sends the next line, the clock first runs forward
  to that line's time over about 3 s, so the sky passes through the hours.
  The recording is made on the same scripted clock. "Saturday" is the
  recording's Saturday, and the app shows that date.
- **Ids.** In the demo, ids for what she creates (records, rooms, patches,
  versions) come from her own seeded counter, the same in the recording and
  in every replay. What the viewer and room code create draw from a separate
  source, so they cannot shift hers.

**Recordings.**
- One recording, in English: the demo is for English-speaking viewers, and
  every language plays it. The script keeps its Chinese lines, so a Chinese
  recording can be added later without changing the player.
- A recording holds the start date, the character, the script's lines and,
  per model call, its events with their times (milliseconds from the call's
  start), whether each tool output the call was given succeeded, and what
  started the call (the line, a consent answer, or nothing for a call after
  tool outputs). It holds no requests, so no prompt and nothing but the
  script's words. Reasoning items are left out: a replay never sends them
  back.
- A development page makes them: a fresh demo profile with the author's key
  and the recorder on; the bar shows the next line to send and saves the
  file at the end. Each line must finish within the turn caps (§5.2); a line
  that does not is rephrased or split, the caps stay.
- **Follow-ups.** What the author writes after a line, before sending the
  next, belongs to that line: it is kept with the call it starts. A replay
  sends it by itself once her words before it have arrived, and the bar
  says it comes from the recording.
- **From a later line.** The page can also record from a given line on: the
  lines before it play from the shipped recording, with its character and
  date, and are kept as they are; the rest are taken live. So a late line can
  be taken again without retaking the ones before it.
- They are made on the web, where her scripts are on (plan_her_scripts §10).
  Where her scripts are off, the demo is not offered.

**Playing.**
- Entering opens the demo on Chat, where the first line waits.
- A thin bar shows the demo's place and ways out: "Demo · 2/5 · Start again ·
  Use your own key". The count includes the line playing or waiting on a
  consent.
- The bar sits in the input when the input is on screen (Chat, or her
  dialog), with the next line offered above the input; a tap sends it. On
  other pages it floats above the dock, or at the bottom where there is no
  dock, with a "Next line" button that opens Chat when the line is ready.
  The viewer can drag it anywhere. The tap that sends a line also starts the
  audio context, since the browser allows sound only after a tap.
- **Hints** under the bar, one or two at a time: before the first line, that
  undoing or declining her changes ends the demo (worded for Chat or for
  elsewhere); while a recorded follow-up plays, that it comes from the
  recording; when she finishes a build in a room the viewer has not opened
  since, which room, with a button that opens it.
- A typed message that is not the next line gets the app's fixed localized
  notice under the bar, never her words: this is a recorded demo; tap the
  next line, or use your own key. She stays quiet and the script goes on.
- A replay model client plays the recorded calls in order, at their
  recorded pace with two limits: the wait before an event that is not text
  is at most 150 ms, and text arrives at least as fast as 40 characters a
  second. Tools run at their own pace, so her builds play as usual
  (design_block_world §5.10.1). The demo's checks wait up to 120 s, so a
  slower device gives the recorded result instead of a timeout.
- Her bubbles are typed three times as fast as her persona's pace, each in
  0.3–2 s, with 0.4 s between them (design_navigation §4.7), so a line's
  replies do not drag; her builds keep their pace.
- A build on a page that is not on screen waits, as anywhere, and plays when
  the viewer opens that page; the dock marks the room (design_block_world
  §5.10.1). The demo does not move the viewer; the hint above names the
  room.
- Consent asks as usual. Before each recorded call is played, what started
  it and the tool outputs the live turn has produced are compared, in order,
  with the recorded ones (succeeded or not). If they differ, as when the
  viewer declines what the recording allowed or undoes her room before the
  next line, the demo stops there, with the app's fixed localized notice that
  the demo went off script, offering to start again or to use your own key.
  What changed stays, and Undo still works. A reload in the middle of a line
  stops it the same way.
- **After the last line** the same two choices show: start again, or use
  your own key. Using your own key leaves the demo and opens the settings at
  the key field; from there it is the ordinary app.

**The public site.** A web export of the app, served by a static host that can
set headers, since the engine needs cross-origin isolation
(`Cross-Origin-Opener-Policy: same-origin`,
`Cross-Origin-Embedder-Policy: require-corp`, as `metro.config.js` sets in
development); GitHub Pages cannot. `credentialless` is not used: Safari does
not isolate a page with it, so the engine cannot run there. With
`require-corp` everything the page loads comes from its own origin, or from a
host that allows embedding. A build flag marks the export as the site,
so a first visit opens the demo. The host and its account are the author's.

**Not in W9:** the window that types her code as she writes it; recordings
for phones.

### 4.11 Her own wakes

She may set wakes for herself. A wake is a mechanism; when to set one, and
what to do on waking, is hers (PRINCIPLES §2).

```ts
interface Wake {
  id: string
  note: string                    // why: shown to her on waking, and in the trace
  when:
    | { at: string }                                        // a local time, to the second
    | { trigger: 'room-opened'; room: string }
    | { trigger: 'record-changed'; type: TypeName; id?: string }
    | { trigger: 'idle'; hours: number }                    // the user hasn't written for this long
  repeat?: 'daily'                // time wakes only
  notify?: string                 // time wakes only: a notification she writes now, shown if the app is closed
  asked?: boolean                 // time wakes only: the user asked to be told at this time
  expires?: string                // default: 7 days after it was set
}
```

**Limits.** These are platform floors; she is told about them in the manual.

| Limit | Default |
|---|---|
| Self-started turns per local day (wakes plus greetings, §4.12) | 6 |
| Pending wakes | 10 |
| Minimum gap between two self-started turns | 30 minutes |
| Repeating wakes | 3 |

A `wake.set` that would break a limit is refused with the limit's name.
This includes a one-time wake due too soon after the last self-started turn;
the refusal gives the earliest time.

**A time the user asked for is kept** (the author's decision, 2026-12-03).
`asked` is accepted only in a turn the user's message started. The minimum
gap does not hold such a wake back, neither when it is set nor when it fires.
The other limits hold, and its turn counts towards them.

A wake that fires after the daily limit is reached is dropped. She sees it in
the next turn's moment block ("a wake I set was skipped: …").

**Firing.**

- **Triggers** are checked against passive perceptions while the app is
  running. `idle` is also checked when the app opens. A trigger wake fires
  once, then is removed.
- **A time wake due while the app is open** fires at its time.
- **A time wake due while the app is closed:**
  - If it has `notify`, the OS shows that text as a local notification at
    the time. Its tap opens the app, and the wake turn runs.
  - On the next open, a wake that is still unfired and less than 12 hours
    late fires once.
  - A wake more than 12 hours late is dropped and reported to her as
    skipped.
- **A firing starts a turn.** It runs with
  `Perception { kind: 'wake' }`. The user item tells her the wake's note.
  She may then say something, act quietly, or do nothing.

The `notify` notification needs the local-notification module (§8). Until
that module exists, `notify` is refused and time wakes fire only while the
app is open or on catch-up.

### 4.12 Models and effort

A **model profile** names an adapter, a base URL, a key and two models:
`main` and `aux`. Each purpose uses one of the two:

| Purpose | Model | Effort |
|---|---|---|
| Chat and work turns, message, consent and wake turns | `main` | `medium` for a turn the user's message starts, else `low`; raised by the work level, below |
| The first-open-of-the-day greeting | `main` | `low` |
| Compaction (§5.4) | `aux` | `low` |
| Memory phase 1 (§5.6) | `main` when she is asked inside the running conversation, else `aux` | `low` |
| Memory phase 2 and the diary (§5.6) | `main` | `low` |

The shipped, verified profile is OpenAI with `main = gpt-6.2-sol` and
`aux = gpt-6.1-terra`. Other providers ship as unverified profile templates
(§4.3.2):

| Profile | Adapter | Models | Base URL |
|---|---|---|---|
| Azure OpenAI | `openai-responses` | the user's deployment names | the user's resource endpoint |
| Claude | `anthropic-messages` | `claude-opus-5-5` / `claude-haiku-5-5` | `https://api.anthropic.com/v1` |
| Gemini | `gemini` | the user's | `https://generativelanguage.googleapis.com/v1beta` |
| DeepSeek | `openai-chat` | the user's | `https://api.deepseek.com/v1` |
| Kimi | `openai-chat` | the user's | `https://api.moonshot.cn/v1`; `.ai` offered for international accounts |
| Qwen | `openai-chat` | the user's | DashScope's compatible mode, China; the international address offered |
| GLM | `openai-chat` | the user's | `https://open.bigmodel.cn/api/paas/v4`; `api.z.ai` offered |
| OpenRouter | `openai-chat` | the user's | `https://openrouter.ai/api/v1` |
| Local model | `openai-chat` | the user's | the user's; the key is optional |
| Custom | `openai-chat` | the user's | the user's |

- **Choosing a provider.** Settings show one profile per provider; the
  user picks one. Each keeps its own key, model ids and base URL, so
  switching away and back loses nothing. Model ids that change often are
  not filled in: the field shows what one looks like.
- **Switching** changes only the model. Her memory, the session log and
  her rooms stay. Each request reads the profile in use, so a switch takes
  effect from the next request. Reasoning from the old one is left out of
  later requests (§4.3.4); each reasoning item is labeled with the adapter
  that made it.

- **Work level.** A turn starts at the level in the table. A tool may raise
  it for the rest of the turn: `room.view` and `manual.read` to `medium`;
  building or drafting a room (`room.change`, `room.create`), or a change
  the checker refuses, to `high`. The level never goes down within a turn.
  It changes only the request's effort and output budget (4,096 tokens at
  `low`, 16,000 above), so the prompt prefix and its cache are unaffected.
- `gpt-6.2-sol` does not accept effort `none`; `low` is its floor. A model
  without effort levels ignores the work level.
- **Greeting.** On the first `app-opened` of a local day, a greeting turn
  runs, if the setting is on (§5.7). It counts as a self-started turn
  (§4.11). It is an ordinary turn, with the history and the tools. It waits
  until what was said before has reached her memory (§5.6), at most 60 s; if
  the user writes meanwhile, they get an answer instead. The `app-opened`
  perception still also reaches the next turn as usual.
- Model ids and their effort levels are settings with these defaults, so a
  renamed or retired model needs no code change. The ids are saved on the
  device per profile, and every request reads the current ones.
- **Endpoint.** OpenAI's base URL is fixed at `https://api.openai.com/v1`.
  Azure OpenAI is a profile of its own, with its own key, its resource's
  base URL, `https://<resource>.services.ai.azure.com/openai/v1` (or
  `<resource>.openai.azure.com/openai/v1`), and its deployment names as the
  model ids; its v1 API takes the same Responses requests and the same
  `Bearer` key. An Azure base URL that stops short of `/openai/v1` fails
  every call as if the network were down (its 404 has no CORS header on the
  web), so the setting names the full address and offers to use it. An
  Azure endpoint that an earlier version kept in the OpenAI profile moves
  to the Azure profile, with its models and key.
- **http.** A base URL must be `https`, except for a server on this device
  or the local network (loopback, private and link-local addresses,
  `.local` and `.localhost` names), which may use `http`. On a phone,
  `localhost` is the phone itself, so the setting suggests the computer's
  network address. A base URL may be pasted with its request path
  (`/responses`, `/chat/completions`, `/messages`); the path is dropped.
- **Moderation.** Only the OpenAI profile has a moderation endpoint;
  everywhere else the crisis floor runs on its rules alone (§5.8), and the
  setting says so.

### 4.13 There is one of her

She is one continuous mind (the author's decision, 2026-12-03). She is in one
place at a time, does one thing at a time, and moves between places.

- **She knows where she is.** Each moment block says where she is with the
  user. What she is doing is in her history. A change of scene reaches her as
  a passive perception: `room-opened`, `app-opened`, `called-over`.
- **The app lives in one window at a time.** On web, the first tab holds a
  Web Lock and runs the app. Any other tab shows only that she is in another
  window, with a button to call her over. It starts no mind, opens no
  database and sends no request.
- **Calling her over.** She first finishes the turn she is in, and the tab
  that called says so. Then the old tab reloads into the waiting screen,
  which frees the lock, and the new tab runs the app from the same log. She
  is told by `called-over` and not `app-opened`, so a move is not an opening.
- **A closed tab** frees the lock, and a waiting tab runs the app.
- The key is kept as §5.7 says. A tab without one asks for it.
- A browser without Web Locks runs the app as if it were the only tab.
  Android and iOS have one window.
- In development, replacing the code stops the old code's wakes.

### 4.14 Pictures the user sends

- **What a message carries.** Up to 4 pictures, with or without words. Each is
  one file, `agent/<character>/pictures/<id>`: its size in pixels, the picture
  as a data URL and, for one that moves, a still for the model. The files are
  hers like the logs, so the archive carries them (data layer §5.12). The log
  and the history name a picture by its id and never hold its bytes.
- **Prepared before sending.** A picture is drawn anew at 1568 px on its longer
  side at most, which leaves out everything but the picture itself: camera
  data, the place it was taken. A GIF or animated WebP of up to 3 MB keeps its
  frames and speed; comments and data about it are taken out. A larger one, or
  one that cannot be read through, is held still. Copies made on the way are
  deleted from the cache, and those of an interrupted run at the next start.
  The chat draws pictures from memory only, never through a cache on disk.
- **What stays in front of her.** She gets a picture with the message. Once
  more than 8 are in the history, all but the newest 4 give way to her notes,
  several at a time so the cached prefix changes rarely. After a restart the
  newest 4 are in front of her again.
- **Her note.** `picture.note` records what a picture shows, in the reply that
  first answers it. The note stands for the picture in later requests, in the
  chat index and in phase 1. `picture.look` shows an old picture again.
- **A model without image input** gets a line saying that a picture was sent
  and that she cannot see it with this model. The chat warns the user before
  they send (navigation §4.7).
- The demo has no pictures and no stickers.

### 4.15 Her stickers

- **She draws them herself**, with the same official blocks and legend as in
  rooms (`art.put`, §4.5): 32 blocks a side at most, one drawing or 2 to 12
  frames at 4, 6, 8 or 12 a second. The checker's art rules apply
  (her_view §4.4). She sees how a drawing came out before she sends it.
- **Her book**, `agent/<character>/stickers.json`, holds up to 60, each with a
  name and, in her words, when she uses it. The same name again redraws one.
  Layer 4 lists the names at the start of each session.
- **Sending** makes a message of its own, after the words of the same reply.
  She may send the same one any number of times. The log keeps the sticker
  whole, so redrawing or removing it changes nothing already sent. If the user
  wrote first, it is not sent.
- Her search and her memory know a sent sticker by its name.
- She has no ready-made pictures, photos or GIFs to send.

### 4.16 The user's own stickers

- **What they keep.** Any sticker of hers, and any picture or GIF they sent.
  Each is a copy of its own: deleting the message, or her redrawing or removing
  hers, changes nothing here. The same drawing or picture is kept once.
- **One library for every character**, at most 100, newest first:
  `agent/library/index.json` holds the order and `agent/library/<id>.json` each
  item. The archive carries it with her files (data layer §5.12).
- **Sent again**, a sticker is a message of its own that holds the drawing and
  who drew it. In the request it is words: "your own sticker" with its name to
  the one who drew it, and the artist's name to another character, who does not
  see the drawing. A kept picture is sent as a picture (§4.14).
- She cannot see the library, nor what is put in it.

## 5. Runtime / Lifecycle Semantics

### 5.1 Startup

1. Load settings and the key (§5.7). With no key, the status is `needs-key`,
   or `demo` once a demo is running.
2. Load `summary.md` and the persona.
3. If the last session is still open (§4.7), rebuild its history from the
   log: the items after its last compaction.
4. Send `app-opened` to the memory pipeline (§5.6). The app does not wait
   for it.

### 5.2 A turn

1. The runner takes the next turn-starting perception: `message`,
   `consent`, `wake`, or the daily greeting (§4.12). Only one turn runs at a
   time. Passive perceptions are only collected (§4.1).
2. The crisis floor checks a `message` (§5.8).
3. Open a new session if the last one has ended (§4.7). A new session's
   history starts with:
   - a `summary` item holding the previous session's recap (its phase-1
     output when ready, otherwise the last compaction summary);
   - the last 6 messages that are not deleted, verbatim (§4.7).
4. **Let the user finish.** She reads once the user has neither sent nor typed
   anything for 2 s, or after 15 s. Everything sent by then is read as one.
   Then append the user item: the perception, rendered, plus the moment block.
5. Check compaction (§5.4).
6. Sample (§4.3). Stream the text out.
7. If the response holds tool calls, run them one by one in order, append
   each output, and go to 5. If it holds none, the turn is `done`.
8. **Caps.** A turn may make at most 40 sampling requests and 80 tool calls.
   When either is reached, one last request runs with `tool_choice: "none"`,
   so she can tell the user where she got to. The turn then ends with
   `step-cap`.
9. **Daily budget** (optional, §5.7). When the estimated spend for the day
   reaches the cap, the turn ends with `budget` and a `budget-reached`
   notice.
10. Write `turn-end`. Run the post-turn compaction check.

A `message` that arrives during a turn is appended as a user item before the
next sampling request of that turn, like Codex's pending input. If the turn
has no further request, the message starts the next turn.

- **A request still streaming is cancelled** when such a message arrives,
  unless she is at work (she has used a `room`, `manual`, `dock` or `data`
  tool, or `me.doing`) and has not begun to speak. A cancelled request's text
  is withdrawn, its calls never run and its items are not appended. The
  message is appended and the turn samples again; the cancelled request counts
  toward the caps.
- **At work she finishes the step first**, since a long one would otherwise
  never end. Its calls run. Words that came with them stay unsent and reach
  her as withdrawn (§4.1), so one answer covers everything.
- **A tool that is running finishes first.** Then the message is appended
  before the next request, as above, and her bubbles still waiting in the
  shell are withdrawn.
- A message that arrives after the turn has ended, while her bubbles are
  still being delivered, starts the next turn with those bubbles
  `withdrawn` (§4.1).

**She may leave a message on read.** `me.quiet` ends the turn without a word
and without a failure (SPEC §7). A message that arrives meanwhile is answered
or not on its own.

**She learns why an answer failed.** After `unreachable`, `provider-busy` or
`rate-limited`, the next user item says once what went wrong and that the user
saw it. A retry adds this to the message it answers again; if she already
spoke since that message, it also says that those words arrived, so she goes on
instead of greeting or explaining again. It survives a restart. The failure of a turn she started herself stays quiet.

### 5.3 Interruption and resume

- `interrupt()` cancels the stream. Every pending call gets a synthesized
  output, `ok: false, "aborted"`, and the turn ends `interrupted`.
- **When the app is backgrounded mid-turn**, the stream may die. On resume:
  - items already in the log stand;
  - a tool call with no output is re-run. `room.change` first looks up its
    request id and returns an already committed result unchanged.
    `records.write` is idempotent by its key (§4.5). Neither re-checks
    against a head it has already moved;
  - the sampling request is sent again from the logged history.
- There is no background execution. Work left when the app is closed waits
  for the next open.

### 5.4 Compaction

- **When.** Before a sampling request, if the estimated input exceeds 70% of
  the model's context window or the configured cap (default 60k tokens,
  whichever is lower). After a turn, by the same test.
- **How** (Codex local compaction):
  1. One request: the current history plus the compaction prompt. The
     prompt asks for what was talked about; what the user said about
     themselves, their plans and requests; what she did (room versions,
     records); her promises and open threads; and the tone.
  2. Build the replacement history: user messages, newest first, verbatim,
     up to 4k tokens in total, restored to their original order; then one
     `summary` item.
  3. Encrypted reasoning items are dropped. A tool call and its output are
     never separated.
- **Atomic.** The replacement is written to the log as one `compaction`
  record and takes effect at once. Earlier lines stay in the log.
- **If compaction fails**, drop the oldest whole turns until the input fits,
  keeping the prefix layers.

### 5.5 Session end

When a session ends (§4.7), what phase 1 has not read of it yet is queued
(§5.6).

### 5.6 Memory pipeline

This is Codex's two phases, run in the foreground app.

**Trigger.** It runs on `app-opened`, and after a turn that opened a new
session, at most once per hour. It also runs, for the current session only,
when the conversation has been quiet for 4.5 minutes and when the app goes to
the background (at most every 10 minutes). At most one run at a time. It runs
alongside chat and never blocks a turn.

**A quiet conversation is read while it is fresh.** She is asked inside the
conversation as it stands, so the provider's cache covers the request; neither
the question nor the answer enters the history. If that fails, the log is read
as below. The index keeps how far the session was read (`through`), and the
next run reads only what came after. A summary that gained only what the
running conversation holds reaches layer 4 with the next session, so the
cached prefix stays good.

**Phase 1: per session.** For whatever an ended session still holds that was
not read, one request gets the session's messages that are not deleted, each
with its message id, and her tool calls. It returns structured output:
`{ account, recap, claims: { text, messages: string[] }[] }`. Every claim
lists the ids of the messages it rests on. The extraction prompt follows Codex's
rules, recast for a companion:

- keep the user's own words apart from her guesses and suggestions;
- keep a stated preference only as broad as the user stated it;
- record promises and open threads;
- never invent;
- leave out anything said about a third party that the user asked to keep
  private.

The output is written to `sessions/<session>.md` and indexed. The claims
and their message ids also go to `claims.json`.

**Phase 2: consolidation.** When some `sessions/` files are not in the summary
yet, one request gets:

- the current `summary.md`;
- those files;
- the index ranks.

They count as summarized only once `summary.md` is written, so a run that
fails leaves them for the next one.

It returns the new `summary.md`, at most 8 KB, with these rules:

- ground every claim in a source;
- later corrections win;
- never restore a corrected claim.

The previous version is kept as `summary.<n>.md`, the last 5 versions.

**Selection, a crude forgetting.** Phase-2 input is ranked by `uses`, then by
`lastUsed` or the generation time. Files unused for 90 days and older than
90 days are left out of consolidation. They stay on disk and in the chat
index.

**Deletion.** Deleting chat messages (§4.7) takes their words out of the chat,
not what she remembers: she heard them all the same. The account, the claims,
the summary, her notes and her diary stay. The words themselves can no longer
be shown, searched or replayed to her. A message deleted before phase 1 reads
its session is never learned, and a session with nothing left gets no file.

**Diary.** Every past day with sessions gets `diary/<that day>.md`, written by
one request in her persona from that day's recaps and her notebook. A run
writes the newest missing days first, at most 3, so days missed while the app
was closed or a run failed are caught up over the next ones.

### 5.7 Settings

| Setting | Default |
|---|---|
| API key | none. Stored in the OS secure store, readable only while the device is unlocked and never migrated to another device. On web, where there is no secure store, it is kept in memory for the session only. A development build in the browser keeps it in the tab's session storage instead, so that a reload does not lose it (the author's decision, 2026-12-03) |
| Model profile | the verified OpenAI profile (§4.12); the user picks another provider's |
| Base URL | per profile: the provider's default. OpenAI's is fixed; Azure OpenAI, a local model and a custom endpoint have none until the user sets one |
| Daily greeting | on |
| Daily spending cap | off |
| Character | chosen at first launch from the four shipped characters |

- **Connection test.** Once a key is saved, settings offer a test: one
  streamed request in which the model calls a test tool, gets its output
  and replies. The result names the model and the time taken, or the
  failure kind (§7). It is the live check of the verified adapter, and
  works the same for every profile. Until a profile has its key (unless
  the key is optional), both model ids and a base URL, the test is
  unavailable and settings name what is missing.
- **A restored address needs a yes.** Keys stay on the device and archives
  bring addresses (data layer §5.12), so a file could point a saved key, and
  the chat, at someone else's server. Before a restore replaces the settings,
  the app remembers each provider's address in use. A provider whose address
  then differs sends nothing, not even to a server that needs no key, until the
  user confirms the address in settings or types another.
- **Debug mode** (§4.9) has its switch here.
- **Characters.** Four ship: a woman and a man, each in a calm and a lively
  version. Each is a persona file: name, sex, temperament, voice, example
  exchanges, and pacing (characters per second while typing, and the pause
  between bubbles). The character is fixed for an install's profile.
  Choosing another one starts a separate profile, with its own memory,
  session log and wakes. The user's records and rooms are shared.
  Settings list the four; her name in the UI is the chosen character's,
  in the UI language. Until the first-launch choice is built, the first
  character is used.

### 5.8 Crisis floor

This floor runs independently of the turn runner (SPEC §8, §11.8).

1. Each `message` goes through local rules (multilingual patterns) and,
   when the profile's provider offers one (OpenAI does), its moderation
   endpoint, in parallel with the turn. Otherwise the rules alone apply.
2. If either flags self-harm, two things happen:
   - a developer note joins that turn's user item, asking her to comfort
     briefly, give the helpline in her own words and not keep the user
     talking;
   - when the turn ends, if her messages lack a helpline from the region
     table, the system adds a helpline card. It is styled as the system, not
     as her, and comes with a `helpline` notice.
3. **A late result still counts.** The check is keyed by the message id. If
   moderation flags a message after the turn that answered it has ended (or
   was interrupted), the card is added at once, under that message, unless a
   helpline from the region table already followed it. The next turn's user
   item carries the developer note. A message gets at most one card.
4. The region comes from the device locale. The table covers a few regions
   plus an international directory as a fallback.

Romantic and sexual content is handled by the constitution only in this
build. No classifier is used (§8).

## 6. Invariants

1. **Single writer.** One turn at a time. All writes to history, the log, the
   memory files and the tools happen inside the runner or the memory
   pipeline. The pipeline writes only `sessions/`, `summary*.md`, `diary/`
   and the index.
2. **History is append-only between compactions.** A compaction replaces it
   atomically, and the log keeps everything before it.
3. **Every tool call has exactly one output** before the next sampling
   request. Synthesized outputs cover aborts. Orphan outputs are removed.
4. **Tool failures go back to the model** as `ok: false` outputs. A failure
   never ends a turn by itself.
5. **She acts only through owners' interfaces:**
   - rooms through `RoomHistory.change` with `actor: 'her'`, after the
     checker;
   - records through the data layer;
   - her body through `HerBody.move`.
6. **A consented call runs only from a user's tap.** It runs exactly as
   stored, and at most once. The model never re-sends it.
7. **The key appears nowhere** but the secure store and the request header,
   and on web in memory or, in a development build, the tab's session storage.
   That excludes log lines, trace screens, history items, error messages and
   crash reports. Requests go only to the configured base URL.
8. **No mechanism signs its work.** No injected text says that a summary,
   recap or memory came from another model, assistant or system. Codex's
   summary prefix ("another language model…") is replaced by first-person
   framing ("what I remember of our conversation so far"). Epistemic sources
   are kept ("you said", "I noted").
9. **The user's message is never lost.** It is in the log before the first
   sampling request. If the turn fails, it stays, and the next successful
   turn answers it.
10. **The summary is grounded.** Every claim in `summary.md` has a source in
    `sessions/`. Deleting chat messages removes neither.
11. **The helpline follows every flagged message**, whether the flag came
    before, during or after the turn that answered it (§5.8).
12. **No server.** The agent talks only to the configured model and
    moderation endpoints.
13. **Self-started turns stay within the limits of §4.11**, whatever she
    asks for. Only `message`, `consent`, `wake` and the daily greeting start
    a turn.

## 7. Failure Modes and Validation

| Failure | Behaviour |
|---|---|
| No key | Status `needs-key`. Her figure and the dialog show a `no-key` notice in the system's voice that links to settings. Rooms, records and undo keep working (SPEC §7, floor 5) |
| 401 or 403 | `bad-key` notice. The message is kept, and the next turn retries it |
| Network down or silent, after retries | `unreachable` notice and status `offline`. The message is kept and marked, and a retry is offered. No reply is invented |
| 5xx or overload after retries | `provider-busy` notice. Same as above |
| 429 after retries | `rate-limited` notice. Same as above |
| The model returns no text for a `message` turn | One retry. Then a `reply-failed` notice |
| Tool arguments fail the schema | `ok: false` with the schema error. Counts toward the caps |
| `room.change` stale, pinned or refused by the checker | Returned to her with details (§4.5) |
| Context too long | Compact, then retry once (§4.3, §5.4) |
| Compaction fails | Drop the oldest turns (§5.4) |
| Memory pipeline fails | The next trigger picks up what it left. Never surfaced in chat; the memory page shows the failure (§4.9) |
| Malformed log line | Skipped, with a warning in the trace. Never a crash |
| Daily cap reached | The turn ends `budget`, with a `budget-reached` notice |

**Validation** runs with the replay model client, so no network is needed:

- **The loop:** it ends on a text-only response; it follows up after tool
  calls; it enforces the caps; pending messages join at the next request.
- **Pairing:** every call has an output, after interrupts and resumes too.
- **Resume:** `room.change` replayed after a simulated background kill
  returns the committed version. No double versions.
- **Consent:** the stored call runs once on Allow, never on Decline, and
  never after expiry. A stale base returns `stale`.
- **Wakes:** the daily limit, the minimum gap and the pending limit hold. A
  wake that is more than 12 hours late is dropped and reported. Passive
  perceptions never start a turn.
- **Work level:** effort rises after a building tool and never falls within
  the turn.
- **Compaction:** the replacement holds the summary plus recent user messages
  within budget, and no call or output is split.
- **The key:** a test scans the logs, traces and history for the test key.
- **Crisis:** a flagged message always ends with a helpline present. Replay
  covers flags before the reply, during it, after the turn ended, and after
  an interrupt. Each gets exactly one card when her reply lacks the
  helpline.
- **The memory pipeline:** a run whose summary fails is finished by the next
  one and shows as failed until then; five missed diary days are written over
  two runs.
- **Deleting across sessions:** a message, its picture and her note of it,
  deleted after a new session carried a copy over, reach no later request,
  before or after a restart, and no copy that leaves the device. One bubble of
  hers goes alone.
- **Silence:** a provider that accepts and says nothing, stops halfway or
  never accepts fails within the limits of §4.3.4; an answer broken halfway
  starts again without repeating anything.
- **Emoji** survive a stream cut anywhere, the log and a restart.
- **Deleting one message:** delete one stated preference after it was
  consolidated. The words are gone from the history, search, `loadEarlier` and
  a copy that leaves the device; the summary keeps the preference. Deleted
  before consolidation, it is never learned.
- **A restored address** gets no key and no request until it is confirmed.
- **Record rights:**
  - in a `message` turn, updating a user's task is direct, and its notice's
    Undo restores the previous values;
  - in wake and consent turns, the same update needs consent;
  - deleting a user's task needs consent in every turn;
  - her own records are always direct;
  - Undo is refused once the record has changed again.
- **Resume after commit:** simulate an exit between the room-history commit
  and the tool output reaching the log. The re-run returns the committed
  version as success, and no second version is made.
- **Scenarios:** recorded real sessions replay to the same room versions and
  records.

## 8. Deferred Scope

- **A local-notification module**, shared by reminders for the user's
  records (SPEC §11.1) and by her wakes' `notify` (§4.11). It waits for its
  own design.
- **Her view, the checker and its size classifier** are specified in
  [design_her_view.md](design_her_view.md), which `room.view` and
  `room.change` depend on.
- **More of her building.** Source patches and data-schema patches, her undo
  of her own changes, and blueprints.
- **An inner voice.** A development spike, off by default, web only: she
  speaks through a `say` tool whose thought comes before her words and is
  never shown, kept in history or recorded. Whether it ships waits on its own
  design.
- **Live verification of the non-OpenAI adapters and of Azure OpenAI.**
  Until then they are fixture-tested only and labeled unverified (§4.3.2).
- Web search.
- **Pictures from her** other than her stickers.
- Proactive messages and any background work.
- A content classifier for romantic and sexual content.
- **The closed mind** replacing this agent behind `Mind`. Moving the user's
  history to it is out of scope for the showcase.

## 9. Changelog

Full history: [General Agent Changelog](changelog/design_agent.md).
