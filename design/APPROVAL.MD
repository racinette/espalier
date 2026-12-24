# Approval and shape

A base says what a project looks like. `needsApproval` says what a person is asked
about before it changes in one repository. The two are separate: rules travel with a
package, and the setting stays in the repository that wrote it. It is built, and
specified in `docs/`:

| Part | Where |
|---|---|
| The three sentences, `needsApproval`, and which setting applies | [APPROVAL.MD](../docs/APPROVAL.MD) |
| Holding the files of one thing | [APPROVAL.MD, Files](../docs/APPROVAL.MD#files) |
| Every way approval can be taken away | [APPROVAL.MD, Taking approval away](../docs/APPROVAL.MD#taking-approval-away) |
| The shape: what a project and a layer may add | [CONFIG.MD, Building on a base](../docs/CONFIG.MD#building-on-a-base) |
| A layer in the project's own repository | [CONFIG.MD, A layer beside a project](../docs/CONFIG.MD#a-layer-beside-a-project) |
| What `lint --base` reports, a change to `extends` or `root` included | [APPROVAL.MD, In a project with a base](../docs/APPROVAL.MD#in-a-project-with-a-base) |
| Converting an espalier written with `locked`, `frozen` and `sealed` | [cli/migrate](../docs/cli/migrate/README.MD#needsapproval) |

What may not change once it is released is another question, asked of the release and
not of a mark: [RELEASES.MD](RELEASES.MD).

This document keeps the reason for each choice, what can no longer be said, and
what is left out under **Deferred**.

## Why it has this shape

**It is named after what it does.** `beforeRelease` says "do not break what people have",
and the rule decides. This says "ask me first", and a person decides. A word such as
"frozen" sounded finished and forever, while such a file changes whenever someone
agrees to it, and it left open what to do when the work needs that.

**Two keys, since they are two questions.** May this rule change, and may this file? One
word for both made a ladder of them: a file could be held only together with its rule,
and "is this rule settled" had three answers. As two booleans each is inherited, stated
and read by itself, and a file may be held while its guidance and checks go on
improving.

**Taking it away needs approval, whatever the other key says.** Files held under a rule
that may change look badly guarded: whoever may edit the rule could take the setting
out and then edit the file. That was once the reason for a single setting. The answer
belongs to the check instead. `lint --base` compares what needed approval with what
needs it now, for each key, and reports every way the answer became no. So `files`
without `rules` holds as well as both together.

**Approval stays home.** The setting asks someone to approve a change. A base has
nobody in the project to ask, and its rules cannot be edited there anyway. Carried
across, it had to mean "add nothing new", which is not approval but shape.

**A base holds no file of a project.** A configuration file belongs to the
project that has it, and is hardly ever the same in all of them. What must hold in
each, such as a compiler option that stays on, is a check, which travels with the
rules and says what is wrong. A project that wants to be asked about a file says so.

**The shape has no exceptions.** A template that a project may leave wherever it
is silent describes only part of the project, and an agent cannot tell which part.
Closed, the tree answers for every path.

**A layer is where architecture is added.** The need is real and has a place, one
that is written down, shared and reviewed as architecture. It takes no new
setting, since the espalier a command runs on is known.

**`files` is for one thing, and a pattern takes none.** Such a thing is marked by
hand, and any two revisions show whether it changed. Nobody marks the next migration,
and whether it may change depends on whether it is out. On a pattern, a commit hook
that compares with the last commit would hold a new migration as soon as it is first
committed. So a pattern's files are the matter of a `beforeRelease`, or of the directory
that holds them. `files: false` on a pattern is refused as well: it reads as if it freed
the files, and could not.

**A note follows `rules`, whichever files need approval.** It is part of the
architecture and not of the file, so holding a file does not stop anyone from
describing it.

**A pattern does not speak for its members' notes.** The rule for every feature and
the note on one feature change at different rates. In one project, 59 commits
changed the code of features and 32 changed notes on them. Taking the setting from
the directory lets a project decide for each place.

**Membership by default.** In the projects this was checked against, 331 modules
say that they follow the pattern beside them, and 29 are exceptions that say
nothing. The rare case, which is also the one that escapes a rule, is the one that
is written.

**Free additions are decided in one place.** `src/layers.ts` says whether a module
is a member or a rule of its own, for a project under its base and for
`lint --base` where rules need approval, so the two cannot drift apart.

**An old espalier is recognized by what it holds.** Repositories record no espalier
version. The old exports show age, and so does the shipped guide without a rules
map. Where nothing shows it, `migrate` lists the names beside a pattern and writes
nothing, since a wrong exception releases a member from its rule in silence.

**Leaving the shape is always reported.** The shape is enforced by the compiler, and
the one way around it is to stop extending the base. A project that asks approval for
nothing would do that in silence, so a change to `extends` or `root` is always
reported. Taking a base only adds limits, so it is not. A new version of the same base
is not either: the lockfile shows it, and what does not fit stops compiling.

**`--base` is one revision.** Compared with the last release as well, an approved edit
to a file would be reported on every commit until the next one, and people would
learn to pass by the hook. A project therefore cannot name further revisions for its
`needsApproval`. What has to be compared with the release says so in a rule, whose
approved findings are told apart from new ones.

## What can no longer be said

- A project that extends a base and adds a rule outside it. It uses a layer.
- A base's file that no project may change. A check says what must hold in it, and a
  project that wants to be asked about the file says so.
- A pattern whose members change and which takes no new one, what `sealed` said.
  Name the files instead, or let a `beforeRelease` hold the released ones together.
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
