# Layered rule trees

An `espalier.config.yaml` may extend another espalier and overlay a sparse
local rule tree on top. It is built, and specified in `docs/`:

| Part | Where |
|---|---|
| `extends` resolution, config inheritance, multi-layer `addons`, monotonic merging and CLI behavior | [CONFIG.MD, `extends`](../docs/CONFIG.MD#extends) |
| What an overlay may add under a base's lock, and which layer to lock | [CONFIG.MD, Building on a locked base](../docs/CONFIG.MD#building-on-a-locked-base) |
| Implicit instances | [INSTANCES.MD, Under a base's lock](../docs/INSTANCES.MD#under-a-bases-lock) |
| What a lock means across layers, and which freezes and seals an overlay may reopen | [LOCKS.MD, Across layers](../docs/LOCKS.MD#across-layers) and [What a base closes](../docs/LOCKS.MD#what-a-base-closes) |
| Checking layered trees against a base revision, one read after a base upgrade included | [LOCKS.MD, With `extends`](../docs/LOCKS.MD#with-extends) |
| What generated guidance says of a base's lock and of the project's | [LOCKS.MD, In generated guidance](../docs/LOCKS.MD#in-generated-guidance) |
| Operational failure codes (`extends_not_found`, `extends_cycle`, `locked_base_directory`, `layer_weakens_base`, `addons_key_conflict`) | [ERRORS.MD](../docs/ERRORS.MD) |

This document also keeps the reason for each choice, what is left out under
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

**A lock means one thing in one espalier and another across layers.** Within
one espalier, `locked` protects rules that anyone with the repository can
edit, so it asks for authorization of every change, declared instances
included. An extended base is not the project's to edit, so asking for
approval there would protect nothing; what could happen is that an overlay
bypasses its rules, and the compiler can refuse that. Refusing every new
module instead would be both too strict and inconsistent: an overlay may add
guidance to a locked contract, which reaches every member, so it may add
guidance to one member too.

**Locks stay with their layer.** Were they merged, a base's lock would ask
for approval of every module of the project's own, and a project could not
lock its own directories without the two being confused. Kept apart, a
composable layer can stay open while the layer a project extends locks it.

**A base's changes are not a project's to report.** A base is the source code
of whoever develops it, and in development it has to be open to edits. Its
`locked` protects its rules from being escaped by the projects that use it, not
from being changed by its authors. Reporting an edit would also make the answer
depend on how `extends` is written, since a base reached through
`node_modules/` cannot be compared with its past, and the same folder reached
by a relative path can. So `lint --base` compares the project's own layer
alone. Where a repository wants a second reader for changes to its base, a
required review on that folder asks for one without a lock.

**An instance is implicit only under a base's lock.** There the module has one
permitted reading, so asking for `instanceOf` would be asking for the only
answer. Elsewhere the same module may mean a rule of its own.

**A revision that a base's lock now refuses is read without the limit.** The
alternatives are to leave the upgrade uncheckable, or to install the packages
of the revision, which the first item below defers. The limit protects the
working tree, and the working tree is always held to it.

## Deferred

- **Inspecting historical `node_modules` in `--base`:** `loadBase` links the
  working tree's `node_modules` rather than installing `<ref>`'s dependencies,
  so version bumps to an npm base package remain governed by lockfile review.
  A base extended by package name, a linked workspace package included, is
  therefore the installed one on both sides, and its freezes and seals are
  judged as it states them now.
- **Reading project files inside computed `guidance()` / `description()`:**
  Base rules can read project-owned JSON files during `lint` and
  `addons.prepare` via `ctx.read()`. Exposing snapshot reads to `build`-time
  guidance renderers is deferred until needed.
- **Describing a file a `[name](0..)` contract's pattern owns at depth zero:**
  a file such as `test/unit/app.test.ts`, in the directory that holds the
  contract `[level](0..)/[module].test.ts`, cannot be declared an instance of
  that pattern, with a base or without one. The same file one level down can.

## Open

- Whether rules should have the two switches files have. For files, `frozen`
  says existing ones may not change and `sealed` that none may join or leave;
  for rules, `locked` says both at once. So an espalier that extends nothing
  cannot say "existing rules are fixed, but a member may be described": in a
  locked directory an agent may create `features/billing/` under an ordinary
  contract, and needs authorization to declare it and give it guidance. A
  locked base already means the weaker of the two to an overlay. A separate
  level would need a name, and must still refuse what escapes a rule.
- Whether `espalier adopt` or `espalier init` should gain an `--extends` flag
  to scaffold a minimal consuming `espalier.config.yaml`.
- Exact text and JSON representation of layer provenance in `explain` and in
  `build`'s generated provenance headers.
