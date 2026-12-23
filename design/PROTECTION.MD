# Protection

One export says what is finished: nothing, the rules, or the rules and their
files. It takes the place of `locked`, `frozen` and `sealed`, specified today in
[LOCKS.MD](../docs/LOCKS.MD). With it, a rule applies to everything it matches,
so a protected rule cannot be bypassed by a more specific one that says nothing
about it.

The whole model is two sentences:

1. A rule applies to everything it matches, unless a narrower pattern takes it
   or an exception says that it is one.
2. `protection` says what is finished.

## The setting

```js
export const protection = "locked"; // "open", "locked" or "frozen"
```

| | Change a rule | Change a merged file | Add a member and its first note |
|---|---|---|---|
| `"open"`, the default | free | free | free |
| `"locked"` | approval | free | free |
| `"frozen"` | approval | approval | free under a frozen pattern; in a frozen folder or group the new file needs approval |

Each value is stricter than the one before it. "Rule" means everything a module
exports, guidance and description included: guidance explains how the code is
meant to move and does not follow the code's details, so it seldom changes, and
a change to it is worth a look. "Approval" is a failing `lint --base`, which
the project lets through in its own way.

Any module of the espalier may export `protection`: a directory module, a rule,
a constraint, an instance or a group declaration. A constraint owns no files,
so it rejects `"frozen"`. Any other value is refused where the module is read.

## Which setting applies

The most specific statement decides, in one order for rules and files alike:

1. the module's own export, or that of the module that speaks for the file;
2. the contract it is an instance of;
3. the directory it is in, then that directory's contract, and so on up to the
   espalier's root.

Beneath a recursive directory the order is the one
[LOCKS.MD](../docs/LOCKS.MD#beneath-a-recursive-directory) gives for freezes. A
nested espalier starts open from its own root.

Two declared groups that could share a file must agree on `protection`, as they
must agree on `frozen` today.

A module may set a stricter value than it inherits, freely. A looser one in a
locked or frozen place needs approval, and so does removing or loosening a
setting: both change a finished rule. No separate rule about changing the
setting is needed.

## What frozen means

**Once a thing is merged, it does not change.** A thing is a file, a folder or
a declared group. Adding a file to a folder or a group changes it. A pattern is
not a thing, so a freeze on one holds for each thing it matches.

| `"frozen"` on | Meaning |
|---|---|
| `package.json` | the file is not edited, removed or renamed |
| `scripts/` | nothing in it is edited, added or removed |
| the group `0003[ord=00]_users.sql` | its files do not change, and none joins or leaves |
| the pattern `[number=00000]_[name].sql` | each migration is fixed once merged, and new ones may come |
| the pattern `releases/v[release=0+]/` | each release folder is fixed once merged, and new ones may come |

Merged means present at the revision `lint --base` names. On a branch a new
migration can be committed and changed as often as the work needs.

Whether a file may be **added** is decided by the same statements, in the same
order. A `"frozen"` statement refuses the file when the thing it freezes already
had files at the revision; when it had none, as with a new migration, the next
statement is asked. `"open"` and `"locked"` allow it. So a frozen pattern in a
frozen folder admits nothing new, and the same pattern in a locked folder does.

Where to write it depends on when a thing is finished:

- **When it is merged**, as migrations are: on the pattern.
- **When someone says so**, as release notes are once published: on that file's
  own module. Adding a freeze is free.

## What locked means

What is there does not change, and nothing added escapes it. In a locked or
frozen place, these additions are free, since the rules there still hold for
everything:

- an instance of a contract;
- a module inside an instance, for a path the contract declares;
- a group declaration;
- the module of a named level, or of a directory on the way to a declaration;
- a directory module for a directory the espalier declares without one.

An added module may describe its member, add checks, and be stricter than what
it follows. Everything else needs approval: a new pattern, a new constraint, a
name no contract admits, an exception, and a looser `protection`.

Once merged, a member's note is a rule like any other, and changing it needs
approval.

## A rule applies to everything it matches

A module at a name that a sibling pattern admits is an instance of that
pattern, without `instanceOf`:

```js
// espalier/src/features/[feature]/ESPALIER.mjs
export const guidance = "One feature.";

// espalier/src/features/billing/ESPALIER.mjs: an instance of [feature]/
export const guidance = "Billing talks to the payment provider.";
```

`instanceOf` stays for the cases where the name does not say it: a group, a
child that leads back to its contract, and the directory that holds a
`[segment](0..)` contract. Writing it elsewhere is allowed and changes nothing.

An exception says so:

```js
// espalier/tests/integration/coverage.test.mjs.mjs
export const instanceOf = null; // not one of [name].test.mjs
```

It is then a rule of its own, as a static name beside a pattern is today.
`instanceOf = null` where no pattern admits the name is refused, so a stale one
does not linger.

Where two patterns of one espalier admit the same names, the narrower one owns
them, as today, and does not say `instanceOf = null`. An exact name could mean a
member or an exception, so it has to say which. A pattern is never a member of
another pattern, so it can only be a rule of its own. This is no way around a
protected rule: in a locked place a new pattern needs approval, and an overlay
may not add one that overlaps its base's.

### What an instance may add

An instance may declare modules for paths its contract is silent on. That lets
a base fix one file of every package and leave the rest to the project:

```text
base:     packages/[package]/package.json.mjs     every package has one
project:  packages/api/src/[file].ts.mjs          what is inside this one
```

The contract's own files, checks and requirements hold in `packages/api/` as
everywhere. Such a module is a new rule, so it is free where the contract is
open and needs approval where it is locked.

## With `extends`

A base's setting means what a project's own does, with one difference: a base
cannot give approval, so what would need it is refused when the espalier is
compiled.

| The base's place is | A project may | A project may not |
|---|---|---|
| open | add to the base's rules, declare members, add rules where the base is silent | replace a rule, or make an exception or an overlapping pattern |
| locked | add to the base's rules, declare members | also: add a new pattern, a new constraint or a name the base does not admit |
| frozen | the same as locked; files follow [What frozen means](#what-frozen-means) | the same |

A base's rule is never replaced, whatever its setting: a rule meant to be
optional is left out of the base, or made looser there. A project may set a
stricter `protection` than its base and never a looser one.

Each layer's setting covers its own modules. A project under a locked base
edits its own modules freely until it locks them itself, and `lint --base` in a
project never reports an edit to a base, as
[LOCKS.MD](../docs/LOCKS.MD#with-extends) says today. A freeze covers the
project's files whichever layer states it.

To edit one frozen file a base's pattern covers, the project makes the edit and
approves the finding. It needs no setting for that.

## What the agent reads

There are two maps, one for each kind of work:

| Working on | Reads | Marks |
|---|---|---|
| code | the project map, in the generated `AGENTS.md` documents | ❄️ where a freeze begins, ☀️ where one ends |
| rules | the rules map, in the guide at the espalier's root | open, locked, or a base's |

The project map does not show locks. Beside code, a lock mark reads as "do not
touch", in the places where the work belongs. A document with rules behind it
says in one line to read the rules map before changing them.

### The rules map

`build` writes it at the top of `AGENTS.MD` in the espalier's root, above the
guide on writing rules. A lock is usually set once, high up, so a module says
nothing about the lock that covers it:

```text
## Which rules may change

espalier/              locked
└─ src/
   ├─ experiments/     open
   └─ shared/          base: cannot be changed here

What is not listed follows the folder above it. Changing a locked rule needs
approval. Adding a member of a pattern, with its first note, is free.
```

- It lists the places where the answer changes and the folders on the way to
  them, so it stays short in a large espalier.
- A frozen rule is listed as locked, since the answer for the rule is the same.
- An espalier with nothing protected and no base has one line: every rule is
  open.
- `build --check` fails when it is out of date.

The guide itself is the same text in every project. While its first line is the
one espalier ships it with, `build` writes the whole file. In a copy the project
keeps as its own, `build` writes only the map, between two marker comments, and
puts it at the top when the markers are absent.

`explain` reports a path's `protection` and `protectedBy`, the module that
decides it, for the rule and for the file. Computed guidance receives
`protection`.

## Checking against a revision

`lint --base` judges a change by the settings at the revision. Its codes keep
their names where the meaning stays:

| Issue | When |
|---|---|
| `locked_module_changed` | a locked or frozen module, or a file it imports, changed or was removed |
| `locked_directory_changed` | a module was added in a locked or frozen place, and it is not one of the free additions |
| `locked_config_changed`, `untraceable_import` | as today |
| `frozen_file_changed` | a frozen file changed, was removed or was renamed, or a file joined a frozen folder or group; `added` tells the last apart |

`lock_changed` and `sealed_collection_changed` go. The first is a changed
module, and the second is part of what frozen means.

What decides that an addition is free is the classifier that limits an overlay
under a base's lock, `src/layers.ts`, asked about the espalier at the revision.
One place gives both answers, so a base's lock and a project's own cannot drift
apart.

## Guarding a piece of work

[`guard`](../docs/cli/guard/README.MD) needs three flags in place of seven:

| Flag | Writes | Meaning |
|---|---|---|
| `--close <target>` | `"frozen"` | nothing there changes |
| `--lock <target>` | `"locked"` | its rules do not change |
| `--open <target>` | `"locked"` | inside what is closed: its files may change, its rules may not |

```bash
espalier guard --close . \
  --open src/components/Checkout/ \
  --open src/router.ts \
  --open migrations/
```

- `--open` takes a file, a folder, a pattern or a group. It replaces `--edit`
  and `--add`. A file that does not exist yet can be opened too, so a guard can
  admit one new file without opening its folder.
- `--open migrations/` opens the folder and leaves the pattern's own
  `"frozen"` standing, so new migrations may come and old ones stay fixed.
- An opened file is declared, and a declaration is required unless it is
  optional, so removing it is still reported.
- `--close` takes away looser settings beneath its target, as it does today,
  and leaves equal ones.

A guard cannot open a pattern or a folder for edits alone: opening one also
lets files join it. A work that must not add files opens the files by name.

## Upgrading

`espalier migrate` rewrites the modules:

| Today | Becomes |
|---|---|
| `locked = true` | `"locked"` |
| `frozen = true`, with or without `sealed` or `locked` | `"frozen"` |
| `locked = false` | `"open"` |
| `frozen = false` | `"locked"` where a lock covers the module, otherwise `"open"` |
| a static name beside a pattern that admits it, without `instanceOf` | the same, with `instanceOf = null` |
| `sealed` without `frozen`, and `sealed` on a grouping | reported for a person to decide |

Two of these can be tidied by hand afterwards. A `locked = false` that only
left room for members is no longer needed: remove it, and the place also stops
admitting rules that escape the pattern. A `frozen = false` on a file still
being written is not needed when the freeze moves from the pattern to each
finished file.

A revision from before the upgrade is read with the old exports, translated by
the same table, so the upgrade itself can be checked. In a locked project it
changes locked modules and is approved once.

What becomes stricter:

- `"frozen"` fixes the rules as well as the files.
- A frozen folder admits no new files. Today that takes `sealed` too.
- A locked contract also covers its members' notes, once merged. Today a
  member's note follows its directory.
- An overlay no longer thaws an instance of a frozen contract in an unlocked
  base, nor replaces an open base's rule for a name.

What becomes freer: in a locked project, declaring a member needs no approval.

## Why it has this shape

**One setting and not two.** `locked` and `frozen` as separate switches add one
combination: files that are fixed under rules that are not. Whoever may change
the rule may then remove the freeze, and edit the file in the next change. Such
a freeze protects little, so the state is left out.

**Three values and not two.** Most protected places are locked and not frozen:
the architecture is settled, and the work is writing code within it.

**No sealed.** Sealing without freezing means that files may be edited and none
may be added. In the projects this was checked against, 16 folders are both
frozen and sealed and none is sealed alone. A fixed set of editable files is
still expressible: name each file, with no pattern beside them.

**Membership by default.** In the same projects 331 modules declare that they
follow the pattern beside them, and 29 are exceptions that say nothing. The
default is the common case, and the rare one, which is also the one that
escapes a rule, is the one that has to be written.

**Freezing a pattern stays.** Freezing each migration by hand fails silently
when it is forgotten: an old migration is edited and nothing reports it. A
freeze that comes too early fails loudly, with a finding to approve.

**A lock does not stop new members.** An agent may create `features/billing/`
under an ordinary pattern without approval. If describing it needed approval,
the project would hold members nobody may explain.

**A lock covers notes.** Guidance that follows the code's details goes stale,
and belongs in the code. Guidance that does not seldom changes, so approving a
change costs little.

## What can no longer be said

- Files that may be edited, in a set no pattern leaves open: name them instead.
- A member list that is closed under an abstract contract: name the members
  instead, with no pattern beside them.
- Files that are frozen under rules that are not locked.
- A guard that lets a folder's files be edited and none be added.

## Deferred

- **An instance of a `[name](0..)` contract's pattern at depth zero**, such as
  `test/unit/app.test.ts`, still cannot be declared; see
  [LAYERS.MD](LAYERS.MD#deferred). Until it can, a module there is refused
  unless it says `instanceOf = null`.
