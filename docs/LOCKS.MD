# Locks, frozen files and sealed collections

What `locked` means for the espalier, and `frozen` and `sealed` for the files
it governs, where each can be declared, and how a project checks a change
against them.

A module of the espalier may be locked. Changing anything a locked module
declares needs explicit authorization, however obvious the change. Locks apply
to the espalier only: its rule modules, directory modules and declarations. The
project's files are never locked. Editing, creating and deleting the files the
espalier already admits is ordinary work, wherever the espalier is locked.

In an unlocked part of the espalier, a change the task clearly implies, such as
the declaration a new member needs, is part of the task and is reported with
it. An open design, with several reasonable places or roles, is proposed and
agreed first. In a locked part, the agent reports the path and role the work
needs and waits for authorization. Generated guidance states both behaviours
and marks with 🔒 where a lock begins and with 🔓 where one ends; see
[In generated guidance](#in-generated-guidance).

## Declaring a lock

```js
// espalier/src/core/ESPALIER.mjs
export const locked = true;
```

Any module of the espalier may export `locked` as a boolean: a directory
module, the espalier root's included; a structural rule; a constraint; and an
instance or group declaration. Any other value is rejected, as
`module_invalid_export` on a rule module and `malformed_node_description` on a
directory module.

## Which lock applies

A module's lock is its own `locked` export, or else that of the nearest
enclosing directory module, or else unlocked. `locked = false` reopens a module
or a subtree inside a locked one. A nested espalier starts unlocked from its
own root: its parent's lock does not reach it.

A declaration inherits from the directory it sits in, not from its contract.
Locking `[provider].ts.mjs` does not lock `stripe.ts.mjs`; Stripe's guidance
stays editable unless the directory, or the declaration itself, is locked.

### Across layers

An espalier that [extends](CONFIG.MD#extends) another is built of layers. A
layer's lock on a path is decided by that layer's own `locked` exports, as
above, and layers do not merge them. A lock then acts in two ways:

- **On the layers above**, it limits
  [what they may add](CONFIG.MD#building-on-a-locked-base). An extended base
  is not the project's to edit, so its rules need protecting from being
  bypassed, not from being changed, and an overlay that only refines them
  bypasses nothing. The compiler enforces the limit, and no approval is
  involved.
- **On the layer's own modules**, it asks for authorization of a change, as in
  an espalier that extends nothing. The espalier that asks is the layer's own:
  [`lint --base`](#with-extends) in a project covers the project's modules, and
  never a base's.

A project that wants approval for its own additions exports `locked = true`
from its own `espalier/ESPALIER.mjs`, or from the directories it means to
protect. Nothing beneath is then declared freely, which is what a lock means
in any espalier. One that wants instances declared freely in `src/` locks the
directories it means to protect, not its root, since `locked = false` in a
directory a base locks is refused.

A module is **locked** when a layer locks its path, and that layer or one
beneath it has the module. So a layer that locks its root locks every rule of
the open layers it is built on, with or without an overlay on them. An
instance the project declares there is not locked, unless the project locks
it: no layer that locks the path has it, nor does one beneath. A directory is
locked by the same rule, read for the directory: a base's `src/app/` stays
locked when a project describes it, though the project's module there is its
own. This is the `locked` that `explain` reports and guidance functions
receive; `lockedBy` names the module that decided it, the lowest such layer's
first.

## What a lock covers

A lock freezes everything the locked module declares, and nothing else:

| Module | What it declares |
|---|---|
| A directory module | its guidance and flags, and which modules exist in its directory |
| A structural rule | its description, guidance, lint, template, requirements and groupings, `abstract` included |
| A constraint | its selection, guidance and lint |
| An instance or group declaration | that one member's description, guidance, lint and the contract it names |

So a change needs explicit authorization when it:

- edits, removes or moves a locked module;
- adds a module to a locked directory.

A contract's members are modules, so whether one may be declared is a question
for the directory it is declared in, not for the contract. A locked abstract
contract in an open directory keeps its guidance, checks and its demand that
every member be declared, while new members are declared freely; locking the
directory as well closes the member list. This is how a template keeps its own
contracts fixed and leaves room for the members a project adds.

Adding, removing or changing a `locked` export always needs explicit
authorization, whatever is locked around it. That is what makes `locked =
false` safe inside a locked subtree: reopening it was itself authorized.

A lock does not cover the content of a file whose rule is locked. A locked
`api.ts` rule freezes the rule, not `src/api.ts`; content that must not change,
such as an applied migration, is what that rule's `lint` checks. Running
`create`, `lint` and `build` is never covered.

A non-abstract contract admits new members without any change to the espalier,
so no lock stops them. To require authorization for each new member, make the
contract [abstract](INSTANCES.MD#abstract-contracts) and lock it. To keep
existing files as they are, [freeze](#frozen-files) them; to keep any file from
joining or leaving, [seal](#sealed-collections) the collection.

## Frozen files

A lock keeps the espalier from changing; `frozen` keeps files from changing.
Applied migrations, published release notes and vendored code are records:
once they exist, the right change is a new file, never an edit.

```js
// espalier/migrations/0001[ord=00]_users.sql.mjs, a declared group
export const frozen = true;
```

`frozen` is a boolean export on a directory module, for every file beneath it;
on a structural rule, for the files it owns; on an instance declaration, for
that instance's files; and on a group declaration, for that group's files. A
file is frozen by the most specific statement about it: an instance
declaration before the contract it declares, a declared group before the rule
whose files it groups, a named instance's declaration of a group before the
contract's declaration of the same group, and any of them before the nearest
directory module above the file. A declared directory comes before its contract directory in
the same way, and so does every directory inside it: declaring a member gives
it guidance of its own, and keeps it in its contract's collection. Locks differ
here because they protect modules, and a declaration is a module of its own.
`frozen = false` reopens a file inside a frozen group, rule or directory.
Beneath a recursive directory the directories speak in an order of their own;
see [Beneath a recursive directory](#beneath-a-recursive-directory).

An existing frozen file must keep its content and must not be removed or
renamed. New files are welcome, so a frozen collection is append-only: the next
migration is added beside the frozen ones.

A grouping holds every file of its rule, so freezing a grouping would only
freeze the rule, and it is rejected: freeze the rule, or one declared group. A
constraint owns no files and rejects `frozen` too. Groups of different
groupings overlap, so two declared groups could make opposite statements about
one file: the users set of the `0001` release frozen, the `0001` release
reopened. A file cannot be both, so groups that could share a file, because
they agree on every capture both groupings group by, must agree on `frozen`,
or compilation fails with `conflicting_frozen`. A file that does not exist yet
counts: the contradiction is in the espalier.

## Sealed collections

`sealed` keeps a collection's members as they are: no file joins or leaves it,
while the files themselves stay editable unless they are frozen.

```js
// espalier/locales/[lang=a+].json.mjs
export const sealed = true;
```

| Sealed | Its members | So it changes when |
|---|---|---|
| A directory module | every file beneath it | a file is added beneath it, or one is removed or moved out |
| A structural rule or instance declaration | the files it owns, a contract its instances' too | a file comes to match it, or one it owned is removed or renamed |
| A grouping, `sealed: true` in `groups` | its groups, one per directory and capture values | a new group appears, or every file of one is gone |
| A group declaration | that group's files | a file joins the group, or one leaves it; where a named instance and its contract both declare the group, the instance's declaration decides |

A file added to an existing group of a sealed grouping changes the group, not
the grouping. A named instance that seals a grouping it inherits seals only its
own groups; see [INSTANCES.MD](INSTANCES.MD#adding-to-an-inherited-grouping). A rename is one file leaving and another joining.

A sealed directory holding an unsealed rule still admits no new file: the
rule's files are beneath it. A sealed contract directory seals each directory
it matches, declared ones included.

`sealed = false` on a directory module takes that directory, and everything
beneath it, out of every sealed directory above it, the way `frozen = false`
reopens a frozen subtree. At each level a declared directory speaks before its
contract, so a declaration can reopen one member of a sealed contract, and a
directory below the reopened one may seal again. This is how a sealed tree
leaves room for one piece of work:

```js
// espalier/ESPALIER.mjs: nothing joins or leaves the repository
export const sealed = true;

// espalier/src/components/Checkout/ESPALIER.mjs: except the checkout component
export const instanceOf = "../[component]";
export const sealed = false;
```

Only a directory reopens. A rule, grouping or group seal is a statement about
that collection's own files, so on those `sealed = false` means only that the
module seals nothing. The one exception is a group a named instance and its
contract both declare: the instance's declaration decides `sealed` for its
directory, as it decides `frozen`, so its `sealed = false` unseals a group the
contract's declaration seals. A file in several sealed collections answers to each. A
constraint owns no files and rejects `sealed`.

## Beneath a recursive directory

A [recursive directory](MATCHING.MD#recursive-directories) is one contract at
any depth, and its
[declared instances](INSTANCES.MD#declaring-an-instance-at-depth) and
[named levels](INSTANCES.MD#directories-on-the-way) are written at their own
paths in the rule tree.

Locks follow the rule tree, so a declaration at any depth takes its lock from
the nearest enclosing directory module in the rule tree: a named level's
module, then the module of the directory holding the contract. The contract's
directory module is a sibling of those and encloses none of them. Locking the
contract fixes its files, checks and `abstract`, and leaves members free to be
declared; locking the directory that holds it closes the member list at every
depth.

Freezes and seals are decided by the most specific statement, with one order
for directories. For a file beneath a recursive contract, the statements about
the file itself come first, as everywhere: its restatement in a declared
instance, a declared group, then its rule. Only when none of them says
anything do directory modules speak, in this order:

1. statements about real directories, deepest first: the directories inside
   the declared instance that holds the file, then the declared instances and
   named levels on the file's real path, and the contract's children
   named there at their real paths, such as `app/dashboard/@a/`;
2. the contract's statements: the contract's own directories that hold the
   file, such as `[segment]+/components/`, deepest first, then the contract's
   directory module. A child that [leads back](MATCHING.MD#leading-back-to-the-contract)
   is one of them, so `@[slot]/ESPALIER.mjs` speaks for every file beneath a
   slot, the levels reached through its way back included, before the
   contract's module does;
3. directory modules above the contract, in the order of
   [Frozen files](#frozen-files).

Under `[segment](0..)` the directory holding the contract is a level of it,
and the order holds there with nothing on the way: for a file the contract
owns in the parent, refined there or not, the contract's directory module
speaks first, then the parent's and the ones above it, and so it does where
the parent is [declared an instance](INSTANCES.MD#declaring-the-parent). In
one of the contract's own directories at depth zero, a directory module of
the parent's directory that refines it speaks first, then the contract's
directory, its module, and the parent. The parent's own files, which no rule
of the contract owns, hear only the parent and the directories above it: a
statement on the contract's module never reaches them.

A statement about one real directory is more specific than the contract's
statement about all of them. Elsewhere the order is interleaved: a directory,
then its contract's equivalent, then one level up. That is right where each
level has a contract module of its own; beneath a recursive contract one
module speaks for every level, so it comes after every real directory. A
frozen or sealed contract can therefore be reopened for an area such as
`markets/`, and not only one directory at a time.

A directory never overrides a rule. If the contract's `route.ts` rule is
frozen and `markets/` exports `frozen = false`, every `route.ts` beneath
`markets/` stays frozen, and the directory thaws only the files whose rules are
silent. One endpoint's `route.ts` is thawed by restating that file in a
declared instance, with `frozen = false`. Seals do not override at all: a
sealed rule and a sealed directory are two collections, and a file answers to
each.

| Sealed | Its members |
|---|---|
| the contract's directory module | one collection: every file beneath every directory the contract reaches, owned or not, path directories included; the files directly in the directory holding a `[segment]+` contract are not among them, and under `[segment](0..)` only the files the contract owns there are, never the parent's own |
| one of the contract's own directories, such as `[segment]+/components/` or a child that leads back, `[segment](0..)/@[slot]/` | one collection for each real directory it matches, everything beneath it included, levels reached through its way back too |
| a rule of the contract | the files it owns in all instances, so no instance is added or removed |
| a declared instance or a named level | every file beneath that repository directory, nested instances included, as one collection named by its real path |

`sealed = false` and `frozen = false` on a deeper declared instance or named
level reopen it inside a sealed or frozen one above, and a directory below
that may close again. A way back's own directory module states none of
these; it carries `description`, `guidance` and `locked` only. `lint --base`
judges a change by this order as it stood at the base. Generated guidance
marks the rule tree's directories by the same order.

`espalier create` writes into a sealed collection and warns, naming each seal
the new files join, counted the way `lint --base` counts them. It has no base
to judge against, and a seal the same change adds admits its first files, so
it leaves the verdict to the check. See
[cli/create](cli/create/README.MD#sealed-collections).

## Frozen and sealed together

| | Edit an existing file | Remove or rename one | Add a file |
|---|---|---|---|
| `frozen` | no | no | yes |
| `sealed` | yes | no | no |
| both | no | no | no |

Frozen alone is an append-only record, such as migrations or release notes.
Sealed alone is a fixed set with editable content, such as the languages a
product ships. Both is a snapshot, such as vendored code, or a released
migration set that no step may join.

`frozen` and `sealed` are part of the espalier like any other export, so
whether a change to one needs authorization is the lock's question: a frozen
rule in a locked directory can be unfrozen only with authorization. Without a
lock, nothing stops it. [`lint --base`](#checking-against-a-base-revision)
judges each change by what was in force at its own base, so one change can
remove a `frozen` export and the next can edit the file, and each passes on its
own. A freeze that has to hold, such as a released migration's, belongs in a
locked module: removing it is then a `locked_module_changed`, and removing the
lock first is a `lock_changed`.

### What a base closes

Where a base locks a directory, an overlay may not reopen what the base closes
there. `frozen = false` or `sealed = false` on an instance, a file restated in
one, or a declared group is `layer_weakens_base` when the files it speaks for
would be frozen or sealed by a base's statement without it. The statements are
read in the order [Frozen files](#frozen-files) gives, through the contract,
since an instance speaks before the contract it belongs to.

Where no base locks the directory, an instance may thaw its own files, such as
an example migration that was applied nowhere: the freeze is a default like
the base's other rules there. A module at a path the base declares cannot
reopen it in either case, whether the base closes it there or through the
contract.

A frozen contract does not hinder new members. A file is frozen once it is at
the base revision, so a new migration needs no declaration and stays editable
until it is merged. An overlay may always reopen what only the project itself
closed, and a freeze or seal the project adds itself holds only if the project
locks it.

## Checking against a base revision

```bash
espalier lint --base origin/main   # what this branch changes, in CI
espalier lint --base HEAD          # what the working tree changes, while working
```

`--base` names a git revision. Lint then also reads the repository as it was
at that revision and reports every change between it and the working tree, so
uncommitted edits count. Each change is judged by what was in force at the
base, so a change cannot unlock what it edits, unfreeze what it rewrites, or
unseal what it adds to. The check is opt-in: without `--base`, lint never
consults git, and its answer depends on the working tree alone.

| Issue | When |
|---|---|
| `locked_module_changed` | a locked module, or a repository file it imports, changed; or a locked module was removed |
| `locked_directory_changed` | a module was added to a locked directory |
| `locked_config_changed` | `extends`, `root`, `addons` or [`lint.bases`](#choosing-the-bases) changed in `espalier.config.yaml`, or the module `lint.bases` names or a file it imports changed, while any lock was in force at the base |
| `lock_changed` | a `locked` export was added, removed or changed |
| `untraceable_import` | a locked module, or a repository file it imports, imports a computed path: an expression, or a template with a substitution |
| `frozen_file_changed` | a file frozen at the base changed, or was removed or renamed |
| `sealed_collection_changed` | a file joined or left a collection sealed at the base |

The issues are errors. Each names the revision that showed it as `base` in
its metadata. A lock issue sits on the module's path under the
espalier root, with metadata naming the `module` and the module whose export
decided the lock as `lockedBy`. A repository file that locked modules import
is reported once, on that file, however many import it: its metadata names it
as `via`, the importing locked `modules`, and every module that locked them as
`lockedBy`. A frozen issue sits on the file, with `frozenBy`, `deleted`
and the `base` revision; its message suggests adding a new file instead only
where the file's rule is a pattern that admits one. A sealed issue sits on the file that joined or left,
with `sealedBy`, every module whose seal it changed, `added`, and the `base`
revision. Both sides are read by the base's espalier, so a file the change
moves to a new rule is still judged by the collections it belonged to. Path
arguments scope them like any other issue.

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
an edit. Only files tracked at the base can be frozen there, or count as a
sealed collection's members there.

The base revision's tracked files are written to a temporary directory and
read as a repository of their own. The project's installed packages, every
`node_modules` at or above the project, nearest first as resolution tries
them, are linked around them, and the working tree's other git-ignored top-level
entries, such as build output a package imports by its own name, are linked
into them, so the base's rule modules import what the head's would. Both
sides are read by the installed espalier, and a base that still sets a
removed key, `pin`, `version`, `build.guidanceMode` or `build.inline`, is read
without it. A base may also predate a directory module
[declaring its directory](MATCHING.MD#node-kinds): a placeholder directory's
module that nothing reads, and a static directory's module that writes a
directory another way, such as `'src'/` beside `src/`, are read there as they
were then, with no effect, so the change that removes one is checked. A
base that sets `build.guidanceMode` predates locks, so the change that adds
them is a `lock_changed`. Anything that keeps the base from being
read stops the run with `base_unreadable`: no git, a revision that is not
there, or a module that the installed version cannot load. A base with no configuration has no locks, frozen
files or seals, and nothing is reported.

What counts as authorization is the project's decision, because no diff can
show it. A typical setup runs the check on every pull request and requires an
approval from the owners of the locked or frozen area, through a review rule
or a label, before a failing check may be overridden:

```yaml
- run: git fetch origin main
- run: npx espalier lint --base origin/main
```

### With `extends`

In an espalier that [extends](CONFIG.MD#extends) another, `lint --base` covers
the project's own files. Its modules need authorization only where the
project's [own locks](#across-layers) covered them at the revision, and an edit
to a base is never reported:

| Change | Reported |
|---|---|
| an overlay module added, edited or removed under a base's lock alone | no |
| the same under the project's own lock | `locked_directory_changed` when added at a path no layer declares, otherwise `locked_module_changed` |
| a `locked` export added, removed or changed in the project | `lock_changed`, always |
| `extends`, `root`, `addons` or `lint.bases` changed in the project's configuration while any layer has locks in force | `locked_config_changed` |
| a project's file that a freeze or seal covered at the revision, the project's or a base's | `frozen_file_changed` or `sealed_collection_changed`, as without `extends` |
| anything in a base: its rules, `locked` exports, configuration, addons, or the files they import | no |

A base is the source code of whoever develops it. Its `locked` speaks to the
projects that use it, which cannot escape its rules; it does not ask them to
approve its development. How `extends` reaches the base does not change that: a
package from a registry, a workspace package linked into `node_modules/` and a
folder named by a relative path are all silent. An espalier that develops a
base checks it with a `lint --base` of its own, which covers that base's
modules by that base's locks. A repository that wants a second reader for
changes to its base requires a review on that folder.

What the project's own locked modules import is the project's wherever it lies
under the project's root, a base's folder there included. A file outside the
root is not followed.

The revision is read with its bases, since the freezes and seals in force there
may be theirs. A base a relative `extends` reaches in the same repository is
read from the same commit; one extended by package name, a linked workspace
package included, is the installed one on both sides.

Starting or stopping to extend a base, or extending another, is one change, to
`extends`. The modules and `locked` exports that arrive or leave with it are
not reported one by one, and where no lock was in force the change needs no
authorization.

#### Reading a revision after a base upgrade

A revision is read with the packages installed now, so an upgraded base may
refuse what the project declared then, such as a thaw in a directory the new
version locks. The change that upgrades the base and mends the overlay must
still be checkable. So where a base's lock refuses an overlay as it stood at
the revision, or makes it follow a contract it does not fit, the revision is
read as if no base limited the layers above it: its modules mean what they
say. The project's own locks, and what was frozen and sealed there, are judged
as ever. A revision that fails for any other reason is `base_unreadable`, and
the working tree is always held to the locks.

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
espalier has locks in force there, the edit is itself a
`locked_config_changed`. A module that only a base's configuration names is
read with the base: at the revision where a relative `extends` reaches it, and
from the installed package otherwise. An edit to it is the base's, and is not
reported.

A finding the change shows against several of the revisions is reported once,
against the first in the list that shows it. A revision further back than
`--base` answers for everything since it, so a change approved since then,
such as an unfrozen migration set, is reported on every later change until
that revision moves past it; choosing the revisions decides how long an
approval lasts. A module that fails to import, has no function as its default
export, throws, or returns anything but a non-empty array of non-empty strings
stops the run with `invalid_bases`. An empty list is refused rather than read
as "check nothing": return `[base]` to check against the named revision alone.
`--base` given twice is refused for the same reason the module exists: a
second revision belongs in policy the project versions, not in one CI line.

## Guarding a piece of work

Locks, freezes and seals usually describe a project for good. They can also
fence one piece of work for its duration: an agent building a feature on a
branch gets the whole repository's guidance, while everything the feature has
no business touching is out of reach.

[`espalier guard`](cli/guard/README.MD) writes such a fence and
[`espalier unguard`](cli/unguard/README.MD) takes it back:

```bash
espalier guard --close . --open src/components/Checkout/ --edit src/router.ts
git commit -am "Guard the checkout work"
# the agent builds the feature, checking with:
espalier lint --base <guard commit>
espalier unguard
git commit -am "Lift the guard"
```

The guard closes what it is told to, here the whole repository, and opens the
files, groups, patterns and directories the work needs. The agent reads the
result in its generated guidance, and `lint --base` against the guard commit
reports anything it changes outside its opening. Editing is opened precisely,
down to one file; adding files is opened by directory, since only a directory
reopens a seal. A feature works within the architecture, so the espalier stays
locked. A target under a directory the espalier admits only through a contract
needs that directory declared, so the guard writes an `ESPALIER.mjs` holding
only `instanceOf` for each one on the way, and `unguard` deletes them with the
rest. Beneath a [recursive directory](#beneath-a-recursive-directory) a guard
reaches a directory at depth by writing a directory module without
`instanceOf` there, and nothing for the directories on the way, so opening
`routes/markets/btc/` does not make `markets/` a required endpoint.

In a project that extends a base, a guard writes the project's own locks,
freezes and seals. It cannot open what [the base closes](#what-a-base-closes),
and it does not hold the base's own modules, whose changes
[are not the project's to report](#with-extends).

A guard marks every change it makes, and one guard is in place at a time. Lint
reports a guard left in place as `guard_in_place`, so one is not merged by
accident.

## In generated guidance

A lock is marked 🔒 where it begins and 🔓 where it ends, in the map and in
section headings, and never on what merely continues it; a freeze is marked
❄️ and ☀️, and a seal 📪 and 📬. The map's first row states the document's own
directory, so a fully locked espalier carries one 🔒 per document, and each
row's state is read off the nearest mark above it. A declared group or a
grouping carries its marks in its heading. Each document's legend explains the
marks it uses once. The working instructions describe the unlocked behaviour,
the locked behaviour whenever the espalier has a lock, and the frozen and
sealed behaviour whenever it freezes or seals anything.

Marks follow the definition of locked [across layers](#across-layers): in a
`src/` a base locks, a project's own instance shows 🔓. A mark does not say
whose lock it is, and the two ask for different things, so the instructions of
an espalier that extends a base with locks say what the base's allow: guidance
and checks for its rules and instances of its contracts, but no new pattern,
constraint, or rule for a path the base does not accept, which belong in the
base. Only where the project has locks of its own do they ask for
authorization, naming the modules that set them. A document whose directory
has no module suggests creating one, unless the project's own lock covers the
directory.

`espalier explain`
reports whether a path's module is locked or its file frozen, which module's
export decided each, and as `sealedBy` every sealed collection it belongs to.
Computed `guidance` and `description` receive the declaring module's lock as `locked`; see
[TYPES.MD](TYPES.MD#guidance).
