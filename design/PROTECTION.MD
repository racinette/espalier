# Protection

One export says what is finished, `protection`, and a rule applies to everything
it matches unless an exception says that it is one. Both are built, and specified
in `docs/`:

| Part | Where |
|---|---|
| The values, which applies, what locked and frozen mean, the rules map | [LOCKS.MD](../docs/LOCKS.MD) |
| Members, and exceptions with `instanceOf = null` | [INSTANCES.MD, Members and exceptions](../docs/INSTANCES.MD#members-and-exceptions) |
| What a project may add to a base | [CONFIG.MD, Building on a base](../docs/CONFIG.MD#building-on-a-base) |
| Checking a change, and reading a revision older than `protection` | [LOCKS.MD, Checking against a base revision](../docs/LOCKS.MD#checking-against-a-base-revision) |
| Guarding a piece of work | [cli/guard](../docs/cli/guard/README.MD) |
| Marks, counted members and the guide that holds the rules map | [cli/build](../docs/cli/build/README.MD#the-rules-map) |
| Rewriting `locked`, `frozen` and `sealed`, and which espaliers are old | [cli/migrate](../docs/cli/migrate/README.MD#protection) |

This document keeps the reason for each choice, what can no longer be said, and
what is left out under **Deferred**.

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

**Locks are not marked beside code.** A lock covers rules, and the work beside
code is on files. A mark there tells an agent to leave alone the place it was
sent to. The rules map stands where rules are edited, and answers there.

**One order for rules and files.** Were a member's note to follow its directory
and its file its contract, one export would mean two things at one path.

**Layers do not merge.** Each answers by its own nearest statement and the
strictest answer holds, so a base's protection cannot be lifted, and a project's
own is told apart from its base's.

**A base's rule is never replaced.** A rule that says nothing about being
replaceable reads as binding. One meant to be optional is left out of the base.

**Free additions are decided in one place.** `src/layers.ts` limits what an
overlay adds under a base's lock, and answers `lint --base` for a project's own,
so the two cannot drift apart.

**An old espalier is recognized by what it holds.** Repositories record no
espalier version. The old exports show age, and so does the shipped guide without
a rules map, which is why `build` refuses to replace one while names beside a
pattern still wait for `migrate`. Where nothing shows it, `migrate` lists the
names and writes nothing, since a wrong exception releases a member from its rule
in silence.

## What can no longer be said

- Files that may be edited, in a set no pattern leaves open: name them instead.
- A member list that is closed under an abstract contract: name the members
  instead, with no pattern beside them.
- Files that are frozen under rules that are not locked.
- A guard that lets a folder's files be edited and none be added.

## Deferred

- **Inside a named instance**, a directory that reaches its holder, such as
  `[name](0..)/`, cannot be added directly, and neither can a note on a step of
  a recursive contract the instance inherits. Both are refused.
- **A legacy `ESPALIER.MD`** has no way to say `instanceOf = null`; `migrate`
  turns it into an `ESPALIER.mjs`, which has.
- **An instance of a `[name](0..)` contract's pattern at depth zero**, such as
  `test/unit/app.test.ts`, still cannot be declared; see
  [LAYERS.MD](LAYERS.MD#deferred). Until it can, a module there is refused
  unless it says `instanceOf = null`.
