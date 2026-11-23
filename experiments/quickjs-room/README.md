# Shared-thread flashcard trial

2026-11-23 · ADR-0002 validation · One Android emulator and one desktop browser

Both hosts ran two independently stateful copies of the existing flashcard room. All ten interrupted answers on each platform recovered their last acknowledged state. Room B processed its queued click each time. After recovery, both hosts finished the round and offered exactly the forgotten card for review. A separate tap through the rendered UI flipped A and preserved B's card. The initial browser build failed the cumulative memory check. The [repaired browser build](#repaired-browser-build) passed. The table below records the initial trial. Production limits await physical-device measurements.

| Measurement | Android emulator | Chrome / WASM |
|---|---:|---:|
| First / second room open, ms (one observation each) | 19.95 / 8.44 | 68.80 / 15.50 |
| QuickJS reported heap after opening room A / B, KiB | 336.4 / 336.4 | 313.4 / 313.4 |
| Empty request RTT, ms (30) | 1.57 / 13.12 | 0.10 / 0.20 |
| Flashcard flip RTT, ms (30) | 2.22 / 7.81 | 0.60 / 1.10 |
| A failed turn on the engine thread, ms (10) | 25.16 / 25.86 | 25.10 / 25.90 |
| B concurrent flip RTT, ms (10) | 27.00 / 27.85 | 25.85 / 26.70 |
| A close, reopen and restore, ms (10) | 9.37 / 20.03 | 6.20 / 9.70 |
| Single over-budget allocation refused | True | True |
| Cumulative guest allocation budget enforced | True | False |

Latency pairs are median / nearest-rank p95 unless marked otherwise. Counts in parentheses are observations per platform. With ten observations p95 is the maximum in this run. Times use monotonic clocks. Open runs from host submission to receipt of the initial snapshot and state, including startup costs on the first call. The guest heap is a QuickJS estimate. Process memory and time to pixels still require device instrumentation. Flip RTT ends at the host response, before the next frame.

## Experiment

- App source revision `7e773b80ff1d3202e9ee7a515af60305f2e2e1c9`. The trial bundled the project's generated flashcard template, real setup function, interim logic, Vue reactivity, expression evaluator and render-tree expander. The host used the existing v0 store and RoomView. Both hosts consumed the same JSON-encoded guest bundle, SHA-256 `46547fd1d1d70523e3efd58f145cfc938a40f25bdd5e79bce3283e5897d36e83`.
- Android used Expo 58.0.26, RN 0.88.1, Hermes, JDK 21 and a release APK built for x86_64 with a local Expo Module. Its serial Kotlin executor invoked the JNI binding. Both runtimes reported thread ID 102. The emulator was `google/sdk_gphone64_x86_64/emu64xa:16/BP41.250916.009.A1/14246511:user/release-keys`, API 36. Test-only CMake source wrappers shortened object paths for the SVG dependency on Windows.
- Web used an Expo react-native-web production export in headless Chrome 157.0.8103.79. One module Worker hosted a single WASM module with two independent runtimes. The listener was installed before awaiting WASM initialization to prevent losing the first request.
- Native quickjs-ng v0.12.1, commit `58bdcf0ce35594df30bf5cfbba3be8b454799cc0`, matched the upstream version declared by `@jitl/quickjs-ng-wasmfile-release-sync@0.32.0`. The wrapper was `quickjs-emscripten-core@0.32.0`. WASM SHA-256 `b56fe5094b8751c47b8c32fb5ed4d75afe2dbb43412d3d983ac5d1156af456da`.
- Each room had a trial heap cap of 8 MiB and stack setting of 512 KiB. The deliberate unbounded JS turn had a 25 ms wall-clock deadline. The host submitted A's fault and then B's normal click without awaiting A. Each request had its own host-side RTT timer. Raw samples are in [android.json](android.json) and [web.json](web.json).
- The fixture first marked the first card forgotten, then flipped the second card. A fault was injected after its real answer handler changed the queue. A successful turn supplied a plain state checkpoint to the host. A failed turn discarded the guest and its draft. A fresh runtime initialized the same room from the last acknowledged checkpoint, and the harness compared all state fields and the resulting card face. A stale-generation delivery was also simulated. Checkpoints lived in host RAM for this trial.
- An independent memory test checked a single over-budget request and a bounded series of ordinary allocations. Both hosts recovered the acknowledged state after the tests. On web the harness reached its own safety stop after cumulative guest allocations exceeded the configured limit. This was the stock build's accounting defect; the repaired build below enforces cumulative limits. In an earlier browser run using a growing collection, a 2 s watchdog returned at roughly 2.32 s under allocation pressure. Its latency is a separate observation from the simple-loop samples.

## Reading the samples

In both JSON files, `retryCount` is the number of flashcards in the review round after Restart. Its expected value was one because the fixture marked one card forgotten. It counts cards and has no bearing on the timing samples.

Android timeout round 7 is included in the table. A took 25.14 ms on the engine thread and 26.25 ms round trip. B took 18.02 ms from its own submission to its response. A later start of B's host timer could account for a shorter remaining wait on the same executor. The run retained durations only. On the phone, capture per-request sequence IDs, host submission and receipt, and native enqueue, start and finish on a monotonic clock to distinguish queue delay from service time. Measure frame delivery separately before drawing conclusions about perceived latency.

## Web allocation accounting

A follow-up read the built-in memory diagnostic on Node using the same WASM SHA-256 as the browser trial. An idle runtime with one context reported `malloc_usable_size unavailable`. It recorded 984 blocks and 7,872 allocated bytes, exactly eight bytes per block, while its separate object-memory estimate was 62,396 bytes. The default runtime in this build lacks the block sizes needed for cumulative accounting. The pinned engine uses the allocator's usable size when updating the total that it checks against the per-runtime cap. This accounts for the failed cumulative check. See the [quickjs-ng allocator](https://github.com/quickjs-ng/quickjs/blob/58bdcf0ce35594df30bf5cfbba3be8b454799cc0/quickjs.c) and the [WASM binding](https://github.com/justjake/quickjs-emscripten/blob/v0.32.0/c/interface.c).

### Repaired browser build

The Emscripten build now uses the existing allocator's `malloc_usable_size` to charge and release each block against its owning runtime. The change adds Emscripten to the two platform checks for the allocator header and the usable-size function. The engine version, flashcard guest bundle, protocol v0 and one-Worker/two-runtime arrangement match the original trial. [Source patch](emscripten-usable-size.patch)

Three fresh Chrome 157.0.8103.79 sessions ran the Expo web export. The guest SHA-256 matched the original byte for byte. Each session used the original trial settings of 8 MiB per runtime and a 25 ms timeout. [Per-session measurements and hashes](web-accounting.json)

| Acceptance check | Result across three sessions |
|---|---|
| Cumulative allocation in A during an answer, with a concurrent flip in B | 3 of 3 returned a guest out-of-memory error. B ran next on the same Worker and changed face. A reopened on the same card with all acknowledged state fields restored. |
| Additional cumulative fault paired with a click on the rendered B card | 3 of 3 refused the allocation and restored A. Each time Chrome displayed B's answer, then returned to its front on a second click while A kept its card. |
| Original timeout, single allocation and forgotten-card review | 30 of 30 timeouts and 3 of 3 single oversized allocations recovered. After each scheduled fault the rebuilt room discarded a delayed snapshot from its previous generation. Every session entered the review round with exactly the one forgotten card. |
| Allocation, growth, shrink and release | Each room could hold a 5 MiB buffer at the same time. Enlarging or shrinking A's buffer left B's charge stable. Both totals returned to within 4 KiB of baseline after release. |

The accounting probe read the native diagnostic's allocated-byte total for each runtime. In the first session, A's charge went from 385,732 bytes to 5,628,116 with its buffer grown, to 516,308 after shrinking it, and to 384,956 after release. B stayed at 386,020 while A's buffer grew. Small baseline differences include guest bookkeeping. These are runtime allocation counters. Browser process memory, frame delivery and physical-phone sizing require separate measurements. Only Chrome was tested; Safari and Firefox were not.

**Rebuild the tested variant.** From a clean `quickjs-emscripten` checkout at `df4efb9ef2cb25c417ecb57986da462d11b244ed` (v0.32.0), apply the source patch with `git apply`. Activate Emscripten 5.0.1 and run the [rebuild script](rebuild_web.py) with the patched checkout and an output directory as its two arguments. Use the generated `engine.mjs` and `engine.wasm` together with the v0.32.0 synchronous quickjs-ng FFI. Both output hashes are in the measurements file. The patch and recipe belong to this pre-design trial.

## Implications for design

Protocol v0 carried the flashcard snapshots, events, resyncs and patches on both transports. Runtime generation and checkpoint ownership stayed in the host adapter. These results cover JSON room state and synchronous handlers. Durable writes, async host effects and crash recovery across app restarts require separate validation. On a physical phone repeat the same workload and measure frame delivery, total process memory growth, additional active-room costs and interruption under pressure before choosing budgets.
