# ADR-0002: QuickJS as the isolated engine for her scripts

**Status:** Accepted
**Date:** 2026-11-23
**Deciders:** project author (human), with Claude
**Related:** `docs/design_building_system.md` §9, §12; `docs/ui/design_renderer.md` §5.5, §8; `docs/decisions/ADR-0001-store-compliance.md`; `docs/in_process/plan_roadmap.md`

## Context

Her scripts must never run in the app's own JavaScript engine (building
system §9). They need a separate engine that holds only what we inject, on a
thread of its own, under limits we enforce: her code will contain bugs, and
"the app never crashes, freezes or loses data because of her" is a platform
promise (PRINCIPLES.md §2), not something her code can be trusted to keep.

That requires, from the engine itself:
- a **memory cap** per room, so a runaway allocation stops one room instead
  of the OS killing the whole app;
- **interruption** of running code, so an infinite loop is stopped and rolled
  back instead of holding a thread forever;
- **one isolated instance per room**, so rooms cannot see each other's state,
  one failing room restarts alone, and usage is attributed to the right room;
- the **same engine on the server**, so trial runs and tests there (building
  system §12) behave as they will on the phone.

The app is React Native (Expo) on Hermes. Hermes has no WebAssembly, so a
WebAssembly engine cannot run on the phone; a phone engine must be native.

## Options considered

### Option A — QuickJS (quickjs-ng), embedded as a native module
- Pros: memory limit per runtime and an interrupt handler built in; a runtime
  costs little, so one per room is affordable; the same engine compiles to
  WebAssembly for the server, tests and the web build.
- Cons: we own a native module (C/C++ through Expo Modules); the app needs a
  development build, Expo Go can no longer run it; QuickJS is slower than
  Hermes on heavy computation.

### Option B — A second Hermes runtime
- Pros: React Native already ships Hermes. Its standalone VM also runs on
  Linux servers. See the [Hermes build guide](https://github.com/facebook/hermes/blob/main/doc/BuildingAndRunning.md).
- Cons: we have not validated a Hermes integration that enforces equivalent
  per-room memory and execution limits on both platforms at comparable cost.

### Option C — JavaScript in a hidden WebView
- Pros: available without native work.
- Cons: the host has coarse control over each room's memory and execution
  time. A WebView per room also adds overhead for mostly small scripts.

## Decision

Option A: QuickJS, the quickjs-ng line.

1. Each open room gets its own QuickJS runtime with its own memory cap and
   interrupt budget; rooms share one engine thread, never the app's JS thread.
2. The interim logic layer's code (reactivity, expression evaluation, tree
   expansion, patch production) moves inside the engine as a bundled guest
   runtime; the host keeps only the message pump, limits and sockets, and
   implements the existing `LogicLayer` interface, so the render layer does
   not change.
3. The server, tests and the web build run the WebAssembly build of the same
   engine version.
4. The spike embeds quickjs-ng through a thin Expo Module.
   `react-native-quickjs/quickjs` replaces the app's own runtime.
   The [swittk binding](https://github.com/swittk/react-native-native-quickjs#readme)
   vendors upstream QuickJS 2026-06-04, requires a native build for Expo,
   and gives each worker a dedicated thread. Its cancellation and callback
   lifecycle are useful references. Our trial needs the quickjs-ng fork and
   multiple independently limited runtimes on one thread.

Compatible with PRINCIPLES.md §1 (the engine sits behind `protocol/`, the same
narrow interface the interim layer uses) and §2 (limits are platform
mechanism; her code cannot raise them).

## Consequences

- The project switches from Expo Go to a development build (`expo-dev-client`)
  once the native module lands; Android builds need a JDK and the Android SDK
  on the developer machine, iOS builds need EAS Build or a Mac.
- Heavy computation in her scripts is slower than in Hermes; resource limits
  and her manual should assume QuickJS speed.
- The engine version is pinned and shared by phone, server and web; upgrading
  it is one change across all three, never per platform.
- The stock WebAssembly build of quickjs-ng v0.12.1 does not count block sizes,
  so its cumulative memory cap does not hold (validation trial,
  `experiments/quickjs-room/`). Until the fix is upstream in quickjs-ng, we
  own a patched WebAssembly build rather than the prebuilt npm package; the
  patch should be offered upstream.
- The engine source is the same everywhere, but each platform's allocator
  sizes blocks differently, so the same room's memory charge differs slightly
  between phone, server and web. The checker must warn with a margin below a
  cap, never pass a room that fits only just.
- To validate before the design doc (plan_roadmap, technical prototype):
  runtime start time and memory per room, message round trip, interrupt
  precision, memory-cap behavior, on a real Android phone; the WebAssembly
  build in the web app.

## Why the rejected options were rejected

- **B (second Hermes):** quickjs-ng exposes the per-runtime allocation cap
  and execution interrupt needed for the prototype. Achieving equivalent
  controls with Hermes on mobile and server remains unverified.
- **C (WebView):** coarse per-room limits make fault containment difficult.
  Each WebView also adds overhead. ADR-0001 keeps rooms native.
