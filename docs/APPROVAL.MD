# Approval, and checking a change against a base revision

What in an espalier's repository needs a person's approval to change, what an agent
may do there without asking, and how a change is checked.

Three sentences carry the whole model:

1. A rule applies to everything it matches, unless a narrower pattern takes it
   or an exception says that it is one.
2. A project that extends a base follows the base's tree, and nothing outside
   that tree exists in it.
3. `needsApproval` says what does not change in this repository without a person's
   approval: rules, files, or both.

The second is the subject of [CONFIG.MD](CONFIG.MD#building-on-a-base), and the
others of this page. What may not break once it is released, such as a migration or
version 1 of an API, is a question for a rule's `beforeRelease`, and there the rule
decides: [RELEASES.MD](RELEASES.MD). `needsApproval` says "ask me first", and a
person decides.

```js
// espalier/ESPALIER.mjs: ask before the architecture changes
export const needsApproval = { rules: true };

// espalier/LICENSE.mjs: ask before the file changes
export const needsApproval = { files: true };

// espalier/src/experiments/ESPALIER.mjs: still being designed
export const needsApproval = { rules: false };
```

In that project an agent writes code, creates `src/features/billing/` under
`[feature]/` and describes it in a note of its own, all without asking. It asks
before it edits the rule for features, adds a folder no rule knows, or touches the
license.

## The two keys

| | Covers | Stays free |
|---|---|---|
| `rules: true` | the rule: everything its module exports, its guidance and description included, and what the module imports | the files it governs, and [members with their first note](#rules) |
| `files: true` | the [file](#files), or everything in the directory or declared group: editing, removing, adding | the rule, and notes on the files |

Each key answers one question, and neither says anything of the other. All four
combinations have a use: `{ files: true }` alone holds a file whose guidance and
checks may go on changing. Both are `false` where nothing states them.

"Approval" is a failing [`lint --base`](#checking-against-a-base-revision), which the
project lets through in its own way: espalier cannot tell from a diff who agreed to
it. Running `create`, `lint` and `build` never needs approval.

Any module of the espalier may export `needsApproval`: a directory's
`ESPALIER.mjs`, a rule, a constraint, an instance, a named level, or a group
declaration. It is an object with `rules`, `files` or both, each `true` or `false`,
and nothing else. Any other value is `module_invalid_export` in a rule module and
`malformed_node_description` in a directory module. `files` is for [one
thing](#files), so a pattern and a constraint take only `rules`. A grouping takes
none: it holds every file of its rule, so state it on the rule, or on one declared
group.

## A rule applies to everything it matches

A module at a name that a pattern beside it admits is an instance of that
pattern. It adds to the pattern's rule and cannot replace it:

```js
// espalier/src/features/[feature]/ESPALIER.mjs
export const guidance = "One feature.";

// espalier/src/features/billing/ESPALIER.mjs: an instance of [feature]/
export const guidance = "Billing talks to the payment provider.";
```

So a rule that needs approval is not bypassed by a more specific one that says nothing
about it. A rule that is meant to be separate says so:

```js
// espalier/tests/coverage.test.mjs.mjs
export const instanceOf = null; // not one of [name].test.mjs
```

It follows none of the pattern's rules. See
[INSTANCES.MD](INSTANCES.MD#members-and-exceptions).

## Which setting applies

Each key is looked up by itself: a module's own value, or else that of the nearest
module above it that states that key. A module that says only `files` leaves the
question of its rule to the directory. `espalier explain <path>` names the module
that decides each.

For a **rule**, that is its own module, then the directory modules above it. A
pattern does not pass its setting to its members, so a project chooses whether the
notes on them stay free:

```js
// espalier/src/features/[feature]/ESPALIER.mjs: the rule for every feature
export const needsApproval = { rules: true };

// espalier/src/features/ESPALIER.mjs: the notes on each feature stay free
export const needsApproval = { rules: false };
```

For a **file**, it is its own module, then a declared group it is in, then the
nearest directory above it. A pattern has no say about the files it matches, and
neither has a directory that exists once for each member of a pattern.

A module may ask for more than it inherits, freely. One that asks for less [takes
approval away](#taking-approval-away), which needs approval itself. A [nested
espalier](CONFIG.MD#nested-espaliers) starts at its own root with nothing that needs
approval, whatever its parent says.

Groups of different groupings overlap, so two declared groups could say opposite
things about one file: that the users set of release `0001` needs approval, and that
the files of release `0001` do not. Groups that could share a file must agree on
`files`, or compilation fails with `conflicting_approval`. A file that does not exist
yet counts. Each may say what it likes of its own rule.

## Rules

Where rules need approval, what is there does not change without it, and nothing
added escapes it. These additions are free, since the rules there hold for them:

- an instance of a contract;
- a module inside an instance, for a path the contract declares;
- a group declaration;
- the module of a named level, or of a directory on the way to a declaration;
- a directory module for a directory the espalier declares without one.

An added module may describe its member, add checks, and ask for more approval than
what it follows. These need approval:

- a new pattern, or a new constraint;
- a name no contract admits;
- the project's first module on a rule its base wrote: it is no member, and changes
  what that one rule says here;
- an exception, `instanceOf = null`;
- a `needsApproval` that asks for less than what the module would inherit.

An exception to a rule that needs approval, or a narrower pattern that takes names
from it, needs approval in a place that does not ask for any too: it is that rule
that stops applying.

Once merged, a member's note is a rule like any other and needs approval to
change. Guidance explains how the code is meant to move and does not follow
its details, so it seldom changes. Deleting a note and adding another in its
place, or renaming one, changes it.

`rules` says nothing about files. With it on `api.ts`, the rule is settled and
`src/api.ts` is edited as usual. An ordinary contract admits members with no
change to the espalier, so nothing here stops them; to keep a member list closed,
name the members and write no pattern beside them.

## Files

**`files: true` says that one thing does not change without approval.** Someone marks
it, and it holds from the next revision on.

| `files: true` on | Meaning |
|---|---|
| the file `LICENSE` | it is not edited, removed or renamed |
| the directory `scripts/` | nothing in it is edited, added or removed |
| the group `0003[ord=00]_users.sql` | its files do not change, and none joins or leaves |

Such a directory takes no new file, even where a pattern in it admits one or it
is still empty. A note on a file that is there is a matter of `rules`. A module nearer
the file may say `files: false`, and its files are free.

A pattern, a pattern directory, a recursive directory and a grouping are not
things, so `files` on one is refused, with either value: `false` would free nothing,
since a pattern has no say about its files. There are two ways to hold the files of a
pattern, and the message names both. `files: true` on the directory that holds them
covers them all, new ones included. A [`beforeRelease`](RELEASES.MD) lets new files
come and compares each with the last release. Whatever stands beneath a pattern exists
once for each member, so `files` is refused there as well: `[feature]/generated/` is
as many directories as there are features. Each is held by a module of its own, such
as `billing/generated/ESPALIER.mjs`.

To edit one such file, make the edit and have the finding approved. No setting
needs to change for that.

## Taking approval away

A file held by `{ files: true }` under a rule that is free to change would be held by
nothing, if a change could take the setting back and then edit the file. So **turning a
`true` off always needs approval**, for each key by itself and whatever the other says.
`lint --base` compares what needed approval at the revision with what needs it now, and
reports every way the answer became no:

| Change | Reported on |
|---|---|
| a `true` is edited to `false` or removed, or its module is deleted, moved or renamed | that module |
| a module nearer the rule or the file newly says `false` | the new statement |
| an exception, or a narrower pattern, takes names from a declared group whose files need approval | the exception or the pattern |
| a grouping, a pattern or a group declaration changes, and a file leaves its group | the group's module |
| an ignore file takes a file out of the espalier's sight | the module that asked for it |
| a new nested espalier takes files that needed approval, or whose rule did | its configuration |
| a nested espalier that asked for approval is removed or ignored | its configuration |
| `root` names another folder | the configuration, and each module that asked and is gone |

The code is `approval_removed`, or that of the finding the same module has already. A
file that joins is reported where an ignore file hides it in the same change, too.
Asking for the same approval in another place takes nothing away: a file whose
directory asks may drop its own statement.

## Beneath a recursive directory

A [recursive directory](MATCHING.MD#recursive-directories) is one contract at
any depth, and its [declared
instances](INSTANCES.MD#declaring-an-instance-at-depth) and [named
levels](INSTANCES.MD#directories-on-the-way) are written at their own paths.
The same order holds: a module's own setting, then that of the directories above it
where it is written. The contract's module and those of the directories inside it
speak for the contract's rules, and never for the files of an instance. Those
answer to the declared instances and levels on their real path, deepest first, and
then to the directories above the contract. So the files of `markets/` can be held or
freed as a whole by its own `ESPALIER.mjs`.

## With `extends`

**`needsApproval` covers the repository it is written in.** A base's is about the base's
own source, for whoever develops it. A project that extends the base does not
inherit it or answer to it. It says what needs approval among its own rules and files:
`{ rules: true }` in its own `espalier/ESPALIER.mjs` covers every note and declaration
it writes, and `{ files: true }` on a module of its own holds a file the base describes.

What a base decides for its projects is their shape. It needs no approval, since a
project that steps outside does not compile:
[CONFIG.MD](CONFIG.MD#building-on-a-base) says what a project may add, and how a
layer adds the rest. A base that wants something to hold in every project's
file, such as a compiler option, states a check for it. A
[`beforeRelease`](RELEASES.MD) is such a check: it is part of the rule, so it reaches
the projects, and each names its own release.

## What agents read

There are two maps, one for each kind of work:

| Working on | Reads | Marks |
|---|---|---|
| code | the project map, in the generated documents | 🔒 files that need approval, 🔓 files beneath them that do not |
| rules | [the rules map](#the-rules-map), in `espalier/AGENTS.MD` | 🔒 rules that need approval, 🔓 rules beneath them that do not |

The marks are the same and never meet: each map is about one of the two, in a
document of its own, and says which in a line below it. A mark stands where the answer
changes, and what is beneath it follows. The project map says nothing of rules, since
beside code that would read as "do not touch" in the places where the work belongs.
Where a rule needs approval, each document says in one line to read the rules map
before changing a rule, the root's in its working guidance.

`espalier explain` answers for one path, with `needsApproval` for its rule and its
file, and `decidedBy` with the module that decides each. Computed guidance receives
[`needsApproval`](TYPES.MD#guidance).

### The rules map

`espalier build` writes it at the top of the guide in the espalier's root:

```text
espalier/            🔒
└─ src/
   ├─ experiments/   🔓
   └─ legacy.ts.mjs  🔓
```

It lists the rules where the answer changes and the directories on the way to
them. Anything that is not listed follows the folder above it, so declaring a member
leaves the map as it is. Four or more members of one pattern that differ in the same
way are one row, `members of [n=00].md.mjs that say so`, which does not count them:
one more leaves the map alone too. What `files` says is not in it. An espalier where no
rule needs approval, and without a base, has one sentence instead.

Above the map stands what the espalier and each layer beneath it
[represent](CONFIG.MD#description), where they say so.

**Under a base the map shows where the shape is open too.** The base's rules have no file
in the project, so the map draws the tree of all layers as one:

```text
espalier/                                    🔒
├─ src/
│  ├─ features/                              🔓
│  │  └─ [feature]/
│  │     ├─ logic/[module].ts.mjs
│  │     └─ ui/[component].{anchors.ts,tsx}.mjs
│  └─ shared/modules/[module].ts.mjs
└─ tests/
   ├─ browser/[name].spec.ts.mjs
   └─ unit/ (mirrors src/)
```

It lists each pattern of the layers beneath the project, a file's or a directory's, and
the directories on the way to it. Those are the places where a person picks a name. A
path with a fixed name, a member and a constraint are not places, so adding a file or
declaring a member leaves the tree as it is. It stays short in three ways:

- A directory that leads to one row, and has no mark, shares that row.
- File patterns of one directory that take the same name share a row.
- A directory whose places are all, by name, places of another directory as well
  mirrors it, and its places are not listed again. It takes at least two to mirror. The
  directory with more places is the one listed, or the first by name.

The marks in the tree are the project's own, as above. They are about changing a rule:
adding a member with its first note is free under 🔒 too. Where a place lies in files
that need approval, a line below the tree says that a new file there does. The rest of
the section names the base, says what else a project may add and what belongs in a
layer, and names the command that prints the full layout, `espalier explain .`.

[Nested espaliers](CONFIG.MD#nested-espaliers) are named below the map. Each has a
map of its own, and this one says nothing of their rules.

The guide around it is the same text in every project; see
[AUTHORING.MD](AUTHORING.MD) for who writes which part, and for a project whose
`skip` leaves no place for it.

## Checking against a base revision

```bash
espalier lint --base origin/main   # what this branch changes, in CI
espalier lint --base HEAD          # what the working tree changes, while working
```

`--base` names a git revision. Lint then also reads the repository as it was
there and reports everything that needs approval and changed between it and the
working tree, uncommitted edits included. Each change is judged by the settings at that
revision, so a change cannot free what it edits. The same run asks each
[`beforeRelease`](RELEASES.MD) what is new since the revision.
Without `--base`, lint never consults git.

| Issue | When |
|---|---|
| `rule_changed` | a module whose rule needs approval, or a repository file it imports, changed or was removed |
| `rule_added` | a module was added where rules need approval, or takes names from a rule that does, and is not one of the [free additions](#rules); the message says why |
| `file_changed` | a file that needs approval changed, was removed or renamed, or one joined a directory or group whose files do; `added` tells the last apart |
| `approval_removed` | a rule or a file that needed approval no longer does, by [a change that took it away](#taking-approval-away) |
| `config_changed` | in `espalier.config.yaml`, `extends` or `root` changed where the revision extends a base; or, while anything needed approval, `extends`, `root`, `addons` or [`lint.released`](CONFIG.MD#lintreleased) changed, or the module `lint.released` names or a file it imports |
| `untraceable_import` | a module whose rule needs approval, or a repository file it imports, imports a computed path |
| `debt_added` | an error was [recorded as debt](cli/lint/README.MD#recording-debt), whatever needs approval: see [Debt](#debt) |

They are errors, and name the revision as `base` in their metadata. Each is
[`approvable`](RELEASES.MD#approval-in-a-commit-gate) in JSON output but
`untraceable_import`, which every run reports until the import is mended. A module
issue sits on the module, with `module` and `decidedBy`, the module whose export
decided it. A repository file that such modules import is reported once, on
that file, with `via`, the importing `modules`, and `decidedBy`. A file issue
sits on the file, with `decidedBy`, `deleted` and `added`. Path arguments scope
them like any other issue.

A module is compared together with every repository file it imports by a
relative path, followed transitively, because a rule changes when a
helper it imports does. An imported file counts when its own content changed
or it was deleted; one a module merely stopped or started importing is part of
that module's own change. Rules also receive the configured addons module, so
that module and its imports count as part of every rule that needs approval. Packages and
`node:` built-ins are not followed: their versions are the lockfile's to pin.
A module that computes an import path cannot be followed, so one whose rule needs
approval must import by literal paths, and one that does not is reported. A file a
module reads directly while it loads, rather than importing, is invisible to
the check; a rule that needs approval depends only on what it imports.

A file that needs approval is compared by git's object id for its working-tree content,
computed with the repository's own filters, so a line-ending conversion is not
an edit. Only files tracked at the revision count as there.

What counts as approval is the project's decision. A typical setup runs the
check on every pull request, and requires a review from the owners of the area
before a failing check may be overridden:

```yaml
- uses: actions/checkout@v4
  with:
    fetch-depth: 0 # the revision, and the tags a beforeRelease compares with
- run: npx espalier lint --base origin/main
```

### Debt

A marker that [records an error as debt](cli/lint/README.MD#recording-debt) lets the
run pass, so adding one always needs approval. No setting asks for it or turns it off.
`debt_added` is reported on the marker's line, with the marker's `code` and
`reason` and the `base` in its metadata. Removing debt is free.

Debt is compared for each file and code, line markers and file markers apart. Moving
the line, or rewording the reason, adds none. Debt that moves to another
file, a renamed one included, is new there and is reported again. One debt paid and
another with the same code taken on in the same file count as no change. What the
revision recorded is read from its files in git, so where it had no espalier yet
every debt is new.

### In a project with a base

`lint --base` covers the project's own files and rules, by what the
project itself asks approval for:

| Change | Reported |
|---|---|
| `extends` or `root` in a configuration that extends a base, whatever needs approval | `config_changed` |
| `extends` where there was none | `config_changed`, only while something needs approval |
| a module of the project, the first one on a base's rule included | by the project's own settings, as without `extends` |
| a released file that a base's `beforeRelease` holds | with the code that rule gives |
| anything in a base: its rules, configuration, addons, or the files they import | no |
| the installed version of the package `extends` names | no |

`extends` and `root` are what hold the project to its shape, so leaving it is never
silent: removing `extends`, naming another base, and reading the rules from another
folder all ask for approval. So does putting a [layer](CONFIG.MD#a-layer-beside-a-project)
between a project and its base, which changes the shape as well. The message gives the
old value and the new one. Where the project's rules do not compile any more without
the base, the change is reported beside the error that stops the run.

A base is the source code of whoever develops it, however `extends` reaches it: a
package, a linked workspace package, or a folder by a relative path. An
espalier that develops a base runs [a `lint --base` of its
own](#a-change-to-a-base). A repository that wants a second reader for changes to
its base requires a review on that folder.

What the project's own rules import is the project's wherever it lies
under the project's root, a base's folder there included. A file outside the
root is not followed.

Starting or stopping to extend a base is one change, to `extends`; the modules
that arrive or leave with it are not reported one by one.

### A change to a base

Every espalier beneath a project is a layer. It has no files to check, so it is
checked by its rules alone, naming its rule tree and its configuration from its own
folder:

```bash
espalier lint espalier espalier.config.yaml               # its rules
espalier lint --base main espalier espalier.config.yaml   # and what changed in them
```

Naming both is what says that it is a layer. Any other command run on it takes it
for a project, and refuses what it adds to its own bases as `outside_base`; one
that names a `.gitignore` only its projects have in `ignoreFiles` stops with
`ignore_file_missing`. The run with `--base` compiles the layer and the revision and
reports by the layer's own settings: the rules that need approval and changed, and its
configuration. It reads no project file, runs no check and loads no
[addon](CONFIG.MD#addons), and says so. A file outside the rules that such a rule
imports is part of it, and is reported when it changes. `files` is not checked and
no `beforeRelease` runs, since the files are elsewhere. A rule module may import
from the rest of the repository, as one inside a package often does.

Run it once for each layer that has a configuration. A layer that lies inside a
project's folder is found by the project's own `lint`, which checks it in this way
beside the project, with `--base` too. `build` writes no documents in it.

### Reading a revision

The revision's tracked files are written to a temporary directory and read as a
repository of their own. The project's installed packages, every `node_modules`
at or above it, are linked around them, and so are the working tree's other
git-ignored entries at the top of the project's folder, such as build output a package
imports by its own name. Ignored files deeper in it, or elsewhere in the repository,
are not there: a rule that imports `packages/tokens/dist/index.js` cannot be read at a
revision, in a layer that lies in such a package too. Let it import a file that is
committed, or the source. A base that a relative `extends` reaches in the same
repository is read from the same commit, and so is the rest of the repository where a
rule module imports from it; one extended by package name is the installed one on both
sides.

Both sides are read by the installed espalier, which reads an older revision as
it was written, so the change that upgrades it is checked like any other:

- `pin`, `version`, `build.guidanceMode` and `build.inline` are ignored.
- The exports that [`migrate`](cli/migrate/README.MD#needsapproval) rewrites are
  read by its table, and a name beside a pattern that said nothing as the
  exception it was. What the table leaves to a person is read as the stricter
  thing. An espalier whose rules need approval therefore approves its upgrade once.
- A placeholder directory's module that nothing reads, and a static directory's
  module that writes a directory another way, such as `'src'/` beside `src/`,
  have no effect.
- Where the bases refuse what the project declared then, the revision is read as
  if no base limited it, so one change can upgrade a base and mend the project.
  The working tree is always held to its shape.

Anything else that keeps the revision from being read stops the run with
`base_unreadable`: no git, a revision that is not there, or a module the installed
version cannot load. Where such a module imports a file that the working tree has and
the revision does not, the message names the file. In a revision with no configuration
nothing needs approval.

### One revision

`--base` names one revision: what the change is being merged into, which only the
caller knows. It is refused when given twice. Compared with an older revision as well,
such as the last release, an approved edit to a file would be reported again on
every change until the next release. What has to be compared with the release says so
in a rule, whose [approved findings last](RELEASES.MD#when-it-runs-and-approval).

## Guarding a piece of work

Settings usually describe a project for good. They can also fence one piece of
work for its duration: an agent building a feature gets the whole repository's
guidance, while everything the feature has no business touching is closed.
[`espalier guard`](cli/guard/README.MD) writes such a fence and
[`espalier unguard`](cli/unguard/README.MD) takes it back:

```bash
espalier guard --close . --open src/components/Checkout/ --open src/router.ts
git add -A
git commit -m "Guard the checkout work"
# the agent builds the feature, checking with:
espalier lint --base <guard commit>
espalier unguard
git commit -am "Lift the guard"
```

The guard closes the whole repository here and opens what the work needs, down
to one file, whether or not it exists yet. Inside an opening files may change
and rules may not: a feature works within the architecture. One guard is in
place at a time, and lint reports one left behind as `guard_in_place`.

A guard closes files, directories and declared groups. A pattern is closed by the
directory that holds it. A guard says nothing to a [`beforeRelease`](RELEASES.MD),
which runs as it does without one.
