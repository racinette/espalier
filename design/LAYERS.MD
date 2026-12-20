# Layered rule trees

An `espalier.config.yaml` may extend another espalier and overlay a sparse
local rule tree on top. It is built, and specified in `docs/`:

| Part | Where |
|---|---|
| `extends` resolution, config inheritance, multi-layer `addons`, monotonic merging and CLI behavior | [CONFIG.MD, `extends`](../docs/CONFIG.MD#extends) |
| Checking layered trees against a base revision (`locked_config_changed`, local overlays and monorepo relative `extends`) | [LOCKS.MD, Checking against a base revision](../docs/LOCKS.MD#checking-against-a-base-revision) |
| Operational failure codes (`extends_not_found`, `extends_cycle`, `locked_base_directory`, `layer_weakens_base`, `addons_key_conflict`) | [ERRORS.MD](../docs/ERRORS.MD) |

This document keeps the reason for each choice, what is left out under
**Deferred**, and what is undecided under **Open**.

## Why it has this shape

**Every base is a complete espalier.** `extends` always points at an
`espalier.config.yaml`, never a bare rule directory. Each layer declares its
own `root`, `skip` and `addons` explicitly, and Node package `exports` resolve
files directly without directory-resolution hacks.

**One linear chain.** `extends` takes a single string and is followed
transitively (`base0 → … → local`). A linear stack keeps lock inheritance,
config merging, addon ordering and `explain` provenance unambiguous.
`extends` never takes a list. Two parents raise questions with no answer a
reader can predict: which one's lock decides a shared path, in which order
their addons run, what a diamond inherits twice. A project whose parts follow
different bases gives each part a
[nested espalier](../docs/CONFIG.MD#nested-espaliers) of its own, extending the
base that part needs.

**Monotonic refinement, never replacement.** When a layer declares a module at
the same virtual path as a base layer, it composes the way a named instance
composes with its contract in [INSTANCES.MD](../docs/INSTANCES.MD): guidance
and checks append, and enforcement flags can only tighten. Base policy cannot
be silently stripped out by shadowing a file.

**Each module keeps its physical location.** Merging happens on virtual
espalier-relative paths, while every module is imported from its real file on
disk. Base rules inside `node_modules/` naturally resolve their own helper
imports without reaching into the consuming repository.

## Deferred

- **Inspecting historical `node_modules` in `--base`:** `loadBase` links the
  working tree's `node_modules` rather than installing `<ref>`'s dependencies,
  so version bumps to an npm base package remain governed by lockfile review.
- **Reading project files inside computed `guidance()` / `description()`:**
  Base rules can read project-owned JSON files during `lint` and
  `addons.prepare` via `ctx.read()`. Exposing snapshot reads to `build`-time
  guidance renderers is deferred until needed.

## Open

- Whether `espalier adopt` or `espalier init` should gain an `--extends` flag
  to scaffold a minimal consuming `espalier.config.yaml`.
- Exact text and JSON representation of layer provenance in `explain` and in
  `build`'s generated provenance headers.
