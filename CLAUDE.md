# Project Context

Strawberry (Chinese name 草莓; codename, final name undecided) is an AI
companion-secretary who "lives in your phone": the app is her home. She has a
stable personality, her own life and memory, helps the user organize and plan,
and builds personal mini-apps from our components. React Native (Expo) app;
**English is the primary UI language, Chinese is supported; the design must
work for any language.** All docs in the repo are written in English. The
author's Chinese drafts live in `local_notes/` (gitignored, not authoritative).
Talk to the human in Chinese. Her gender is random: in UI copy
refer to her by name, in code she is `me`.

# Repository Layout

```
<repo>/
|-- BOOTSTRAP.md    # boot ladder — READ EVERY SESSION while it exists
|-- docs/           # source of truth: SPEC, principles, design docs, ADRs, plans
|-- app/            # the Expo / React Native app (Expo rules: app/AGENTS.md)
|-- design/         # design showcase page (visual tokens preview)
|-- scripts/        # docs-code sync gate + bootstrap phase checker
|-- tests/          # test suite; tests/docs/ enforces the documentation contract
|-- CLAUDE.md       # this file
|-- AGENTS.md       # pointer here, for tools that read AGENTS.md instead
...
```

# Working Rules (the control system, condensed)

1. **Boot first.** While `BOOTSTRAP.md` exists at the repo root, read it at the
   start of every session, state the current phase and active relaxations, and
   work within them.
2. **Design before code.** No production code before its design doc exists and
   is approved (`docs/skill/design_template.md`). The doc is the source of
   truth; code implements it.
3. **Ask before deviating.** If a bug or a design flaw makes you want to depart
   from a documented design, surface it and ask the human before changing
   either the code direction or the doc.
4. **Check for existing logic before adding new.** Search the codebase for
   similar functions/mechanisms first; do not add new logic unless necessary.
5. **Docs stay in sync with code — written once, at the end, on command.**
   Read `docs/skill/document_maintenance.md` before coding. While work is in
   progress do not edit design docs, changelogs, or version headers, whatever
   the gate reports (it lists uncommitted debt as DOCS OWED). A change that
   neither adds, removes, nor changes a documented contract (API behavior,
   state semantics, persistence compatibility, or architecture) must not touch
   L2/L3 docs; give its commit a `docs-sync: not-needed` trailer instead. The gate
   (`python scripts/check_docs_sync.py`) enforces the rest.
6. **Evaluate every design proposal against `docs/PRINCIPLES.md`.** If a
   proposal violates a principle, redesign before implementing. Before the
   platform builds anything for her, apply the sandbox test (§2.2): if her
   sandbox can already do it, it is hers. This holds for items already in
   the docs too.
7. **Commit messages follow Conventional Commits:** `<type>(<optional scope>): <summary>`,
   type one of `feat`, `fix`, `docs`, `refactor`, `test`, `chore`, `build`,
   `ci`, `style`, `perf`. Summary in English, imperative, no trailing period.
8. **Keep every `CLAUDE.md` lean.** It loads into every session. When editing
   one, add only what changes AI behavior; prefer cutting words over adding
   them, never pad for completeness.

# Documentation References

- Collaboration contract: `docs/WORKFLOW.md`
- Core principles: `docs/PRINCIPLES.md`
- Project spec: `docs/SPEC.md`; building system: `docs/design_building_system.md`; roadmap and open questions: `docs/in_process/plan_roadmap.md`
- Doc-code sync machinery: `docs/design_doc_sync.md`
- Authoring skills: `docs/skill/`
