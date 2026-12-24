# Layered rule trees

An `espalier.config.yaml` may extend another espalier and overlay a sparse
local rule tree on top. It is built, and specified in `docs/`:

| Part | Where |
|---|---|
| `extends` resolution, config inheritance, multi-layer `addons`, monotonic merging and CLI behavior | [CONFIG.MD, `extends`](../docs/CONFIG.MD#extends) |
| What a project and a layer may add to a base | [CONFIG.MD, Building on a base](../docs/CONFIG.MD#building-on-a-base) |
| What `protection` means across layers | [LOCKS.MD, With `extends`](../docs/LOCKS.MD#with-extends) |
| Checking layered trees against a base revision, one read after a base upgrade included | [LOCKS.MD, In a project with a base](../docs/LOCKS.MD#in-a-project-with-a-base) |
| What generated guidance says of a base and of the project's own locks | [LOCKS.MD, What agents read](../docs/LOCKS.MD#what-agents-read) |
| Operational failure codes (`extends_not_found`, `extends_cycle`, `outside_base`, `layer_weakens_base`, `addons_key_conflict`) | [ERRORS.MD](../docs/ERRORS.MD) |

This document also keeps the reason for each choice, what is left out under
**Deferred**, and what is undecided under **Open**.

## Why it has this shape

**Every base is a complete espalier.** `extends` always points at an
`espalier.config.yaml`, never a bare rule directory. Each layer declares its
own `root`, `skip` and `addons` explicitly, and Node package `exports` resolve
files directly without directory-resolution hacks.

**One linear chain.** `extends` takes a single string and is followed
transitively (`base0 → … → local`). A linear stack keeps the shape,
config merging, addon ordering and `explain` provenance unambiguous.
`extends` never takes a list. Two parents raise questions with no answer a
reader can predict: which one's rule decides a shared path, in which order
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

**A lock does not cross layers.** Within one espalier, `"locked"` protects rules that
anyone with the repository can edit, so it asks for approval of every change to one. An
extended base is not the project's to edit, so asking there would protect nothing. What
could happen is that a project adds rules that bypass the base's, and that is a
question of shape, which the compiler answers whatever is locked. What bypasses a rule
is the same in both, and one classifier decides it. [PROTECTION.MD](PROTECTION.MD) has
the reasons.

**A project and a layer differ in one thing.** Both refine what is beneath them and
replace nothing. A layer may add where the layers beneath it are silent, and a project
may not. Which one an espalier is needs no setting: the one a command runs on is the
project, and a layer is checked by naming its rules.

**A base's changes are not a project's to report.** A base is the source code
of whoever develops it, and in development it has to be open to edits. Its
`protection` is for its own repository. Reporting an edit would also make the answer
depend on how `extends` is written, since a base reached through
`node_modules/` cannot be compared with its past, and the same folder reached
by a relative path can. So `lint --base` compares the project's own layer
alone. Where a repository wants a second reader for changes to its base, a
required review on that folder asks for one without a lock.

**A revision that a base now refuses is read without the limit.** The
alternatives are to leave the upgrade uncheckable, or to install the packages
of the revision, which the first item below defers. The limit protects the
working tree, and the working tree is always held to it.

## Deferred

- **Inspecting historical `node_modules` in `--base`:** `loadBase` links the
  working tree's `node_modules` rather than installing `<ref>`'s dependencies,
  so version bumps to an npm base package remain governed by lockfile review.
  A base extended by package name, a linked workspace package included, is
  therefore the installed one on both sides, and its append-only collections are
  those it has now.
- **Reading project files inside computed `guidance()` / `description()`:**
  Base rules can read project-owned JSON files during `lint` and
  `addons.prepare` via `ctx.read()`. Exposing snapshot reads to `build`-time
  guidance renderers is deferred until needed.
- **Describing a file a `[name](0..)` contract's pattern owns at depth zero:**
  a file such as `test/unit/app.test.ts`, in the directory that holds the
  contract `[level](0..)/[module].test.ts`, cannot be declared an instance of
  that pattern, with a base or without one. The same file one level down can.

## Open

- Whether `espalier adopt` or `espalier init` should gain an `--extends` flag
  to scaffold a minimal consuming `espalier.config.yaml`.
- Exact text and JSON representation of layer provenance in `explain` and in
  `build`'s generated provenance headers.
