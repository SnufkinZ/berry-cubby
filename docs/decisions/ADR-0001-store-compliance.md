# ADR-0001: Store compliance and release strategy for scripts she writes

**Status:** Accepted
**Date:** 2026-11-21
**Deciders:** project author (human), with Claude
**Related:** `docs/design_building_system.md` §7, §18; `docs/in_process/plan_roadmap.md`

## Context

The building system lets her write templates and JavaScript that run on the
user's phone inside our sandbox. Apple's guideline 2.5.2 forbids apps from
downloading or executing code that adds or changes features; possible
exceptions are 4.7 (mini apps, with requirements 4.7.1–4.7.5) and 1.2.1
(user-created experiences treated as content). Google Play allows code that
runs in a VM or interpreter with only indirect Android API access, subject to
all other policies. None of this by itself establishes that her rooms are
allowed; it has to be confirmed with Apple. The release plan must not depend on
that answer.

## Options considered

### Option A — Ship script execution everywhere from the start
- Pros: one product on every platform; the full building system from day one.
- Cons: a rejection on iOS blocks the whole app; 4.7.2 (no exposing native
  APIs without Apple's permission) has no known application path.

### Option B — Product MVP without her scripts; script execution behind a per-platform switch
- Pros: the MVP is an ordinary app on both stores (she only makes structural
  patches on official blueprints we bundle); development of the script runtime
  continues in parallel; iOS keeps a complete product in the worst case.
- Cons: two capability levels to test; iOS may lag Android.

### Option C — Render rooms in a web view to look like "HTML5 mini apps"
- Pros: closer to the literal wording of 4.7.
- Cons: does not resolve data authorization, moderation or native-capability
  questions; worse feel; fonts, layout, keyboard, gestures and accessibility
  would all need rework.

## Decision

Option B.

1. The product MVP involves no scripts she wrote and ships normally on iOS and
   Android.
2. The technical prototype is developed normally; during development we
   contact Apple to confirm the classification and the 4.7.2 question.
3. "She writes scripts" sits behind a per-platform switch: Android may enable
   it after checking Google Play policies; iOS enables it only after Apple
   answers clearly.
4. Rooms are rendered natively with React Native. Room descriptions stay
   independent of the rendering method, so web-view rendering remains a
   fallback; it is not built.
5. Sockets stay at the level of the app's own features; system capabilities are
   called by host code after user permission. Device built-in capabilities are
   never sold (4.10); paid content is value-added features and content.

Compatible with PRINCIPLES.md §2 ("mechanism ours, content hers"): what her
code may touch is a platform mechanism, decided here, not by her.

## Consequences

- Everything in the building system must work with script execution switched
  off; official blueprints are written in the same template language so the
  switch only grants her permission, nothing is rebuilt.
- To-dos if 4.7 applies: a reporting mechanism for content she generates;
  plain-language consent screens for permission manifests; Universal Links and
  an index of rooms; age declaration and rating checks.
- The review submission must explain the "features generated dynamically by
  her" mechanism, with a demo (2.5.19).
- Future blueprint sharing is between friends, never a browsable store (3.2.2).

## Why the rejected options were rejected

- **A:** stakes the whole iOS launch on an unconfirmed reading of 4.7/1.2.1.
- **C:** a web view does not make the review questions go away and costs the
  native feel the product depends on.

## Analysis (paraphrase of the guidelines, not legal advice)

> The following paraphrases and interprets Apple's App Review Guidelines (the page showed a last update of October 16, 2026) and Google Play policies; it is not legal advice. **Conclusion: there are rules that may apply; the concrete approach still needs validation.**

### Apple: the general rule and possible exceptions

- **General rule (2.5.2):** apps may not download, install or execute code that introduces or changes features of the app.
- **Possible exception one (4.7):** apps may offer software not embedded in the binary, including HTML5 and JavaScript mini apps, mini games, chatbots and plug-ins; the developer is fully responsible for them, and 4.7.1 through 4.7.5 must be met.
- **Possible exception two (1.2.1):** "experiences" created by users within an app are treated as content in the app and reviewed as user-generated content (generally understood as aimed at Roblox-like platforms).

**This does not by itself establish that the rooms she builds fall into either category.** It must be confirmed with Apple.

### 4.7 vs. 1.2.1

| | 4.7 mini apps | 1.2.1 creator content |
|---|---|---|
| Apple sees it as | **Software** not in the binary, downloaded at runtime | **Content** inside the app |
| Content moderation (filtering, reporting, blocking abusive users) | Required | Required (general rule 1.2, plus published contact information) |
| Age ratings and access restriction | Required | Required |
| No exposing native capabilities without permission (4.7.2) | **Required** | No specific requirement |
| Explicit user consent every time before sharing data or permissions (4.7.3) | **Required** | No specific requirement (privacy rules still apply) |
| An index of all mini apps + Universal Links (4.7.4) | **Required** | No specific requirement |

Simply put: 1.2.1 governs "whether the content is appropriate"; 4.7 also governs "what the code can touch".

We resemble both: rooms run in our own engine and can only call our sockets, which looks like 1.2.1; but rooms are real code, read and write user data, and are generated by an AI for one person rather than created by users for others to play, which looks more like 4.7.

### Checking against 4.7, item by item (assuming 4.7 applies)

| Clause | Requirement (paraphrased) | Our situation and to-dos |
|---|---|---|
| 4.7.1 | Follow privacy rules (5.1); content filtering, reporting with timely handling, blocking abusive users; digital goods through in-app purchase (3.1) | DLC and gifts use in-app purchase. **To add:** a reporting mechanism for content she generates. Blocking users becomes relevant only once social features and blueprint sharing ship. |
| 4.7.2 | Without Apple's prior permission, native platform APIs or technologies may not be extended or exposed to such software | **The biggest risk.** "Needs permission" doesn't mean a permission process exists that suits this project and can be applied for directly. By design, sockets stay at the level of "our app's own features"; system capabilities are called by host code on the script's behalf and gated by user permission; her scripts never touch system APIs directly. Whether native component rendering itself counts as "exposing native technology" also needs confirmation. |
| 4.7.3 | Explicit user consent every time before sharing data or privacy permissions with a mini app | The permission manifest is the corresponding mechanism, but **whether "agreeing to build the room" is enough depends on what the user actually sees.** The consent screen must say in plain words "which of your data this room will read and write, and which capabilities it uses". |
| 4.7.4 | Provide an index and metadata of all mini apps, and a Universal Link for each | The house map can serve as the index. **To add:** Universal Links are Apple's specific mechanism (an https URL that opens the matching place in the app directly, requiring server configuration); in-app navigation doesn't satisfy this clause. |
| 4.7.5 | Let users identify content beyond the app's age rating, and restrict access by declared or verified age | **To add:** age declaration and rating checks on content she generates. The product already forbids romantic and sexual content, so the pressure is low, but the mechanism must exist. |

### Other relevant Apple clauses

| Clause | Requirement (paraphrased) | Impact |
|---|---|---|
| 4.10 | No charging for built-in device capabilities (e.g. camera, push notifications) | DLC sells value-added features and content instead (§7) |
| 2.5.19 | No hidden or undocumented features; features must be clear to users and reviewers | The review submission must clearly explain the "features generated dynamically by her" mechanism, with a demo |
| 1.2 | User-generated content (explicitly including AI content-creation apps) needs filtering, reporting, blocking and published contact information | Her conversations and generated content may fall into this category |
| 3.2.2 | No App Store-like interfaces for displaying third-party plug-ins | Future blueprint sharing should be between friends, not a browsable "store" |
| 2.5.6 | Web browsing must use WebKit | If rooms switch to web-view rendering, use WebKit |

### Google Play

Google Play forbids downloading executable code from outside the store, but makes an exception for code that runs in a virtual machine or interpreter with only indirect access to Android APIs. Our sandboxed scripts may fit this exception, but **scripts loaded at runtime must still comply with all other policies**; "put it in a sandbox" alone doesn't make it acceptable.
