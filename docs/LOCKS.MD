# Protection, append-only collections, and the shape a base gives

What does not change in an espalier's repository, what an agent may do there
without asking, and how a change is checked.

Four sentences carry the whole model:

1. A rule applies to everything it matches, unless a narrower pattern takes it
   or an exception says that it is one.
2. A project that extends a base follows the base's tree, and nothing outside
   that tree exists in it.
3. `protection` says what does not change in this repository without approval:
   nothing, the rules, or the rules and their files.
4. `appendOnly` says that a collection grows: new members may come, and old ones
   do not change.

The second is the subject of [CONFIG.MD](CONFIG.MD#building-on-a-base), and the
others of this page.

```js
// espalier/ESPALIER.mjs: the architecture is settled
export const protection = "locked";

// espalier/LICENSE.mjs: the file is finished
export const protection = "frozen";

// espalier/src/experiments/ESPALIER.mjs: still being designed
export const protection = "open";

// espalier/migrations/[number=0000]_[name].sql.mjs: a merged migration never changes
export const appendOnly = true;
```

In that project an agent writes code, creates `src/features/billing/` under
`[feature]/`, describes it in a note of its own, and adds the next migration,
all without asking. It asks before it edits the rule for features, adds a
folder no rule knows, or touches a migration that is already merged.

## The three values

| | Change a rule | Change a file | Add a member and its first note |
|---|---|---|---|
| `"open"`, the default | free | free | free |
| `"locked"` | approval | free | free |
| `"frozen"` | approval | approval | approval |

Each value is stricter than the one before it. "Rule" is everything a module
exports, its guidance and description included. "Approval" is a failing
[`lint --base`](#checking-against-a-base-revision), which the project lets
through in its own way: espalier cannot tell from a diff who agreed to it.

Any module of the espalier may export `protection`: a directory's
`ESPALIER.mjs`, a rule, a constraint, an instance, a named level, or a group
declaration. `"frozen"` is for [one thing](#frozen-files), so a pattern and a
constraint take only the other two. Any other value is `module_invalid_export` in
a rule module and `malformed_node_description` in a directory module. A grouping
takes none: it holds every file of its rule, so set `protection` on the rule, or
on one declared group.

Running `create`, `lint` and `build` never needs approval.

## A rule applies to everything it matches

A module at a name that a pattern beside it admits is an instance of that
pattern. It adds to the pattern's rule and cannot replace it:

```js
// espalier/src/features/[feature]/ESPALIER.mjs
export const guidance = "One feature.";

// espalier/src/features/billing/ESPALIER.mjs: an instance of [feature]/
export const guidance = "Billing talks to the payment provider.";
```

So a protected rule is not bypassed by a more specific one that says nothing
about it. A rule that is meant to be separate says so:

```js
// espalier/tests/coverage.test.mjs.mjs
export const instanceOf = null; // not one of [name].test.mjs
```

It follows none of the pattern's rules. See
[INSTANCES.MD](INSTANCES.MD#members-and-exceptions).

## Which setting applies

A module's own `protection`, or else that of the nearest directory module above
it that has one. With none, it is `"open"`. `espalier explain <path>` names the
module that decides.

A pattern does not pass its setting to its members, so a project chooses whether
the notes on them stay free:

```js
// espalier/src/features/[feature]/ESPALIER.mjs: the rule for every feature
export const protection = "locked";

// espalier/src/features/ESPALIER.mjs: the notes on each feature stay free
export const protection = "open";
```

A file takes the setting of its own module, else of a declared group it is in,
else of the nearest directory above it. A pattern's setting is about its rule and
never about the files it matches, and neither is that of a directory that exists
once for each member of a pattern.

A module may set a stricter value than it inherits, freely. In a locked or
frozen place, a looser one needs approval, and so does removing or loosening a
setting that is there, because both change a finished rule. A
[nested espalier](CONFIG.MD#nested-espaliers) starts open at its own root,
whatever its parent sets.

Groups of different groupings overlap, so two declared groups could say
opposite things about one file: the users set of release `0001` frozen, and
release `0001` open. Groups that could share a file must agree, or compilation
fails with `conflicting_protection`. A file that does not exist yet counts.

## What locked means

What is there does not change, and nothing added escapes it. These additions
are free in a locked place, since the rules there hold for them:

- an instance of a contract;
- a module inside an instance, for a path the contract declares;
- a group declaration;
- the module of a named level, or of a directory on the way to a declaration;
- a directory module for a directory the espalier declares without one.

An added module may describe its member, add checks, and be stricter than what
it follows. These need approval:

- a new pattern, or a new constraint;
- a name no contract admits;
- the project's first module on a rule its base wrote: it is no member, and changes
  what that one rule says here;
- an exception, `instanceOf = null`;
- a `protection` looser than what the module would inherit.

An exception to a locked rule, or a narrower pattern that takes names from it,
needs approval in an open place too: it is the locked rule that stops applying.

Once merged, a member's note is a rule like any other and needs approval to
change. Guidance explains how the code is meant to move and does not follow
its details, so it seldom changes. Deleting a note and adding another in its
place, or renaming one, changes it.

A lock says nothing about files. A locked `api.ts` rule fixes the rule, and
`src/api.ts` is edited as usual. An ordinary contract admits members with no
change to the espalier, so no lock stops them; to keep a member list closed,
name the members and write no pattern beside them.

## Frozen files

**`"frozen"` says that one thing does not change.** Someone marks it, and it holds
from the next revision on.

| `"frozen"` on | Meaning |
|---|---|
| the file `LICENSE` | it is not edited, removed or renamed |
| the directory `scripts/` | nothing in it is edited, added or removed |
| the group `0003[ord=00]_users.sql` | its files do not change, and none joins or leaves |

A frozen directory takes no new file, even where a pattern in it admits one or it
is still empty, and no first note on a member. A module nearer the file may say
`"open"` or `"locked"`, and its files are free.

A pattern, a pattern directory, a recursive directory and a grouping are not
things, so freezing one is refused, and the message names
[`appendOnly`](#append-only-collections). Whatever stands beneath a pattern exists
once for each member, so it is refused there as well: `[feature]/generated/` is as
many directories as there are features. Each is frozen by a module of its own, such
as `billing/generated/ESPALIER.mjs`.

To edit one frozen file, make the edit and have the finding approved. No
setting needs to change for that.

## Append-only collections

`appendOnly = true` on a pattern holds each of its members fixed once it is
merged, and lets new ones come:

| On | A member is | An old one |
|---|---|---|
| a file pattern, `[number]_[name].sql` | a file | is not edited, removed or renamed |
| a pattern directory, `releases/v[release=0+]/` | a directory | the same for every file in it, and none is added |
| a grouping, `appendOnly: true` in `groups` | a group | the same for each of its files, and none is added |

The unit matters. With append-only files, `0003_03_users.sql` may join the steps
of migration `0003`. With append-only groups it may not, since that migration
exists already.

It says how a collection works, in any repository that has it, so it is part of
the rule, like `abstract`, and separate from `protection`: a base states it and
every project that extends it follows. A layer or a project may add it to a base's
pattern and never take it away. No member can be let out: one that has to change is
edited, and the finding is approved.

It is refused on a name that is not a pattern, and on a recursive directory,
`[segment]+/`, whose members lie inside one another: a new directory beneath an old
one would be a new member and a change to an old one. A pattern inside it may say
it, and its members are files.

A thing that is finished when someone says so, and not when it is merged, is not
append-only. Release notes are edited until they are published, so each is
[frozen](#frozen-files) by its own module then.

### What counts as old

**A member is old once it is on the main branch**, as far as the current branch has
taken it in. The configuration names that branch:

```yaml
lint:
  main: origin/main
```

`lint --base` looks for old members, and for the rules that make them so, in the
commit where `HEAD` left [`lint.main`](CONFIG.MD#lintmain). So a new migration is
written, committed and corrected as often as its branch needs, and is fixed once it
is merged. The tip of the main branch would not do: a branch behind it would seem to
delete every member it has not seen.

Without `lint.main`, with one that names no commit, or in a shallow clone that holds
no commit the two have in common, `lint --base` stops with `main_unavailable`. It
does not try another revision, since each gives a different answer.

### What counts as a change

**An old member is reported when it changed since the revision `--base` names**, as a
frozen file is. The two questions are separate: the main branch says what is old, and
`--base` says since when. Say that an edit to a merged migration was approved and
committed on a branch:

| Run | Reports |
|---|---|
| `lint --base HEAD`, in the hook of a later commit | nothing, until the migration changes again |
| `lint --base origin/main`, on the pull request | the edit, for whoever approves the merge |

A file that is again as the main branch had it is no change, whatever `--base` names,
so undoing an approved edit is free. What the main branch has gained or changed since
this one left it is never this one's change either. And where `--base` names something
older, such as the last release, a merged member it does not know yet is still held.

### What the check does not see

**An edit pushed straight to the main branch is not seen by a later check.** `HEAD`
is the main branch then, and is compared with itself. A commit hook that runs
`lint --base HEAD` sees it before it is committed, and so does a check on a pull
request before it is merged.

**A project that moves to another folder of its repository starts again.** The commit
the branch left the main branch at has nothing at the new path, so until the move is
merged every member there counts as new, and a change to one is not reported. Merge
the move by itself.

## Beneath a recursive directory

A [recursive directory](MATCHING.MD#recursive-directories) is one contract at
any depth, and its [declared
instances](INSTANCES.MD#declaring-an-instance-at-depth) and [named
levels](INSTANCES.MD#directories-on-the-way) are written at their own paths.
The same order holds: a module's own setting, then that of the directories above it
where it is written. The contract's module and those of the directories inside it
speak for the contract's rules, and never for the files of an instance. Those
answer to the declared instances and levels on their real path, deepest first, and
then to the directories above the contract. So `markets/` can be frozen or opened as
a whole by its own `ESPALIER.mjs`.

## With `extends`

**`protection` covers the repository it is written in.** A base's guards the base's
own source, for whoever develops it. A project that extends the base does not
inherit it or answer to it. It protects its own rules and files, or leaves them
open: `"locked"` in its own `espalier/ESPALIER.mjs` covers every note and declaration
it writes, and `"frozen"` on a module of its own holds a file the base describes.

What a base decides for its projects is their shape. It needs no lock and no
approval, since a project that steps outside does not compile:
[CONFIG.MD](CONFIG.MD#building-on-a-base) says what a project may add, and how a
layer adds the rest. A base that wants something to hold in every project's
file, such as a compiler option, states a check for it.

`appendOnly` is part of the shape and does reach the projects, and each names its own
`lint.main`.

## What agents read

There are two maps, one for each kind of work:

| Working on | Reads | Marks |
|---|---|---|
| code | the project map, in the generated documents | ❄️ where a freeze begins, ☀️ where one ends, `(append-only)` on a pattern |
| rules | [the rules map](#the-rules-map), in `espalier/AGENTS.MD` | open or locked |

The project map shows no locks. Beside code, a lock mark would read as "do not
touch" in the places where the work belongs. Where something is protected, each
document says in one line to read the rules map before changing a rule, and the
root's instructions say what needs approval, and what an append-only collection
allows.

`espalier explain` answers for one path, with `protection` and `protectedBy`
for its rule, `files` for the file where that differs, and `appendOnly` for the
collections that hold it. Computed guidance receives
[`protection`](TYPES.MD#guidance).

### The rules map

`espalier build` writes it at the top of the guide in the espalier's root:

```text
espalier/              locked
└─ src/
   ├─ experiments/     open
   └─ legacy.ts.mjs    open
```

It lists the places where the answer changes and the directories on the way to
them. Anything that is not listed follows the folder above it, so declaring a member
leaves the map as it is. Four or more members of one pattern that differ in the same
way are one row, `members of [n=00].md.mjs that say so`, which does not count them:
freezing one more finished file leaves the map alone too. A frozen rule is listed as
locked, since the answer for the rule is the same. An espalier with nothing
protected and no base has one sentence instead: every rule is open.

Under a base the map shows the project's own protection. It then names the base that
gives the project its shape, and says what may be added to it, what of that needs
approval where rules are locked, and that anything else belongs in a layer.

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
there and reports every protected thing that changed between it and the working
tree, uncommitted edits included. Each change is judged by the settings at that
revision, so a change cannot unlock what it edits. [Append-only
collections](#what-counts-as-old) are checked in the same run, where the main branch
says which members are old.
Without `--base`, lint never consults git.

| Issue | When |
|---|---|
| `locked_module_changed` | a locked or frozen module, or a repository file it imports, changed or was removed |
| `locked_directory_changed` | a module was added in a locked or frozen place, or takes names from a protected rule, and is not one of the [free additions](#what-locked-means); the message says why |
| `locked_config_changed` | in `espalier.config.yaml`, `extends` or `root` changed where the revision extends a base; or, while anything was protected, `extends`, `root`, `addons`, `lint.main` or [`lint.bases`](#choosing-the-bases) changed, or the module `lint.bases` names or a file it imports. A change to `lint.main` is reported beside an append-only collection too |
| `untraceable_import` | a locked module, or a repository file it imports, imports a computed path |
| `frozen_file_changed` | a frozen file changed, was removed or renamed, or a file joined a frozen directory or group; `added` tells the last apart |
| `append_only_changed` | a file of an old member of an append-only collection changed, was removed or renamed, or a file joined an old directory or group |

They are errors, and name the revision as `base` in their metadata. A module
issue sits on the module, with `module` and `lockedBy`, the module whose export
decided it. A repository file that locked modules import is reported once, on
that file, with `via`, the importing `modules`, and `lockedBy`. A file issue
sits on the file, with `frozenBy`, `deleted` and `added`, or for an append-only one
`appendOnlyBy`, `unit`, `deleted`, `added` and `main`. Path arguments scope
them like any other issue.

A module is compared together with every repository file it imports by a
relative path, followed transitively, because a locked rule changes when a
helper it imports does. An imported file counts when its own content changed
or it was deleted; one a module merely stopped or started importing is part of
that module's own change. Rules also receive the configured addons module, so
that module and its imports count as part of every locked rule. Packages and
`node:` built-ins are not followed: their versions are the lockfile's to pin.
A module that computes an import path cannot be followed, so a locked module
must import by literal paths, and one that does not is reported. A file a
module reads directly while it loads, rather than importing, is invisible to
the check; a locked module depends only on what it imports.

A frozen file is compared by git's object id for its working-tree content,
computed with the repository's own filters, so a line-ending conversion is not
an edit. Only files tracked at the revision are frozen there.

What counts as approval is the project's decision. A typical setup runs the
check on every pull request, and requires a review from the owners of the area
before a failing check may be overridden:

```yaml
- uses: actions/checkout@v4
  with:
    fetch-depth: 0 # append-only collections need the commit this branch started from
- run: npx espalier lint --base origin/main
```

### In a project with a base

`lint --base` covers the project's own files and rules, by the project's own
protection:

| Change | Reported |
|---|---|
| `extends` or `root` in a configuration that extends a base, whatever is protected | `locked_config_changed` |
| `extends` where there was none | `locked_config_changed`, only while something is protected |
| a module of the project, the first one on a base's rule included | under the project's own protection, as without `extends` |
| a member of a base's append-only collection | `append_only_changed` |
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

What the project's own locked modules import is the project's wherever it lies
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
reports by the layer's own protection: the locked rules that changed, and its
configuration. It reads no project file, runs no check and loads no
[addon](CONFIG.MD#addons), and says so. A file outside the rules that a locked one
imports is part of them, and is reported when it changes. Freezes and append-only
collections are not checked, since the files are elsewhere. A rule module may import
from the rest of the repository, as one inside a package often does.

Run it once for each layer that has a configuration. A layer that lies inside a
project's folder is found by the project's own `lint`, which checks it in this way
beside the project, with `--base` too. `build` writes no documents in it.

### Reading a revision

The revision's tracked files are written to a temporary directory and read as a
repository of their own. The project's installed packages, every `node_modules`
at or above it, are linked around them, and so are the working tree's other
git-ignored top-level entries, such as build output a package imports by its own
name. A base that a relative `extends` reaches in the same repository is read
from the same commit, and so is the rest of the repository where a rule module
imports from it; one extended by package name is the installed one on both
sides.

Both sides are read by the installed espalier, which reads an older revision as
it was written, so the change that upgrades it is checked like any other:

- `pin`, `version`, `build.guidanceMode` and `build.inline` are ignored.
- The exports that [`migrate`](cli/migrate/README.MD#protection) rewrites are
  read by its table, and a name beside a pattern that said nothing as the
  exception it was. What the table leaves to a person is read as the stricter
  thing. A locked espalier therefore approves its upgrade once.
- A placeholder directory's module that nothing reads, and a static directory's
  module that writes a directory another way, such as `'src'/` beside `src/`,
  have no effect.
- Where the bases refuse what the project declared then, the revision is read as
  if no base limited it, so one change can upgrade a base and mend the project.
  The working tree is always held to its shape.

Anything else that keeps the revision from being read stops the run with
`base_unreadable`: no git, a revision that is not there, or a module the
installed version cannot load. A revision with no configuration protects
nothing.

### Choosing the bases

`--base` names one revision: what the change is being merged into, which only
the caller knows. Which other revisions the change must also answer to is the
project's own policy, such as its last release, a release branch, or a tag
for each package, so espalier does not guess it from a versioning scheme.
`lint.bases` in `espalier.config.yaml` names a module that decides:

```js
// tools/espalier-bases.mjs
import { execFileSync } from "node:child_process";

export default ({ base, root }) => {
  const release = execFileSync("git", ["describe", "--tags", "--abbrev=0", base], { cwd: root, encoding: "utf8" }).trim();
  return [base, release];
};
```

`lint --base <rev>` then checks the change against every revision the module
returns, and only those. The module sees only the revision, so it tells the
checks a project runs apart by where that revision lies. A
[guard commit](#guarding-a-piece-of-work) is on a working branch, and checking
against an older release there would report every change since it beside the
work's own, so the module returns such a base alone:

```js
// tools/espalier-bases.mjs
import { execFileSync } from "node:child_process";

const git = (root, ...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();

export default ({ base, root }) => {
  // A base the main branch does not contain, such as a guard commit, is checked alone.
  try { git(root, "merge-base", "--is-ancestor", base, "origin/main"); } catch { return [base]; }
  return [base, git(root, "describe", "--tags", "--abbrev=0", base)];
};
```

The default export receives `base`, the revision
`--base` named, and `root`, the project's absolute directory, and returns an
array of revisions, or a promise of one. It is called once per run, and each
espalier, nested ones included, calls its own. Without `lint.bases` the list
is `<rev>` alone.

The module, and the configuration naming it, are read at the `--base`
revision, never from the working tree. Whatever chooses what a change is
judged against cannot be part of that change: a branch that edited the module
to return nothing would otherwise pass every check. An edit to the module takes
effect once it is merged into the revision later changes name, and while the
espalier protects something there, the edit is itself a
`locked_config_changed`. A module that only a base's configuration names is
read with the base: at the revision where a relative `extends` reaches it, and
from the installed package otherwise. An edit to it is the base's, and is not
reported.

A finding the change shows against several of the revisions is reported once,
against the first in the list that shows it. A revision further back than
`--base` answers for everything since it, so a change approved since then,
such as an approved edit to a frozen file, is reported on every later change until
that revision moves past it; choosing the revisions decides how long an
approval lasts. An approved edit to an append-only member is reported until it is
merged, and not after. A module that fails to import, has no function as its default
export, throws, or returns anything but a non-empty array of non-empty strings
stops the run with `invalid_bases`. An empty list is refused rather than read
as "check nothing": return `[base]` to check against the named revision alone.
`--base` given twice is refused for the same reason the module exists: a
second revision belongs in policy the project versions, not in one CI line.

## Guarding a piece of work

Settings usually describe a project for good. They can also fence one piece of
work for its duration: an agent building a feature gets the whole repository's
guidance, while everything the feature has no business touching is closed.
[`espalier guard`](cli/guard/README.MD) writes such a fence and
[`espalier unguard`](cli/unguard/README.MD) takes it back:

```bash
espalier guard --close . --open src/components/Checkout/ --open src/router.ts
git commit -am "Guard the checkout work"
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
directory that holds it. An append-only collection in a closed directory admits
nothing while the guard is in place, and opening the directory leaves its old
members fixed.
