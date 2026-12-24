# Protection and shape

A base says what a project looks like. Protection says what is finished in one
repository. The two are separate: rules travel with a package, and protection
stays in the repository that wrote it. It is built, and specified in `docs/`:

| Part | Where |
|---|---|
| The four sentences, `protection`, and which setting applies | [LOCKS.MD](../docs/LOCKS.MD) |
| Freezing one thing | [LOCKS.MD, Frozen files](../docs/LOCKS.MD#frozen-files) |
| `appendOnly`, what counts as old, and what as a change | [LOCKS.MD, Append-only collections](../docs/LOCKS.MD#append-only-collections) |
| The shape: what a project and a layer may add | [CONFIG.MD, Building on a base](../docs/CONFIG.MD#building-on-a-base) |
| A layer in the project's own repository | [CONFIG.MD, A layer beside a project](../docs/CONFIG.MD#a-layer-beside-a-project) |
| What `lint --base` reports, a change to `extends` or `root` included | [LOCKS.MD, In a project with a base](../docs/LOCKS.MD#in-a-project-with-a-base) |
| Converting an espalier written with `locked`, `frozen` and `sealed` | [cli/migrate](../docs/cli/migrate/README.MD#protection) |

[RELEASES.MD](RELEASES.MD) designs what takes the place of `appendOnly`; the rest
stands.

This document keeps the reason for each choice, what can no longer be said, and
what is left out under **Deferred**.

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
word, a commit hook that compares with the last commit would fix a new migration as
soon as it is first committed.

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

**Leaving the shape is always reported.** The shape is enforced by the compiler, and
the one way around it is to stop extending the base. A project that locks nothing
would do that in silence, so a change to `extends` or `root` is reported whatever is
locked. Taking a base only adds limits, so it is not. A new version of the same base
is not either: the lockfile shows it, and what does not fit stops compiling.

**Old and changed are two questions.** Asked of the main branch alone, an approved edit
to a merged migration would be refused again at every later commit, and people would
learn to pass by the hook. Asked of `--base` alone, a hook would fix a new migration at
its first commit. So the main branch says what is old, and `--base` says since when.

**Moves are not followed.** A project that changes folders has no old members until
the move is merged. Finding them again would mean guessing at renames.

**The main branch is named, not guessed.** Another revision would give another answer
without a word, so `lint --base` stops until the key is there. `migrate` suggests a
branch and does not write it, for the same reason.

## What can no longer be said

- A project that extends a base and adds a rule outside it. It uses a layer.
- A base's file that is frozen in every project. A check says what must hold in it,
  and a project that wants the file left alone freezes it.
- A pattern whose members change and which takes no new one, what `sealed` said.
  Name the files instead.
- A member of an append-only collection that may still change. Its change is
  approved.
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
