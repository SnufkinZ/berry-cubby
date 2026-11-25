# Core Design Principles

> The criteria by which any design proposal in this project is judged. Not style
> preferences — gates.
>
---

## TL;DR

1. **Decoupling Principle** — Modules depend on each other through narrow
   interfaces, never through internal implementation. Code can be modified,
   replaced, or extended locally without rippling through the system. This is
   what makes the codebase maintainable by both humans and AI.

2. **Mechanism ours, content hers** — The platform owns
   every promise made to the user (navigation, data safety, permissions,
   reminders, pins, quality floors); she owns expression, content and domain
   logic. Neither side crosses the line: the platform never forces her out of
   character, and her personality never breaks a platform promise. The
   platform builds only what her sandbox cannot do. What she creates, she can see
   into, change in part and check (resolution alignment, §2.5).

The two look opposed but are complementary: decoupling governs **code
structure**; the domain principle governs **behavioral relationship**. In the
origin project they met at one answer: **narrow interfaces that allow rich state
reading** — code-wise A does not depend on B's internals; behavior-wise A's
output is deeply shaped by B's current state. Here the same shape appears as
the "sockets": she reaches platform capability only through narrow capability
APIs, yet what she builds can read rich state through them.

---

## 1. Decoupling Principle

### 1.1 Statement

Different functions and modules should be as decoupled as possible at the code
level. Modifying, adding, or removing one module should not require changes to
the internals of others.

### 1.2 Why this matters more in the AI-coding era

Traditional software engineering has always valued decoupling, but AI-assisted
development sharpens it:

- When AI modifies code, it loads relevant context into its context window. The
  tighter the coupling, the larger the surface AI must understand, the more
  tokens consumed, and the higher the error rate.
- In tightly coupled systems, "add one feature" often becomes "refactor half the
  codebase." AI fails at that kind of task at high rates.
- Decoupled systems let AI work **locally**: changing one module does not require
  re-understanding the whole system.

**Decoupling is not only for human collaboration; it is for human-AI
collaboration efficiency.** It is the property that makes the whole doc-driven
control model in `WORKFLOW.md` affordable — the human can stay at the design
layer only because a local code change stays local.

### 1.3 How decoupling should show up

- **Narrow cross-module interfaces.** Push every piece of information back to its
  proper owner instead of widening a shared message/struct "just in case."
- **Explicit state ownership.** Every mutable variable has one clear owner. You
  cannot reach into state from a position that does not own it. Make ownership
  obvious in names and type signatures.
- **Layered update frequencies.** Fast inner loops should not need to know what
  slow outer loops are doing; outer layers influence inner ones through a defined
  channel, not by reaching into their internal state.

### 1.4 Anti-pattern signals (decoupling is being violated)

- A module imports another module's private internals.
- A message/struct carrying fields that belong to a specific module's state.
- A field whose owner is unclear or split across components.
- A change to one module that requires "while you're there, also change…".
- A "controller"/"manager" that reaches into many modules' internals.

---

## 2. Mechanism ours, content hers

### 2.1 Statement

Everything in the system belongs to one of two owners, and the owner must be
clear:

- **Mechanism (owned by the platform).** Every promise made to the user is
  implemented and guaranteed by the platform: navigation (the load-bearing
  walls), data that is never lost or corrupted, permissions and "on whose
  behalf" an action runs, on-time reminders, hard pins, formatting of values
  for the user's language and region, and quality floors (minimum importance,
  text that can always be read on demand, tap-target size). A floor is kept
  by a mechanism, such as a long-press reveal, never by forbidding her
  choices: low contrast is a warning she may ignore.
- **Content (owned by her).** What she says and writes, how she decorates, how
  she reacts, what she remembers, whether she stands her ground: all decided by
  her personality. Also the **domain logic** of what she builds: how a budget
  totals and rounds, how flashcards are scheduled, how a game scores. She
  writes it in her scripts; reuse comes from her blueprint book.

### 2.2 The sandbox test: the platform builds only what her sandbox cannot do

Before the platform takes on any capability for her (a socket, a helper, a
built-in type, an algorithm), ask: **could she do this inside her sandbox with
the language and the sockets she already has?** If yes, it is hers; the
platform does not build it, however useful or "safer" it looks. The platform
builds a capability only when the sandbox truly cannot provide it:

- reaching outside the sandbox: device and system capabilities, notifications,
  external services (LLM, text-to-speech), other rooms;
- keeping a promise her code cannot be trusted to keep: persistence and
  transactions, permissions, resource limits, on-time reminders;
- what only the host can do: drawing, navigation, formatting values for the
  user's language and region.

Precision, convenience, performance or "she might get it wrong" are not
reasons on their own: correctness of her logic comes from her self-check, the
checker and trial runs, not from the platform writing it for her. Apply the
test to existing docs too; a capability already written down is not exempt.

Example: exact money arithmetic is hers (integer minor units or `BigInt`);
displaying an amount in the user's locale is the platform's.

Recorded exception: official block types, their colours and their properties
are content we produce, like official blueprints. Inventing materials or
colours is closed to her by product decision (ADR-0004), not because her
sandbox could not do it. Placing blocks, and everything she builds from them,
is hers.

Two prohibitions, pointing in opposite directions:

1. **The platform does not act for her.** When transparency is needed (she
   reverted a user's change, she forgot something), a neutral **system notice**
   says so. She is never forced to say something out of character.
2. **Her personality does not break a promise.** She may sulk or be reluctant,
   but hard-pinned items stay put, reminders still fire, data is still saved.
   Her personality shows only in her reaction.

### 2.3 One-line test

> Is this a **promise** to the user, or her **expression**? A promise is
> guaranteed by a platform mechanism and she cannot bypass it. An expression is
> hers, and the platform does not do it for her.

### 2.4 Anti-pattern signals

- A product guarantee implemented by prompting her that she "must say X" (a
  promise placed in the content layer, where it drifts with the model).
- The platform hard-codes her lines, emotions or decisions (mechanism invading
  the content layer; she becomes a costume).
- She can change navigation, permissions, stored data or reminder times
  through scripts, templates or conversation (content crossing a load-bearing
  wall).
- A feature is correct only if "she behaves well this time", with no
  platform-level floor check.
- The platform ships domain logic or a domain type for her (a scheduling
  algorithm, money arithmetic, a scoring rule) that her sandbox could already
  do (§2.2): platform work grows and her room to create shrinks.
- Service-space stability enforced by restricting her layout. A service
  space must stay familiar and predictable for the user, but that comes from
  teaching and guiding her (her manual, the styling guide, what she learns
  about the user), never from a system restriction. Her freedom ranks above
  stability gained by tying her hands. Platform promises (reminders fire, data
  is saved, pins hold) are unrelated to layout and unchanged.

### 2.5 Resolution alignment: her freedom matches her world

Freedom she cannot act on is not freedom. If she can imagine anything but her
world offers only ready-made pieces, she can only pick. So:

1. **She can see, change and check what she creates.** Whatever is given to
   her to create, she can see what it is made of, change any meaningful part
   of it on its own, and verify the result.
2. **Her world has no coarser black boxes.** Everything in her world is
   built at the same resolution from the same parts. Exceptions are named
   and kept few: today they are text, the user's photos, her own figure and
   the platform's bands above her world (design_block_world.md).

Test: can she replace just the lid of the bean jar she made? If the design
only lets her pick another jar, it fails, however well its pixels line up.
The concrete resolution (the 3pt block) is a product decision in ADR-0004,
not part of this principle.

Anti-pattern signals:
- A ready-made piece in her world that she can only place or restyle as a
  whole.
- Something in her world she cannot inspect from her view (building system
  §15).
- A finer or coarser grid for one kind of thing in her world.

## 3. How the two fit together

- Decoupling constrains **code dependency** — A's source must not import B's
  private internals.
- A behavioral principle constrains **behavioral coupling** — how deeply A's
  behavior may depend on B's current state.

Both can hold at once through **a narrow, well-defined interface that allows rich
state reading.** The interface is a knife edge; through it a rich state read is
possible.

---

## 4. Operating procedure

### 4.1 When proposing a new mechanism, ask in order

1. What problem in the system creates pressure for this mechanism? (No real
   gap → maybe not needed.)
2. Can existing mechanisms already produce the desired behavior? Try that first.
3. If a new mechanism is needed, what grounds it — which principle or
   requirement? Without one, it is probably unjustified.
4. What is the narrowest interface that lets it participate? Resist adding fields
   to shared structures.
5. Who owns each new state variable? State without an owner is a future bug.

### 4.2 When AI is doing the work

- Keep modules small enough that one module + its direct interface partners fit
  comfortably in context.
- Document control locus (state ownership) at the top of each module.
- Use names/types that make ownership obvious.
- When asking AI to change something, point to the module and its interface, not
  the whole system.

---

## 5. One-sentence summary

> **The Decoupling Principle lets code be modified independently; "mechanism
> ours, content hers" lets her be a real character without breaking what the
> user relies on.**

The first solves the engineering problem. The second solves the trust problem. Together, through "narrow interfaces + rich state reading," they form
one architecture the AI can safely work inside.
