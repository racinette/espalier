# Protection and shape

A base says what a project looks like. Protection says what is finished in one
repository. The two are separate: rules travel with a package, and protection
stays in the repository that wrote it.

`docs/` specifies what the tool does now, where a base's `protection` still
reaches the projects that extend it and `"frozen"` stands on patterns. This
document describes what takes its place.

The whole model is four sentences:

1. A rule applies to everything it matches, unless a narrower pattern takes it
   or an exception says that it is one.
2. A project that extends a base follows the base's tree, and nothing outside
   that tree exists in it.
3. `protection` says what does not change in this repository without approval:
   nothing, the rules, or the rules and their files.
4. `appendOnly` says that a collection grows: new members may come, and old ones
   do not change.

## The shape

`extends` makes a base the shape of the project: every path it may hold, and
what each looks like. The project fills the shape in.

| A project may | A project may not |
|---|---|
| create the files the tree admits | hold a path the tree does not admit |
| declare members of its patterns, and describe them | add a pattern, a constraint, or a name no pattern admits |
| add guidance and checks to a rule of the base | edit, replace or loosen one, or make an exception to it |

Nothing here is a lock, and no approval is involved. The espalier of a project
that steps outside its base does not compile.

One thing stays outside the shape on purpose: what the project lists in its own
`.espalierignore`. Espalier does not look at those paths, so a project can keep a
scratch directory its base never admitted. A committed ignore file shows the
exception to whoever reviews it.

### Projects and layers

A template can be built on another. The espalier a command runs on is the
project. Every espalier beneath it, reached through `extends`, is a layer:

```text
hono base → http → postgres → a team's own layer with src/jobs/ → the project
└──────────────────────── layers ─────────────────────────────┘
```

A layer may add to the shape: patterns, constraints and names where the layers
beneath it are silent. It never replaces a rule beneath it, as a project never
does. So a project that needs `src/jobs/` gets it from a layer, where everyone who
uses the shape can see it, and nothing has to be marked as open or closed.

What is specific to one project goes the same way. Its layer may live beside it
in the same repository, as one configuration file and the rules it adds:

```text
template/            extends hono-template, adds scripts/, protection = "locked"
  espalier.config.yaml
  rules/scripts/[name].ts.mjs
espalier.config.yaml   extends ./template/espalier.config.yaml
```

A project's `lint --base` never reports an edit to its base, so such a layer is an
espalier with a lock of its own, checked beside the project in the same commit hook
and CI. Without that, whoever wants a path the tree does not admit edits the layer.

A layer has no files to check, so it is checked by its rules alone:
`espalier lint --base <rev> rules <config>`.

## Protection

```js
export const protection = "locked"; // "open", "locked" or "frozen"
```

| | Change a rule | Change a file | Add a member and its first note |
|---|---|---|---|
| `"open"`, the default | free | free | free |
| `"locked"` | approval | free | free |
| `"frozen"` | approval | approval | approval |

**It covers the repository it is written in.** A base's `protection` guards the
base's own source, for whoever develops it. A project that extends the base does
not inherit it, see it, or answer to it. A project protects its own rules and
files, or leaves them open.

**It is taken from the module itself, or else from the nearest directory module
above it.** A pattern does not pass its setting to its members. So a project
chooses whether notes on members are free to change:

```js
// espalier/src/features/[feature]/ESPALIER.mjs: the rule for every feature
export const protection = "locked";

// espalier/src/features/ESPALIER.mjs: the notes on each feature stay free
export const protection = "open";
```

The rule for all features then changes with approval only, and
`features/billing/`'s own note changes with the feature. A module that would take
something from the locked rule, an exception or a narrower pattern, needs approval
in the open directory too.

**What needs approval in a locked place** is a change to a module that is there,
and a new one that is more than a member: a new pattern, a new constraint, a name
no pattern admits, an exception, or a looser setting.

### Frozen

`"frozen"` says that one thing does not change. A thing is a file, a directory or
a declared group. Someone marks it, and it holds from the next revision on.
Nothing joins or leaves a frozen directory or group.

It is refused on a pattern, a pattern directory, and a grouping. Those are not
things, so there is nothing to freeze; the message names `appendOnly`.

## Append-only collections

```js
// espalier/migrations/[number=00000]_[name].sql.mjs
export const appendOnly = true;
```

`appendOnly` is part of the shape, like `abstract`. It says how a collection
works, in any repository that has it, so a base states it and a project follows
it. It stands on a wildcard, and what it holds fixed is one member of it:

| On | A member is | An old one |
|---|---|---|
| a pattern, `[number]_[name].sql` | a file | is not edited, removed or renamed |
| a pattern directory, `releases/v[release=0+]/` | a directory | also has no file added |
| a grouping, `appendOnly: true` in `groups` | a group | also has no file added |

The unit matters. With append-only files, `0003_03_users.sql` may join the steps
of migration `0003`. With append-only groups it may not, since that migration
exists already.

`abstract` is a separate statement. A collection may ask for a note on every
member, hold its old members fixed, both, or neither.

### What counts as old

**A member is old once it is on the main branch.** The configuration names that
branch once, by the revision that stands for it:

```yaml
lint:
  main: origin/main
```

`lint --base` compares locked and frozen things with the revision it is given,
which in a commit hook is the last commit. Append-only collections are always
compared with `lint.main`. So a new migration is written, committed and corrected
as often as its branch needs, whatever the hook compares with, and is fixed once
it is merged.

An espalier with an append-only collection and no `lint.main`, or one that names a
revision that is not there, stops `lint --base` with a message that says so. It
does not fall back to another revision, since every other one gives a different
answer.

An old member that has to change is edited, and the finding is approved. No
setting reopens it.

A thing that is finished when someone says so, and not when it is merged, is not
append-only. Release notes are edited until they are published, so each is frozen
by its own module then.

## What changes

| Now | Becomes |
|---|---|
| a base's `"locked"` closes it to new rules | every base is closed to its project, and a layer may add |
| a base's `"open"` lets a project add rules | the project uses a layer |
| a base's `"frozen"` file is frozen in the project | a check says what must hold; the project freezes the file if it wants to |
| `"frozen"` on a pattern | `appendOnly` |
| `"frozen"` on a pattern, compared with the revision `--base` names | compared with `lint.main` |
| a member takes the setting of its pattern | of its directory |

`migrate` rewrites `frozen` on a pattern as `appendOnly`, leaves a base's locks to
guard the base's own source, and reports to a project what its base used to
protect there: the files to freeze, and the lock to add if changes to its own
rules should ask for approval. A project with rules of its own outside its base is
told which, and that they belong in a layer.

`guard --close` takes a file, a directory or a declared group. A pattern is closed
through the directory that holds it.

## Why it has this shape

**Protection stays home.** A lock asks someone to approve a change. A base has
nobody in the project to ask, and its rules cannot be edited there anyway. Carried
across, `locked` had to mean "add nothing new", which is not protection but shape.

**A base freezes no file of a project.** A configuration file belongs to the
project that has it, and is hardly ever the same in all of them. What must hold in
each, such as a compiler option that stays on, is a check, which travels with the
rules and says what is wrong. A project that wants a file left alone freezes it.

**The shape has no exceptions.** A template that a project may leave wherever it
is silent describes only part of the project, and an agent cannot tell which part.
Closed, the tree answers for every path.

**A layer is where architecture is added.** The need is real and has a place, one
that is written down, shared and reviewed as architecture. It takes no new
setting, since the espalier a command runs on is known.

**Frozen and append-only are two mechanisms.** A frozen thing is marked by hand,
and any two revisions show whether it changed. In an append-only collection nobody
marks anything, and the answer depends on which members count as old. Under one
word, a commit hook that compares with the last commit fixed a new migration as
soon as it was first committed.

**A pattern does not protect its members' notes.** The rule for every feature and
the note on one feature change at different rates. In one project, 59 commits
changed the code of features and 32 changed notes on them. Taking the setting from
the directory lets a project decide for each place.

**One setting for rules and files.** Files that are frozen under rules that are not
protect little: whoever may change the rule may remove the freeze and then edit
the file.

**Membership by default.** In the projects this was checked against, 331 modules
say that they follow the pattern beside them, and 29 are exceptions that say
nothing. The rare case, which is also the one that escapes a rule, is the one that
is written.

**Free additions are decided in one place.** `src/layers.ts` says whether a module
is a member or a rule of its own, for a project under its base and for
`lint --base` in a locked place, so the two cannot drift apart.

**An old espalier is recognized by what it holds.** Repositories record no espalier
version. The old exports show age, and so does the shipped guide without a rules
map. Where nothing shows it, `migrate` lists the names beside a pattern and writes
nothing, since a wrong exception releases a member from its rule in silence.

## What can no longer be said

- A project that extends a base and adds a rule outside it. It uses a layer.
- Files that may be edited, in a set no pattern leaves open: name them instead.
- A member list that is closed under an abstract contract: name the members
  instead, with no pattern beside them.

## Deferred

- **Inside a named instance**, a directory that reaches its holder, such as
  `[name](0..)/`, cannot be added directly, and neither can a note on a step of
  a recursive contract the instance inherits. Both are refused.
- **A legacy `ESPALIER.MD`** has no way to say `instanceOf = null`; `migrate`
  turns it into an `ESPALIER.mjs`, which has.
- **An instance of a `[name](0..)` contract's pattern at depth zero**, such as
  `test/unit/app.test.ts`, still cannot be declared; see
  [LAYERS.MD](LAYERS.MD#deferred).
