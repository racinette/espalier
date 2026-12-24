# Checks against the last release

Once version 1 of an API is out, it may grow and may not break whoever calls it. Once a
migration has run, it does not change. A rule says so in `beforeRelease`, by comparing
the project with its last release. It is built, and specified in `docs/`:

| Part | Where |
|---|---|
| `beforeRelease`: where it stands, when it runs, what it receives | [RELEASES.MD](../docs/RELEASES.MD#beforerelease) |
| `lint.released`: tags, a branch, a module, and no release yet | [RELEASES.MD, What counts as a release](../docs/RELEASES.MD#what-counts-as-a-release) |
| What an approval covers, `key` and `approvable` | [RELEASES.MD, When it runs, and approval](../docs/RELEASES.MD#when-it-runs-and-approval) |
| What the check does not see | [RELEASES.MD, Known limits](../docs/RELEASES.MD#known-limits) |
| Testing one with plain data | [API.MD](../docs/API.MD#testing-a-beforerelease) |
| Converting a pattern that was `frozen` or `sealed` | [cli/migrate](../docs/cli/migrate/README.MD#needsapproval) |

This document keeps the reason for each choice, and what was left out.

## Why it has this shape

**A release, and not the main branch.** Main is where work is collected. Nobody
relies on it until it is released, so a check against main asks approval for breaking
what nobody has. It also fails a project whose work is committed to main, since a
change that is pushed is then compared with itself. Where merging is releasing, the
setting names the branch.

**A function, and not a setting.** "Nothing old changes" is one thing a collection may
want, and a setting could say it. An API may change in some ways and not in others, and
only its rule can tell them apart. The simple case is a function of three lines.

**One hook, and not one for each moment.** A commit promises nothing to anyone, so
there is nothing for a `beforeCommit` to compare with. The name says what is compared,
and the check runs on every commit, so that whoever makes a break hears of it then.

**The rule is told what changed, and decides whether it may.** Were it called for old
files only, a rule for migrations would report without a condition, and nobody
reading it could tell what it checks.

**The working tree's rules judge both sides.** A check written today can then hold what
was released last year, and no code of a release has to run or even load. The price is
that a rule which is renamed or narrowed sees the release through its new pattern, and
a file that no rule matches any more is in neither side.

**An approval covers what was approved.** Nothing is recorded when a break is approved:
the base revision holds it, so asking the same rules about that revision answers. It
costs a second run of the rules that found something, and none where nothing was found.
Whether the answer covers a later edit depends on the thing. A second edit of a released
migration is a new decision, though the rule says the same words about it. A second edit
of `openapi.json` is not, while the break in it is the approved one. Only the rule can
tell the two apart, and the rule that says nothing has to be the safe one: so contents
count until a `key` names the break. Were the finding alone compared, one approved edit
would free the migration for good. Were contents always compared, one approved break
would be reported with every later edit until the next release.

**A `key`, and not the message.** A message is written for a reader and gets reworded,
which would ask again for every approved break. A field of its own also shows, where the
rule is reviewed, that it chose to be approved by name.

**What counts is what the rule was asked about, and not all it read.** What a rule reads
through an addon is not seen, so a comparison of everything read would promise more than
it holds. The file or the matches are known exactly.

**The line does not count, and the group does.** A line moves with every edit above it.
Groups have no path of their own, only their directory's, so without their captures one
group's approved break would let through the same break in the group beside it.

**A base side that cannot be asked approves nothing.** A rule may fail on the files of
the revision before, because a change mended them. Stopping would refuse the repair, and
silence would pass a break unseen. Reporting it again asks once too often, which a
person can answer.

**`null` is said, and anything else unknown stops.** "Nothing was released" and "I
could not find out" look alike in a list of tags, and only the second hides a broken
check. A shallow clone is the common case of it.

**The setting is read where the change starts, and a new one at once.** A change that
could name its own release would pass whatever it breaks. The first one has nothing to
be read from, and the reviewer sees it arrive.

**`needsApproval` keeps its own revision.** Compared with the last release, an approved
edit to such a file would be reported on every commit until the next one.

**Approval is a field, and not a list of codes.** A rule names its own codes, so a gate
that lists them goes stale in silence. Whether a finding may be approved follows from
the check that made it, and is not the rule's to choose: whoever wants no exception
writes a `lint`.

## Left out

- **Several releases at once**, such as every supported version. Each adds a run, and
  no project asked for it. A module can return one of them.
- **A release for each rule.** Parts that are released separately are espaliers of their
  own.
- **Following a rename.** A deletion and an addition are what whoever uses the old path
  sees.
