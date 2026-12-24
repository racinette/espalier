# Locked and frozen rules

How an espalier says what is finished, what an agent may do there without
asking, and how a project checks a change against it.

Two sentences carry the whole model:

1. A rule applies to everything it matches, unless a narrower pattern takes it
   or an exception says that it is one.
2. `protection` says what is finished: nothing, the rules, or the rules and
   their files.

```js
// espalier/ESPALIER.mjs: the architecture is settled
export const protection = "locked";

// espalier/migrations/[number=0000]_[name].sql.mjs: a merged migration never changes
export const protection = "frozen";

// espalier/src/experiments/ESPALIER.mjs: still being designed
export const protection = "open";
```

In that project an agent writes code, creates `src/features/billing/` under
`[feature]/`, describes it in a note of its own, and adds the next migration,
all without asking. It asks before it edits the rule for features, adds a
folder no rule knows, or touches a migration that is already merged.

## The three values

| | Change a rule | Change a merged file | Add a member and its first note |
|---|---|---|---|
| `"open"`, the default | free | free | free |
| `"locked"` | approval | free | free |
| `"frozen"` | approval | approval | free under a frozen pattern; in a frozen directory or group the new file needs approval |

Each value is stricter than the one before it. "Rule" is everything a module
exports, its guidance and description included. "Approval" is a failing
[`lint --base`](#checking-against-a-base-revision), which the project lets
through in its own way: espalier cannot tell from a diff who agreed to it.

Any module of the espalier may export `protection`: a directory's
`ESPALIER.mjs`, a rule, a constraint, an instance, a named level, or a group
declaration. A constraint owns no files, so it takes no `"frozen"`. Any other
value is `module_invalid_export` in a rule module and
`malformed_node_description` in a directory module. A grouping takes none: it
holds every file of its rule, so set `protection` on the rule, or on one
declared group.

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

It follows none of the pattern's rules, `protection` included. See
[INSTANCES.MD](INSTANCES.MD#members-and-exceptions).

## Which setting applies

The most specific statement decides, in one order for rules and files:

1. the module's own export, or that of the module that speaks for the file;
2. the contract it is an instance of;
3. the directory it is in, then that directory's contract, and so on up to the
   espalier's root.

A declared group speaks for its files before its rule does. `espalier explain
<path>` names the module that decides.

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
are free in a locked or frozen place, since the rules there hold for them:

- an instance of a contract;
- a module inside an instance, for a path the contract declares;
- a group declaration;
- the module of a named level, or of a directory on the way to a declaration;
- a directory module for a directory the espalier declares without one.

An added module may describe its member, add checks, and be stricter than what
it follows. These need approval:

- a new pattern, or a new constraint;
- a name no contract admits;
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

**Once a thing is merged, it does not change.** A thing is a file, a directory
or a declared group, and adding a file to a directory or a group changes it. A
pattern is not a thing, so a freeze on one holds for each thing it matches:

| `"frozen"` on | Meaning |
|---|---|
| `package.json` | the file is not edited, removed or renamed |
| `scripts/` | nothing in it is edited, added or removed |
| the group `0003[ord=00]_users.sql` | its files do not change, and none joins or leaves |
| the pattern `[number=0000]_[name].sql` | each migration is fixed once merged, and new ones may come |
| the pattern `releases/v[release=0+]/` | each release's directory is fixed once merged, and new ones may come |
| the recursive pattern `[segment]+/` | each instance is fixed once merged, and a new one may come, inside another as well |

Merged means present at the revision `lint --base` names. On a branch a new
migration is committed and changed as often as the work needs.

Whether a file may be added is decided by the same statements in the same
order. A `"frozen"` one refuses it when the thing it freezes had files at the
revision. When it had none, as with a new migration, the next statement is
asked. `"open"` and `"locked"` allow it. So a frozen pattern in a frozen
directory admits nothing new, and in a locked directory it does.

Where to write a freeze depends on when a thing is finished:

- **When it is merged**, as migrations are: on the pattern.
- **When someone says so**, as release notes are once published: on that file's
  own module, which is a free addition.

To edit one frozen file, make the edit and have the finding approved. No
setting needs to change for that. The rule stays frozen for the next one.

## Beneath a recursive directory

A [recursive directory](MATCHING.MD#recursive-directories) is one contract at
any depth, and its [declared
instances](INSTANCES.MD#declaring-an-instance-at-depth) and [named
levels](INSTANCES.MD#directories-on-the-way) are written at their own paths.
One contract module speaks for every level there, so it comes after every
statement about a real directory. The statements about the file or rule itself
come first, as everywhere. Then directory modules speak in this order:

1. real directories, deepest first: those inside the declared instance that
   holds the file, then the declared instances and named levels on its path, and
   the contract's children named there at their real paths, such as
   `app/dashboard/@a/`;
2. the contract's own directories that hold the file, such as
   `[segment]+/components/`, deepest first, then the contract's module. A child
   that [leads back](MATCHING.MD#leading-back-to-the-contract) is one of them, so
   `@[slot]/ESPALIER.mjs` speaks for everything beneath a slot before the
   contract's module does;
3. the directory modules above the contract.

An area such as `markets/` can therefore differ from the rest of the contract
as a whole. A directory never overrides a rule: where the contract's `route.ts`
says `"frozen"`, `markets/` can open only the files whose rules say nothing,
and one endpoint's `route.ts` is opened by restating it in a declared instance.

Under `[segment](0..)` the directory holding the contract is a level of it. For
a file the contract owns there, refined there or not, the contract's module
speaks first, then the parent's and those above it, also where the parent is
[declared an instance](INSTANCES.MD#declaring-the-parent). In one of the
contract's own directories at depth zero, the parent's module for that
directory speaks first, then the contract's directory, its module, and the
parent. The parent's own files, which no rule of the contract owns, hear only
the parent and the directories above it.

## With `extends`

A base's setting means what a project's own does, with one difference: a base
cannot give approval, so what would need it is refused when the espalier is
compiled.

| The base's place is | A project may | A project may not |
|---|---|---|
| open | add to the base's rules, declare members, add rules where the base is silent | replace a rule, make an exception to one, or add a pattern that overlaps one |
| locked | add to the base's rules, declare members | also: add a pattern, a constraint, or a name the base does not admit |
| frozen | the same as locked; files follow [Frozen files](#frozen-files) | the same |

What is refused in a locked place is `locked_base_directory`, and elsewhere
`layer_weakens_base`. [CONFIG.MD](CONFIG.MD#building-on-a-base) has the
details, and says which layer of a package to lock.

Layers are not merged first. Each answers by its own nearest statement, and the
strictest answer holds, so nothing a project says loosens its base. Each
layer's setting covers its own modules: under a locked base a project edits its
own notes and rules freely until it sets `protection` itself, and `"locked"` in
its own `espalier/ESPALIER.mjs` covers them all. A freeze covers the project's
files whichever layer states it.

## What agents read

There are two maps, one for each kind of work:

| Working on | Reads | Marks |
|---|---|---|
| code | the project map, in the generated documents | ❄️ where a freeze begins, ☀️ where one ends |
| rules | [the rules map](#the-rules-map), in `espalier/AGENTS.MD` | open, locked, or a base's |

The project map shows no locks. Beside code, a lock mark would read as "do not
touch" in the places where the work belongs. Where something is protected, each
document says in one line to read the rules map before changing a rule, and the
root's instructions say what needs approval.

`espalier explain` answers for one path, with `protection` and `protectedBy`
for its rule, and `files` for the file where that differs. Computed guidance
receives [`protection`](TYPES.MD#guidance).

### The rules map

`espalier build` writes it at the top of the guide in the espalier's root:

```text
espalier/              locked
└─ src/
   ├─ experiments/     open
   └─ legacy.ts.mjs    open
```

It lists the places where the answer changes and the directories on the way to
them. A member follows its pattern, and is listed only where its answer differs,
so declaring one leaves the file as it is. Four or more members of one pattern
that differ in the same way are one row, `members of [n=00].md.mjs that say so`,
which does not count them: freezing one more finished file leaves the map alone
too. Anything else that is not listed follows the folder above it. A frozen rule
is listed as locked, since the answer for the rule is the same. An espalier with
nothing protected and no base has one sentence instead: every rule is open.

Under a base, a place the base has reads `base; the project's own rules are open`,
or `locked`, and one only the project has reads `open` or `locked`. A base's
rules have no file in the project and cannot be changed there.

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
revision, so a change cannot unlock what it edits. Without `--base`, lint never
consults git.

| Issue | When |
|---|---|
| `locked_module_changed` | a locked or frozen module, or a repository file it imports, changed or was removed |
| `locked_directory_changed` | a module was added in a locked or frozen place, or takes names from a protected rule, and is not one of the [free additions](#what-locked-means); the message says why |
| `locked_config_changed` | `extends`, `root`, `addons` or [`lint.bases`](#choosing-the-bases) changed in `espalier.config.yaml`, or the module `lint.bases` names or a file it imports changed, while anything was protected |
| `untraceable_import` | a locked module, or a repository file it imports, imports a computed path |
| `frozen_file_changed` | a frozen file changed, was removed or renamed, or a file joined a frozen directory or group; `added` tells the last apart |

They are errors, and each names the revision as `base` in its metadata. A module
issue sits on the module, with `module` and `lockedBy`, the module whose export
decided it. A repository file that locked modules import is reported once, on
that file, with `via`, the importing `modules`, and `lockedBy`. A file issue
sits on the file, with `frozenBy`, `deleted` and `added`. Path arguments scope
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
- run: git fetch origin main
- run: npx espalier lint --base origin/main
```

### In a project with a base

`lint --base` covers the project's own files:

| Change | Reported |
|---|---|
| a module of the project under a base's protection alone | no |
| a module at a path a base declares, under the project's own protection | `locked_module_changed`, when added too |
| any other module under the project's own protection | as without `extends` |
| `extends`, `root`, `addons` or `lint.bases` in the project's configuration, while any layer protects something | `locked_config_changed` |
| a file that a freeze covered, the project's or a base's | `frozen_file_changed` |
| anything in a base: its rules, configuration, addons, or the files they import | no |

A base is the source code of whoever develops it. Its settings speak to the
projects that use it, which cannot escape its rules; they do not ask those
projects to approve its development. That holds however `extends` reaches it: a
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

Many bases are rules and nothing else: the files they govern, and the
`.gitignore` they name in `ignoreFiles`, are in the projects that extend them. Such
a base has no project to lint and is not built, and both commands stop with
`ignore_file_missing`. A change to its rules is checked by naming only its rule
tree and its configuration, from the base's folder:

```bash
espalier lint --base main rules espalier.config.yaml
```

The run compiles the base and the revision and reports the locked rules that
changed, and the configuration's own lock. It reads no project file, and says so.
Freezes are not checked, since the files are elsewhere. A rule module may import
from the rest of the repository, as one inside a package often does. Run it once
for each layer that has a configuration.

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
- Where an upgraded base refuses what the project declared then, the revision
  is read as if no base limited it, so one change can upgrade a base and mend
  the overlay. The working tree is always held to the limits.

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
approval lasts. A module that fails to import, has no function as its default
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

In a project with a base, a guard writes the project's own settings. It cannot
open what the base froze.
