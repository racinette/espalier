# Checks against the last release

A release is a promise. Once version 1 of an API is out, it may grow and may not
break whoever calls it. Once a migration has run on a real database, it does not
change. Before that, either may change freely. What a change may do depends on the
thing, so the rule for that thing decides, by comparing the project with what was
last released.

`docs/` specifies what the tool does now: `appendOnly`, compared with `lint.main`,
and `lint.bases`. This document describes what takes the place of all three.

## Two questions

| Question | Asked by | Compared with |
|---|---|---|
| Did someone change this without approval? | `protection` | the revision `--base` names |
| Does this break something people already have? | `beforeRelease` | the last release, `lint.released` |

`"locked"` and `"frozen"` do not change.

## `beforeRelease`

A rule exports it beside `lint`:

```js
// espalier/migrations/[number=00000]_[name].sql.mjs
export function beforeRelease({ change, emit }) {
  if (change === "added") return;
  emit({ code: "migration_changed", message: "This migration is released. Add a new one instead." });
}
```

```js
// espalier/openapi.json.mjs
import { breaksOf } from "../tools/breaks.mjs";

export async function beforeRelease({ change, read, released, emit }) {
  if (change === "added") return;
  if (change === "deleted") return emit({ code: "api_deleted", message: "Callers rely on this API." });
  const before = JSON.parse(await released.read());
  const after = JSON.parse(await read());
  for (const problem of breaksOf(before, after, "/api/v1/"))
    emit({ code: "breaks_v1", message: `${problem}. Add it to v2 instead.` });
}
```

It may stand wherever `lint` may, and receives what `lint` receives there, with a
second side, `released`:

| On | Runs | Receives besides |
|---|---|---|
| a rule or a constraint | once for each file that was added, modified or deleted since the release | `change`, `released.read`, `released.files` |
| an aggregate constraint | once | `released.matches`, `released.read`, `released.files` |
| a grouping | once for each group on either side | `released.matches`, `released.read`, `released.files` |

- `change` is `"added"`, `"modified"` or `"deleted"`, measured from the release. A
  file that is corrected ten times before its first release is `"added"` each time.
  A renamed one is a deletion and an addition.
- `read()` of a deleted file fails, and so does `released.read()` of an added one.
- `released` gives files, and runs none of the released code. What a rule needs to
  compare has to be in git: a committed `openapi.json`, and not the program that
  writes it.
- `released.revision` is the commit, for messages.

The rules are those of the working tree, applied to both sides. The released rules
are not read, so a new check judges what was released before it existed. A rule that
is removed takes its check with it, and it is a lock that guards the rule.

`beforeRelease` is part of a rule, so a base's reaches the projects on it, and a
project may add its own and never remove one.

## What counts as a release

```yaml
lint:
  released: v*
```

| Value | The release is |
|---|---|
| with a `*`, such as `v*` or `cinema@*` | the nearest matching tag in the history of `HEAD` |
| another revision, such as `origin/main` | the commit where `HEAD` left it; for a project where every merge goes live |
| a path ending in `.mjs` | what the module's default export returns for `{ root }`: a revision, or `null` for none yet |

Each project says it for itself: tags and branches belong to one repository, so a
base's value is not inherited, and neither is a parent's by a nested project.

**With no release yet, nothing is promised.** Where no tag matches, or the module
returns `null`, no `beforeRelease` runs, and `lint --base` says so in one line, so
that a missing tag is seen. The checks begin with the first release.

**What cannot be answered stops the run**, with `released_unavailable`: no
`lint.released` where the espalier or its base has a `beforeRelease`, a revision that
is not there, a module that fails, and no matching tag in a shallow clone, which may
only lack it. The message names the fetch depth for CI.

The setting and its module are read at the revision `--base` names, where that has
them, so a change cannot choose what it is compared with. While anything is locked
there, a change to either is `locked_config_changed`.

## When it runs, and approval

`lint --base <rev>` runs it. Plain `lint` never consults git, and says nothing of it.

```bash
espalier lint --base HEAD          # commit hook
espalier lint --base origin/main   # pull request
espalier lint --base v1.4.0        # before a release: everything since the last one
```

A finding can be approved, as a change to a locked rule can: sometimes version 1 is
broken on purpose. **An approval lasts.** A finding that the `--base` revision has
already is not reported again, so the next commit is not refused for the last one's
break, even when it edits the same file. Two findings are the same when their code,
message, path and metadata are; the line does not count, since it moves.

So each run reports what is new since its base, and a run against the last release
lists every break that the next one will contain, the approved ones included. That
list belongs in the release procedure, before the tag is made. Once a commit is
tagged, it is itself the last release.

Findings that a person may approve carry `approvable: true` in JSON output: those of
`beforeRelease`, and those of `protection`. A commit gate reads that field and needs
no list of codes, which goes stale in silence when a code is added.

## What it replaces

| Now | Becomes |
|---|---|
| `appendOnly` on a pattern | a `beforeRelease` that reports every change but `"added"` |
| `appendOnly` on a pattern directory or a grouping | the same, which also refuses an added file where the directory or group was released |
| `lint.main` | `lint.released` |
| `lint.bases` | `lint.released`; `protection` answers to `--base` alone |
| `append_only_changed`, `main_unavailable`, `invalid_bases` | the rule's own codes, and `released_unavailable` |
| `(append-only)` in generated documents | the rule's guidance, which says what may change |

A file added to a released directory is recognized by what the release holds there:

```js
// espalier/releases/v[release=0+]/[...path]/finished.mjs, a constraint with targets
export async function beforeRelease({ change, captures, released, emit }) {
  const old = await released.files(`releases/v${captures.release}/**`);
  if (change === "added" && old.length === 0) return;
  emit({ code: "release_changed", message: "This release is out. Its files stay as they are." });
}
```

`appendOnly` and `lint.main` were never published. `lint.bases` was: the key is
refused with a message that names `lint.released`, and it is a breaking change in the
release notes. `migrate` rewrites `frozen` on a pattern, which was published, as the
first function above, and says that a change is now compared with the last release and
that `lint.released` has to be chosen. Until it is, `lint --base` stops, so nothing is
left unguarded in silence.

## Why it has this shape

**A release, and not the main branch.** Main is where work is collected. Nobody
relies on it until it is released, so a check against main asks approval for breaking
what nobody has. It also fails a project whose work is committed to main, since a
change that is pushed is then compared with itself. Where merging is releasing, the
setting names the branch.

**A function, and not a setting.** `appendOnly` said one thing, that nothing old
changes. An API may change in some ways and not in others, and only its rule can tell
them apart. The one setting is a function of three lines.

**One hook, and not one for each moment.** A commit promises nothing to anyone, so
there is nothing for a `beforeCommit` to compare with. The name says what is compared,
and the check runs on every commit, so that whoever makes a break hears of it then.

**The rule is told what changed, and decides whether it may.** Were it called for old
files only, a rule for migrations would report without a condition, and nobody
reading it could tell what it checks.

**The approved break is recognized by its finding.** `openapi.json` changes with most
features. Were a file reported whenever it differs from the release, one approved
break would be reported with every later edit until the next release.

**`protection` keeps its own revision.** Compared with the last release, an approved
edit to a frozen file would be reported on every commit until the next one.
`lint.bases` put both questions in one list, and had that effect.

## Known limits

- **A release that is not marked is not seen.** A project that deploys by hand and
  makes no tag has nothing to compare with, and its migrations stay free to change.
  The line `lint --base` prints is the only sign.
- **One project has one release.** Where parts of a repository are released
  separately, each is an espalier of its own, with its own setting.
- **A project moved to another folder** has no files at its path in the last release,
  so everything in it is added until the next.
- **A duplicate number**, where two branches each add migration `0005`, is no
  matter of releases. It is a `lint` of both files, once both are in one tree.
- **Whoever may change the rule may remove the check.** Lock the rule.
