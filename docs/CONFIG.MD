# Configuration

`espalier` is configured by an `espalier.config.yaml` at the repository root, and by a `.espalierignore` beside it.

```yaml
name: acme-web

description: The web shop, as a set of features over a shared design system.

root: espalier

ignoreFiles:
  - .gitignore

skip:
  - AGENTS.MD
  - AGENTS.md
  - CLAUDE.md
  - .git
  - .gitkeep

addons: ./espalier.addons.mjs

lint:
  jobs: auto

build:
  filename: AGENTS.MD
  espalierGuidance: true
```

```
# .espalierignore — generated output, checked in so the build stays honest.
src/api/*.generated.ts

# Third-party source. Not ours to shape.
vendor/**

# Written by the migration tool, in the order it decides.
db/migrations/**
```

Two files rather than one because they answer to different readers. The config is settings, read once by whoever set the project up. `.espalierignore` is a list that grows and shrinks as the espalier does, it is line-oriented rather than nested, and its comments are read back out into the documentation `build` writes — a YAML key can hold the patterns but not the reasons.

`ignoreFiles` and `skip` are required. Everything else is optional. Omitting a required key is an error; an empty list is written `[]` and means none. Unknown keys are errors — a typo in a config file is not something to discover three weeks later when the rule it disabled turns out never to have run.

## Versions

The configuration records no espalier version. The version that runs is the
one installed, and a project that needs every machine to agree fixes it the
way it fixes any tool: a development dependency with a lockfile, or a pinned
toolchain. `build --check` in CI catches generated documents that another
version would write differently.

The `pin` and `version` keys of earlier releases are rejected as unknown keys,
naming the fix: delete the line, or run [`espalier migrate`](cli/migrate/README.MD).

## Discovery

`espalier` walks upward from the working directory until it finds
`espalier.config.yaml`, stopping at the filesystem root or a linked-worktree
root. **The directory containing that file is the repository root**, and every
path in the config, every path in an issue, and every path in the espalier tree
is relative to it.

For commands that accept it, `--config <path>` overrides discovery. The root
becomes that file's directory, regardless of where the command was invoked.
`create` reserves flags after `--` for templates and always uses
discovery and leaves every long option name available to the selected template.

If no config is found, `espalier` exits `2`. There is no implicit default configuration, because guessing a repository root is a good way to lint someone's home directory.

## Nested espaliers

A package in a monorepo may hold an `espalier.config.yaml` of its own. Finding one is how `espalier` learns where one espalier's authority ends and another's begins: **the boundary is discovered, never declared.** There is no `children` key and no list to keep in sync — putting a config in a directory is the whole act.

**A directory holding a config is a child espalier, and its subtree leaves the outer one.** Nothing under it is matched or owned, no constraint reaches in — a root `[...path]` rule stops at the boundary — nothing there is `unexpected_path`, and `build` neither places a document there nor sweeps one away.

**`lint`, `build`, and `migrate` visit child espaliers.** Each child uses its
own configuration and rules, and each command continues into that child's
children. Nothing is inherited. `lint` performs a separate run for each
espalier, including addon preparation, worker setup and disposal. `build` plans all generated
documents before writing any; `migrate` updates each child's configuration
and shipped authoring contract. `explain`, `create`, and `adopt` instead
resolve their requested path to its governing espalier.

Those two halves are one feature. A subtree that left the outer espalier and were never visited would be ungoverned, which is the failure this tool exists to prevent. A subtree visited from inside the outer run would answer to two espaliers at once, and a path with two answers is worse than either. Together they say: **every file is governed by exactly one espalier, and one command still checks them all.**

The alternative was to let the outer espalier's rules reach in, which sounds like sharing and is not. A file's answer would then depend on which espalier you happened to run — the root's constraints in CI, the package's on a developer's machine — and a rule that means different things depending on where you stood is not a rule. Rules are shared the way code is shared: a rule module is an ES module, so several espaliers can `import` the same constraint and each declares that it applies.

The trade is explicit. The root can require nothing of a child, because it cannot see one. If every package must have a `README.MD`, each package's espalier says so.

### Linked worktrees

A linked Git worktree is an independent checkout, even when it sits inside
another repository, such as `.claude/worktrees/task/`. The enclosing Espalier
excludes its entire subtree before loading its ignore files or discovering
child espaliers. It does not lint, build, migrate, or sweep generated files
inside that checkout. Creating a worktree in an otherwise visible directory
does not add a child handoff or worktree-specific purpose rows to parent guidance.
Authored declarations remain in the architecture description, but they do not
require files or place generated documents inside the excluded checkout.

Run Espalier inside the worktree to govern it normally. Configuration discovery
and the generated governance-boundary explanation do not cross the worktree
root. Nested Espalier projects inside the worktree still govern their own
subtrees normally. An explicit `--config` still selects the requested config.

Detection reads Git's gitfile and linked-worktree administrative metadata; it
does not require a Git executable. A `.git` file alone is insufficient:
submodules and checkouts with a separate Git directory remain eligible child
espaliers. See [Git repository layout](https://git-scm.com/docs/gitrepository-layout).

### Suppressing discovery

Exclusion still wins. A config the outer `.espalierignore` matches is not a child at all: the subtree is ignored the ordinary way and nothing recurses into it.

That is what a repository storing configs as data needs. Espalier's own
`fixtures/` contains deliberately invalid configurations that the test harness
runs independently of the root lint. Ignoring the config file alone is enough
to demote a child to plain content, though ignoring the directory is usually
what is wanted.

The excluded espalier, run on its own, is standalone. Its `build` asks the
espalier enclosing it whether that one would discover it, by that espalier's
own `.espalierignore` files, `ignoreFiles` and espalier root, and an espalier
that would not leaves its root document with **Working with Espalier** rather
than **Governance boundary**. Both sides give the same answer. See
[cli/build/README.MD](cli/build/README.MD#nested-espaliers).

A config demoted to content is not an espalier for anything beneath it
either. A real child below it belongs to the espalier that ignored the config,
which discovers it the ordinary way, and that is the espalier the child asks;
the demoted config is never read, so it may be invalid. A config whose whole
directory is excluded is different: the outer espalier never looks inside, so
that config is a standalone espalier and is the one its own children ask.

Patterns from `ignoreFiles` count here too, which is worth knowing before it surprises someone: a `.gitignore` entry covering a package directory stops that package's espalier from being discovered. Usually that is right — a directory git does not track is not a subtree anyone is governing — but it means a child can disappear from a change made in another tool's file. `espalier explain <dir>` says which pattern did it.

### Making one

`cd packages/web && espalier init`. The outer espalier stops governing that subtree the moment the config exists, and starts recursing into it in the same moment. Nothing at the root needs editing.

## `name`

What the project is called. It heads every document `espalier build` writes — see [cli/build/README.MD](cli/build/README.MD#the-heading).

One line, and a name rather than a description: it is read by someone who already has the repository open, so `acme-web` earns its place and *the Acme customer-facing web application* does not. The prose under the heading is where a description belongs, and the root `ESPALIER.mjs` is where that prose is written.

Optional, and a project that has not named itself gets no heading rather than a guessed one. `espalier init` writes the directory's own name, which is a guess an author can see and correct rather than one buried in the tool.

In a monorepo each espalier names itself, and each names something different: the package, not the workspace. A document is read in the directory it was written into, and the name is what tells a reader which project that directory belongs to.

## `description`

What this espalier represents, in general terms, for somebody who is about to work on
its rules:

```yaml
name: service-base
description: |
  An HTTP service in layers. Routes translate requests, features decide, and
  clients talk to the outside.

  Everything that varies between services is a feature.
```

Markdown, on one line or several. Say what the architecture is for and how its parts
relate, and leave the rules to the rules. Optional, and anything but a nonempty string
fails with `config_invalid_value`.

`espalier build` shows it at the top of the [guide in the espalier's
root](APPROVAL.MD#the-rules-map). A project that extends a base has no file there for the
base's rules, so its guide shows the description of every layer that has one, the base
first and the project's own last, each under the `name` of its configuration or, where
that has none, the `extends` that leads to it. A base's description reaches its projects
in this way alone: it does not become the description of a project that has none.

## `root`

The directory containing the espalier tree. Defaults to `espalier`.

The espalier root is invisible to matching. Rule modules are not themselves governed by the rules they define.

The value is a directory path, and is read as one: `espalier`, `./espalier` and `espalier/` all name the same place. A path naming the repository root itself is refused — every path would then be invisible, which is not a configuration with a meaning.

When [`extends`](#extends) is set, an absent local `root` directory is treated as an empty overlay rather than failing with `espalier_root_missing`.

## `extends`

Makes another espalier the shape of this one: every path the project may hold, and what each looks like. A shared architecture is distributed as a package or a sibling workspace directory, and each project keeps only its own member declarations, additions to the rules, and generated documentation. [Building on a base](#building-on-a-base) says what a project may add, and where the rest goes.

```yaml
name: my-app
extends: "@scope/react-framework/espalier"
```

`extends` is an optional single string, followed transitively (`base0 → … → local`); cycles fail with `extends_cycle`. Every extended target is an `espalier.config.yaml`:

- **Relative paths** (starting with `./`, `../`, `.` or `..`) resolve relative to the config file's directory; if the target is a directory, Espalier reads `espalier.config.yaml` inside it.
- **Package specifiers** resolve through Node module resolution anchored at the config file (for example, a base package exporting `"./espalier": "./espalier.config.yaml"`).

### Config inheritance

- `name`, [`description`](#description) and `.espalierignore` are local-only and never inherited.
- `root` and `skip` apply per layer when walking each layer's rule tree; omitting `skip` locally inherits the base's `skip`.
- `ignoreFiles`, `build.*` and `lint.*` inherit from the base when omitted locally and are overridable locally, except [`lint.released`](#lintreleased), which each project names itself. `ignoreFiles` always resolve against the consuming repository's root.
- `addons` compose in order (`base0 → … → local`), each path resolved relative to its own layer's config directory. Duplicate keys returned by `setup` across layers fail with `addons_key_conflict`, and initialized addons dispose in reverse order.
- Nested espaliers remain independent: a parent's `extends` does not reach its children.

### Layer merging

Layers merge into one virtual rule tree while each module keeps its physical location on disk for ESM imports. Cross-layer `instanceOf` resolves against the merged tree.

- **Matching virtual paths** merge monotonically on top of the base module: `guidance` appends, `lint` and `beforeRelease` run for every contributing layer, and enforcement flags (`abstract`, `optional`, `minMatches`, `targets`, `aggregate`, `instanceOf`, `groups`) can only tighten (weakening fails with `layer_weakens_base`). Presentation and scaffolding exports (`description`, `template`, `fold`, `referenceImplementation`) inherit when omitted and override when explicitly exported.
- **`needsApproval` does not travel.** It covers the repository it is written in, so only the project's own counts in the project. See [APPROVAL.MD](APPROVAL.MD#with-extends).
- **New virtual paths** are limited to what [Building on a base](#building-on-a-base) lists.

Generated documents from `espalier build` mark base-supplied directories as read-only using the `extends` label instead of linking into `node_modules/`. `espalier explain` names the layers each rule and directory module comes from. `espalier guard` writes marks strictly into the local espalier root.

### Building on a base

The espalier a command runs on is the **project**. Every espalier beneath it, reached
through `extends`, is a **layer**:

```text
service base → http → postgres → the team's own layer with src/jobs/ → the project
└───────────────────────────── layers ─────────────────────────────┘
```

A project fills its shape in, and nothing outside the shape exists in it:

| A project may | A project may not |
|---|---|
| create the files the tree admits | hold a path the tree does not admit |
| declare members of its patterns, and describe them | add a pattern, a constraint, or a name no pattern admits |
| add guidance and checks to a rule of the base; with [approval](APPROVAL.MD#rules) where the project asks for it | edit, replace or loosen one, or make an exception to it |

So the tree answers for every path, and an agent never has to guess which part of a project its template describes. The compiler enforces this: it takes no approval, and no revision to compare with. What a project adds outside the shape is `outside_base`, and what loosens or replaces a rule of the base is `layer_weakens_base`.

A module at a path the base declares merges with it. At a new path, a project may add one of these:

| Added module | Why it bypasses nothing |
|---|---|
| an [instance](INSTANCES.MD) of a base's contract | the contract still owns the path, and its checks run |
| a module inside a directory instance, for a path the contract declares | it adds to the contract's rule |
| a group declaration | it owns no file |
| the module of a [named level](INSTANCES.MD#directories-on-the-way), or of a directory on the way to a declaration | the contract still owns the directory |
| a directory module for a directory the base has without one | the directory already exists; `abstract = true` there only tightens |

A **layer** may also add to the shape where the layers beneath it are silent: a name no contract admits, a pattern that shares no name with one of theirs, a constraint, and, inside an instance, a module for a path the contract does not declare. It no more replaces a rule beneath it than a project does. An exception to such a rule, `instanceOf = null` at a name one of its patterns admits, and a pattern that overlaps one, even a broader one, are `layer_weakens_base`.

A module answers to every layer beneath its own, so one that any of them refuses is refused. The directory holding a `[segment](0..)` contract is [declared an instance](INSTANCES.MD#declaring-the-parent) by its own module, so an overlay may add that `instanceOf` where the base has none. Any other `instanceOf` added to or changed on a base's directory or rule is `layer_weakens_base`.

**What the shape leaves out.** A rule that a project should be free to leave out is left out of the base, or is `optional`. A base cannot stop a project from declaring members of an abstract contract, so one that ships a fixed list writes each member as a named rule, with no pattern beside them. [`.espalierignore`](#espalierignore) is outside the shape: Espalier does not look at what a project lists there, so a project can keep a scratch directory its base never admitted, and the committed file shows it to whoever reviews.

**A new version of a base may hold more.** A contract it adds makes names the project already declares follow it, and a path it drops is refused in the project. What does not fit then fails to compile or to lint, which is how the project learns of the new rule. The change that upgrades the base and mends the project can still be [checked against the revision before it](APPROVAL.MD#reading-a-revision). Changing `extends` itself, to leave a base or name another, is [always reported](APPROVAL.MD#in-a-project-with-a-base) by `lint --base`.

### A layer beside a project

A project that needs a path its base does not have writes a layer. Where several projects need it, the layer is a package of its own. Where one does, it can live in the project's repository. Here a project on `@acme/service` adds `scripts/`:

```text
espalier.config.yaml
layer/
├─ espalier.config.yaml
└─ espalier/
   ├─ ESPALIER.mjs
   └─ scripts/
      └─ [name].ts.mjs
scripts/
└─ seed.ts
src/…
```

```yaml
# layer/espalier.config.yaml
extends: "@acme/service/espalier"
```

```js
// layer/espalier/ESPALIER.mjs: adding architecture asks for approval
export const needsApproval = { rules: true };

// layer/espalier/scripts/[name].ts.mjs
export const guidance = "One task, run by hand with `node scripts/<name>.ts`.";
```

```yaml
# espalier.config.yaml
name: shop
extends: ./layer/espalier.config.yaml
```

The project has no rules of its own yet, so it has no `espalier/` folder. Its generated documents describe `scripts/` with the rest of the shape.

The layer has its own configuration, so it is a nested espalier: the project's tree does not have to admit `layer/`. The project's `lint` checks it by its rules alone beside the project, and with `--base` by its own `needsApproval`, so with the one above a new pattern in it asks for approval. `build` writes no documents there. A command run inside `layer/` takes it for a project; to check it by itself, name its rules and its configuration, as [A change to a base](APPROVAL.MD#a-change-to-a-base) shows.

## `.espalierignore`

Paths `espalier` does not govern, one per line, in a file beside `espalier.config.yaml`. Gitignore syntax — leading `!` negates, later patterns win, a trailing `/` matches directories only, `#` at the start of a line opens a comment, `[a-z]` is a character class and a backslash escapes. The patterns are read by the same code that reads [`ignoreFiles`](#ignorefiles), so a line means the same thing in both. A real name holding brackets, such as a Next.js `app/[slug]/` route, is written `app/\[slug\]/`, as in git.

This is the only escape from strict structural enforcement. Everything else in the repository must be owned by a structural rule or it is reported as `unexpected_path`.

**A repository is not expected to end up fully described**, and that is worth saying plainly because everything else here reads as though it were. Partial adoption is the normal state: `espalier adopt` exists to move one directory at a time, `espalier init --ignore-all` exists to put a whole tree out of scope while you start, and both would be incoherent if the tool claimed every file. What an exclusion means is *outside this project layout*, not *a place for work that does not fit elsewhere*. See [cli/build/README.MD](cli/build/README.MD#other-repository-paths) for how generated guidance accounts for those paths.

**The comments are the reason this is a file.** An exclusion without a reason is a decision nobody can review, and the two kinds are indistinguishable once written: `node_modules/` will never have a rule, while `src/legacy/` does not have one *yet*. Only the person excluding it knows which, and only a file with room to say so lets them.

```
# Not this project's architecture. Their shape is dictated by the tools
# that read them.
package.json
tsconfig.json

# Not described yet. Adopt one directory at a time; this list shrinking
# is what progress looks like.
src/legacy/
```

A comment introduces the entries beneath it, up to the next blank line. There are no trailing comments: `dist/ # build output` is a pattern containing a hash, matching a file nobody has, which is git's rule and a good one — a reason worth writing is a reason worth a line.

**`espalier build` reads those comments into the documentation it generates.** That is what makes the list reviewable: an agent opening a directory sees which materialized paths sit outside the project layout and why, in the same file that describes what belongs there. See [cli/build/README.MD](cli/build/README.MD#other-repository-paths). Nothing else in the repository is read this way — a comment in a `.gitignore` was written for git, by someone answering a different question, and quoting it into your architecture would put words in their mouth.

Ignored files are ungoverned, not exempt. No structural rule owns them, no constraint runs against them, and they cannot satisfy a required leaf. If a path is both required by a static leaf in the espalier and excluded, the configuration contradicts itself and `espalier` exits `2` rather than quietly passing.

`build` does not delete under an ignored path either. Generated documentation is identified by its provenance header rather than by its location, so a repository that keeps a copy of `espalier`'s output — a golden fixture, a vendored copy of another repository — holds files a run cannot tell from its own by looking. This file is where you say they are not this run's to sweep.

It also decides what is *not* a child espalier. See [Nested espaliers](#nested-espaliers).

**An ignored directory is never entered.** The patterns are consulted during the filesystem walk, not after it, so `node_modules/` costs one `readdir` rather than forty thousand. `build` looks inside one only as far as the first file, to list its pattern when there is one. This is the same behaviour git has, and it carries git's limitation with it: a negation cannot re-include something under a directory that was pruned. `!node_modules/keep/**` matches nothing, because nothing under `node_modules/` is ever looked at. Un-prune the parent first — see [the recipe below](#ignorefiles).

**Only a pattern naming the directory prunes it.** `dist/` and `dist` do; `dist/**` does not, because it says what is inside is ignored rather than that the directory is. Both report the same paths and the difference is otherwise invisible, which is why it is worth stating: `dist/**` is the form a negation can reach into, and `dist/` is the form that costs nothing to skip. A path that cannot be read is the other place it shows — see [Symlinks](#symlinks).

Most of this arrives written by `espalier init`. What you add by hand should be specific to this project, and a long list of those is a signal that the espalier describes less of the repository than it claims to.

A list this long is easy to let grow, and a growing one means the espalier describes less of the repository than it claims to. The comments are what keep that reviewable: each entry says why it is there, `build` puts those reasons in front of whoever reads the documentation, and an entry nobody can justify is one somebody can delete.

## `skip`

Required. Gitignore-syntax patterns relative to the espalier root, read by
the same code as [`.espalierignore`](#espalierignore), brackets included: the
rule directory `'[slug]'`, which declares a real `[slug]/`, is skipped with
`app/'\[slug\]'/`.
Matching directories are outside the rule tree: they are pruned without
inspecting their contents. Matching non-grammar files are omitted from
compilation.

```yaml
skip:
  - AGENTS.MD
  - AGENTS.md
  - CLAUDE.md
  - .git
  - .gitkeep
```

`init` writes these editable defaults and vendors the authoring contract to
`espalier/AGENTS.MD`. `.git` covers metadata directories and gitfiles;
`.gitkeep` covers empty-directory markers. Add tooling directories such as
`.claude/` or `.codex/` explicitly when they live beside rules. A bare name
matches at every depth. Dot-prefixed names follow the same rules as other names.

Omitting `skip` is an error. `[]` means no configured exclusions. The root
`.cache/` directory remains reserved for Espalier's bookkeeping. See [migrate](cli/migrate/README.MD) for upgrading existing configurations. A current config's list is left
alone. A customized authoring file (shipped sentinel removed) is left alone.

**Inspected grammar cannot be individually skipped.** A pattern hiding a
`.mjs` module or `ESPALIER.mjs` in an inspected directory is `skip_hides_grammar`.
An excluded directory may contain either: its contents are never inspected.
For example `tools/` excludes the whole subtree, whereas `tools/*.mjs` is
rejected when it hides a discovered module. Excluding a directory also prevents
negations from restoring its descendants; re-include the directory first.
Ignored symlinks are omitted before resolution, including broken links.

This is not `.espalierignore`. That file is the governed repository, and `build` quotes its comments into generated documentation. Skip is the espalier tree talking to its compiler about files that must live *inside* the definition so an agent finds them, and that are not themselves rules.

## `ignoreFiles`

Required. External files that define the filesystem Espalier receives as input.

```yaml
ignoreFiles:
  - .gitignore
```

Omitting the key is an error: an absent list is a question nobody answered. `[]` is the explicit decision to name none. `espalier init` writes `.gitignore` when the repository has one, and `ignoreFiles: []` under `--no-ignore-file`. [`espalier migrate`](cli/migrate/README.MD) inserts `[]` when an older config omitted the key, which is what omit used to mean — it does not invent a `.gitignore` the repository was never reading.

Paths are relative to the repository root and read in order using gitignore semantics. Matching paths are removed before Espalier discovers structure, nested configurations, or materialized `.espalierignore` exclusions. They do not appear in generated exclusion tables: from Espalier's perspective they are not repository paths at all.

When the root `.gitignore` is named, Espalier discovers nested `.gitignore` files as it enters directories. Their patterns are relative to the directory containing them, apply only below it, and override earlier files. A `.gitignore` beneath a directory excluded by these patterns is never discovered because the directory itself does not exist in Espalier's input.

Matching is implemented inside Espalier; no Git executable, index, global excludes, or repository metadata is consulted. Character classes, escapes, negation, anchoring, and directory rules follow gitignore syntax. Matching is deliberately case-sensitive on every platform because Git's `core.ignoreCase` is machine configuration, not repository input.

**A file named here must exist.** A missing one is `ignore_file_missing` and the run stops. The alternative — contributing nothing and carrying on — turns a typo or a deleted file into a repository that governs everything and reports thousands of paths, with the cause several steps removed from the symptom. A configuration that names a file is a configuration that depends on it. A base may name a file that only the projects extending it have: they inherit the list and read their own. The base itself is then checked [by its rules alone](APPROVAL.MD#a-change-to-a-base).

That is also why the key does not default to `.gitignore`. A default that must exist is a default that breaks every repository without one, and a repository without a `.gitignore` is unusual rather than wrong. `init` decides, once, and writes down what it decided; the config never assumes.

Every repository already maintains a list of paths that are not source: build output, dependency directories, caches, editor droppings. Keeping a second copy of it inside `espalier.config.yaml` would be a list that goes stale the first time someone adds a bundler, and staleness here is expensive — an entry missing from `espalier`'s copy is a directory it walks and a thousand paths it reports.

**It answers a different question from `.espalierignore`.** A `.gitignore` says what is a file in this repository; `.espalierignore` says which visible repository paths Espalier deliberately does not govern. The layers are sequential rather than merged, so an `.espalierignore` negation cannot restore a path hidden by an external ignore file.

`espalier init --no-ignore-file` writes an empty list for a repository that genuinely has none, and `--no-common-ignore` declines the entries `init` would otherwise write. See [cli/init/README.MD](cli/init/README.MD#--ignore-file-and---no-ignore-file).

**It does not cover files that are tracked on purpose.** `package.json`, `Cargo.toml`, `pnpm-lock.yaml` and `tsconfig.json` appear in no `.gitignore` anywhere, because they are meant to be committed — and they are also not architecture, so no rule should have to declare them. That list has no upstream to defer to; it is `espalier`'s own opinion, and `espalier init --lang` writes it into `.espalierignore` where you can read it. See [cli/init/README.MD](cli/init/README.MD#--lang).

One consequence worth knowing. A path your `.gitignore` names and your espalier requires is a contradiction, and contradictions are `ignored_required_path` — an error, not a silent winner. A repository that deliberately keeps something under an otherwise hidden directory must re-include it in the external ignore policy itself:

`espalier.config.yaml`:

```yaml
ignoreFiles:
  - .gitignore
```

`.gitignore`:

```
# Build output is hidden except for the committed public entrypoint.
dist/*
!dist/index.js
```

`dist/` cannot be used here because excluding the directory prevents any rule from reaching inside it. `dist/*` leaves the directory traversable, and the later negation restores the declared file.

The failure when you skip it is `ignored_required_path`, which names the leaf rather than the parent that shadowed it. Read it as: something above this path is pruned.

### What is ignored without being configured

Five kinds of path are invisible unconditionally, because `espalier` reporting on its own machinery is a bug rather than a finding:

- `espalier.config.yaml` itself
- every `.espalierignore` Espalier discovers
- every external ignore file Espalier reads, including nested `.gitignore` files
- the `root` directory
- every file `espalier build` generated

`.espalierignore` is configuration this run reads, so it is excluded as tool machinery.

External ignore files are on that list for the same reason the config is: they are configuration this run read. A project naming `.customignore`, or using a nested `.gitignore`, does not have to describe that control file structurally as well.

These cannot be un-ignored. Generated documentation is identified by its provenance header, not by path, because `build` distributes files through the tree rather than confining them to one directory.

Nor can a rule declare them. A static leaf, required or optional, whose path is one of these stops the run with `governs_machinery`, naming the module to delete. The path is never governed, so a required rule for it would report a file that is right there as missing, and an optional one would promise a check that never runs. A pattern that would also match one of them, such as `[name].yaml` beside the configuration, is not refused: the machinery is simply not among its members.

Git metadata follows explicit ignore policy. The shipped `.espalierignore`
contains `.git`, covering both files and directories at any depth. Removing
that entry makes metadata eligible like any other path. `skip` separately
controls metadata inside the rule tree. Linked worktrees remain isolated from
enclosing runs as described above; excluding their `.git` marker alone would
not exclude the checkout around it.

### What counts as a file

`espalier` walks the filesystem from the repository root. External ignore files first remove paths from that walk; `.espalierignore` then excludes visible paths from governance. Both layers prune matching directories before reading their contents.

Without either ignore layer, the walk still excludes linked worktrees. It enumerates `node_modules/` and build directories, and reports
undeclared files in them as `unexpected_path`.

Untracked files are candidates unless an external ignore file hides them. The file an agent created ten seconds ago is linted because it is there; Git's index has no bearing on the answer.

Every candidate is a file to be read, and reading means UTF-8. There is no binary detection and no extension list: a PNG handed to a rule arrives as the characters UTF-8 decoding produces, replacement characters and all. Rules match on paths, so a rule only sees what its own pattern claimed — and a directory of binaries is a directory to exclude, which is the same answer as for anything else nothing declares.

Nothing invokes Git. The command applies configured files directly with one
filesystem walk, so linting and generated documentation receive the same input
whether or not Git is installed. Global excludes are intentionally absent: a
machine-local path that must not affect checked-in output belongs in the
repository's own `.gitignore`.

### Symlinks

**A symlink is followed.** A link to a file is a file, a link to a directory is walked, and neither is a category of its own.

Skipping them would make a sixth thing invisible unconditionally, and it would be the only one invisible without anybody having decided so. For linting, a link is nothing more than a second path to something read. `espalier create` writes only a concrete path the caller requested, and follows a link in that path as the filesystem does. A link you do not want governed or written through is an `.espalierignore` entry, like everything else you do not want governed.

The consequence is worth stating plainly: **a link pointing outside the repository brings what it points at into the governed set.** Its content is linted under the path the link occupies, and a rule can `read` it there. That is the link's doing rather than `espalier`'s, and it is undone the way any other unwanted path is.

**A link onto a directory containing it is not followed.** A link to an ancestor otherwise re-enters everything above it, and again, until the kernel refuses at around forty levels of indirection — the walk terminates either way, but a single file under such a link is reported forty-one times before it does. Nothing is lost by cutting it: the directory it points at is one the walk is already inside.

**Two links onto the same directory are two directories**, and everything under them is governed twice, under both paths. Deduplicating would mean reporting a file under whichever path the walk happened to reach it by first, and directory listings are not returned in an order anything promises — the same repository would answer differently on two machines. Both paths exist; a repository that does not want both says so in `.espalierignore`.

**A link pointing nowhere is a failure**, as is a directory the walk cannot
read. These traversal failures stop lint before rules run, with
`unreadable_path`. A failure to capture a file's contents is retained in the
source snapshot and reported as `read_failed` if preparation or a rule reads
that file. A path absent from the snapshot instead produces `read_ungoverned`.

A path the rules exclude is never read, so it never fails this way. For a directory that means the *pruning* form: `vendor/` skips it unopened, while `vendor/**` ignores what is inside and still opens it to find out what that is. A directory you cannot read at all is excluded with `vendor/`.

## `lint.jobs`

The default maximum number of lint workers for this project:

```yaml
lint:
  jobs: 1
```

Accepts a positive safe integer or `auto`. Omitting `lint` or `lint.jobs`
selects `auto`, which uses up to four workers subject to available CPU
parallelism and the number of jobs. `lint` must be a mapping when present;
unknown keys are errors. Invalid values, including quoted numeric strings,
zero, fractions, and null, fail with `config_invalid_value`.

CLI `lint --jobs N` and API `check({ jobs: N })` override this default for the
entire invocation, including nested projects. An explicit `auto` also overrides
the config. Without an override, each nested project uses its own `lint.jobs`;
a parent's setting is not inherited. Projects run in turn, so their worker
pools do not overlap. Migration preserves an authored `lint` mapping and does
not insert one when absent.

Every worker runs addon `setup` once and owns its own resources. A TypeScript
program built there costs CPU time and memory for every worker. More workers
help when per-file work outweighs initialization; they can add cost with
little wall-time benefit when setup dominates. Compare `--jobs 1`, `2`, and
`auto` on representative lint runs, including memory use, then record the
appropriate default here. Put expensive transferable analysis in `prepare`,
which runs once per project; live compiler instances still belong in `setup`.

## `lint.released`

What a [`beforeRelease`](RELEASES.MD) compares the project with, its last release:

```yaml
lint:
  released: v*
```

| Value | The release is |
|---|---|
| with a `*`, such as `v*` or `cinema@*` | the nearest matching tag in the history of `HEAD` |
| another revision, such as `origin/main` | the commit where `HEAD` left it |
| a path ending in `.mjs`, relative to the project | what the module's default export returns for `{ root }`: a revision, or `null` for none yet |

Only `lint --base` reads it. It is needed where the espalier, or a base it extends, has
a `beforeRelease`, and without it that run stops with `released_unavailable`. What each
form means, and at which revision the setting itself is read, is
[RELEASES.MD](RELEASES.MD#what-counts-as-a-release). A base's own value is not
inherited, since tags and branches belong to one repository, and a parent's does not
reach a nested project. Another value, or a module outside the project, fails with
`config_invalid_value`.

In CI, `origin/main` is there and `main` names no branch, whatever the fetch depth. A
clone needs the full history with its tags, which `actions/checkout` does not fetch by
default:

```yaml
- uses: actions/checkout@v4
  with:
    fetch-depth: 0
```

`lint.bases`, which named a module that chose further revisions for `--base`, has been
removed, and is refused with `config_unknown_key`: what needs approval answers to
the one revision `--base` names, and `lint.released` is the other.

## `addons`

A path to a module providing shared preparation and worker-local resources.
The object returned by `setup` becomes each rule's `context.addons`.

```js
export async function prepare({ files, read }) {
  const paths = await files("src/**/*.ts");
  const sources = await Promise.all(paths.map(async path => [path, await read(path)]));
  return { graph: buildGraph(sources) };
}

export async function setup(prepared) {
  const graph = createGraphReader(prepared.graph);
  return {
    graph,
    async [Symbol.asyncDispose]() { await graph.close(); },
  };
}
```

Both hooks are optional and may be synchronous or asynchronous. The unsupported
`unobservedImplementationDependencies` export is rejected. `prepare(context)` runs once per project
in the coordinator. Its context has `root` (the absolute path to the governed
project root), `files(pattern)` and `read(path)`, both
asynchronous and limited to the full governed project, including for scoped
lint runs. Paths are project-relative. There is no current file, captures,
`emit`, or addon object during preparation. Rules own policy and findings.
`files(pattern)` returns sorted paths using the same glob matching as rule
contexts; `read(path)` requires an explicit path.

The addon module is imported in the coordinator and in each worker. Allocate
worker resources inside `setup`, so importing the module for preparation does
not allocate an extra service in the coordinator.

Preparation and lint use the same input snapshot. The result of `prepare`
must support structured cloning. Workers receive separate copies of ordinary
objects; `SharedArrayBuffer` storage is shared. Treat prepared data as immutable.
No serialization is required of the object returned by `setup`: it remains
local to its worker and may contain functions, compiler instances and handles.
Without `prepare`, `setup` receives `undefined`. Setup may return an object
or `undefined`; `undefined` and an absent setup hook both give rules an empty
addon object. Arrays, `null`, and primitive return values are rejected.
Prepared data is passed to setup, not automatically exposed as `context.addons`.

A [layer checked by its rules alone](APPROVAL.MD#a-change-to-a-base) has no files, so no
check runs and neither function is called.

Each participating worker calls `setup(prepared)` once. All workers must finish
setup successfully before any lint invocation starts. Within a worker, jobs run
sequentially and share its addon object. Different workers execute in parallel.
Addon answers must not depend on job assignment, previous calls, or rule order.
Cheap initialization belongs in `setup`; expensive transferable analysis belongs
in `prepare`. Live compiler instances that cannot be cloned remain worker-local.

Each surviving initialized worker runs disposal, including when a rule or
another worker fails. A worker that crashes or exits abruptly cannot run its
disposer. Espalier awaits `Symbol.asyncDispose`, or calls `Symbol.dispose`
when there is no asynchronous disposer. Setup owns resources until it returns;
a setup that throws must release resources it acquired before throwing.
Preparation should return data rather than retain resources needing disposal.
After disposal settles, the worker is terminated so leftover handles cannot
keep the command alive. A disposal failure is still reported.

Each nested project and each programmatic `check` has its own preparation and
worker lifetime. Worker-local addon state does not survive between projects
or runs. Coordinator imports follow the module-lifetime rules documented under
[`check`](API.MD#checkoptions), including Node's CommonJS module caching.
Tests using `runRule`, `runAggregate` or `runGroup` supply and dispose their own addon objects.

Read repository inputs through the supplied context and pass contents to helpers.
Neither preparation helpers nor worker addons should open governed source files
independently: that would bypass the run's consistent input snapshot. Import
ordinary implementation packages directly. Files those packages need to execute,
such as compiler libraries, remain their own implementation resources.

## `build`

| Key | Default | |
|---|---|---|
| `filename` | `AGENTS.MD` | name of the generated documentation file |
| `espalierGuidance` | `true` | include Espalier's operational guidance in generated root documents |

`filename` exists because tools disagree about what to call the file they read — `AGENTS.MD` is converging, but a project whose tooling wants `CLAUDE.md` changes one string rather than gaining a second output format.

Document placement follows the static structure and `fold = true` export
in `ESPALIER.mjs`. This keeps placement alongside the guidance it groups, and
lets `build`, `build --check`, and `adopt` agree about output locations. See
[cli/build/README.MD](cli/build/README.MD#folding-subtrees).

`build.inline` is rejected with migration guidance. Run `espalier migrate` to
remove it and preserve single-document output using root `fold: true`.

`espalierGuidance: false` omits the canned `Working with Espalier` introduction
from an outer root and the `Governance boundary` and `Architecture changes`
sections from a nested Espalier root. It does not remove provenance, project
structure, exclusions, guidance text, persistent `ESPALIER.mjs` prose, or guidance
about the generated document's edit target.

### Architecture changes

Whether an agent may change a rule on its own judgment or needs approval first
is not configuration. The espalier says so itself, with
[`needsApproval`](APPROVAL.MD) on the modules it covers; on the root directory module
it covers everything. `build.guidanceMode` is rejected with migration guidance:
`espalier migrate` removes it, and turns `fixed` into
`needsApproval = { rules: true }` on the espalier root's `ESPALIER.mjs`.

### Ownership

Generated files carry a provenance header, and that marker is what `espalier` uses to decide what it may delete, what to ignore while matching, and what it must not touch.

Files bearing the marker are regenerated and, when the espalier no longer produces them, removed — a stale document that keeps steering agents after its rule was deleted is worse than no document. The removal is confined to the paths this configuration governs: a marked file that is excluded is left where it is. An unmarked file at a planned generated output path halts the build rather than being overwritten; move its content into the corresponding `ESPALIER.mjs` and run again. First contact with a tool is not the right moment to lose your agent instructions.

## Errors

Everything in this document that fails — a missing config, an unknown key,
a missing `ignoreFiles` or `skip`, an addon that will not start, an
exclusion that contradicts a required file or named directory instance — is an operational failure.
`espalier` exits `2`. Findings emitted before a runtime failure may remain in
the output; they cannot establish conformance.

Every code is listed in [ERRORS.MD](ERRORS.MD).
