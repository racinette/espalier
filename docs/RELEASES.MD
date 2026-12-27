# Checks against the last release

A release is a promise. Once version 1 of an API is out, it may grow and may not
break whoever calls it. Once a migration has run on a real database, it does not
change. Before that, either may change freely. What a change may do depends on the
thing, so the rule for that thing decides, by comparing the project with what was
last released.

Two questions are asked of a change, each with a revision of its own:

| Question | Asked by | Compared with |
|---|---|---|
| Did someone change this without approval? | [`needsApproval`](APPROVAL.MD) | the revision `--base` names |
| Does this break something people already have? | `beforeRelease` | the last release, [`lint.released`](#what-counts-as-a-release) |

## `beforeRelease`

A rule exports it beside `lint`:

```js
// espalier/migrations/[number=00000]_[name].sql.mjs
export function beforeRelease({ change, emit }) {
  if (change === "added") return;
  emit({ code: "migration_changed", message: "This migration is released. Add a new one instead." });
}
```

A rule that lets a released file change in some ways reads both sides. It names each
break with a [`key`](#what-an-approval-covers), since the file goes on changing:

```js
// espalier/openapi.json.mjs
import { breaksOf } from "../tools/breaks.mjs";

export async function beforeRelease({ change, read, released, emit }) {
  if (change === "added") return;
  if (change === "deleted") return emit({ code: "api_deleted", message: "Callers rely on this API." });
  const before = JSON.parse(await released.read());
  const after = JSON.parse(await read());
  for (const problem of breaksOf(before, after, "/api/v1/"))
    emit({ code: "breaks_v1", key: problem, message: `${problem}. Add it to v2 instead.` });
}
```

It may stand wherever `lint` may, and receives what `lint` receives there, with a
second side, `released`:

| On | Runs | Receives besides |
|---|---|---|
| a rule or a constraint | once for each file it matches that was added, modified or deleted since the release | `change`, `released.read`, `released.files` |
| an aggregate constraint | once | `released.matches`, `released.read`, `released.files` |
| a grouping or a declared group | once for each group on either side | `released.matches`, `released.read`, `released.files` |

- `change` is `"added"`, `"modified"` or `"deleted"`, measured from the release. A
  file that is corrected ten times before its first release is `"added"` each time.
  A renamed one is a deletion and an addition.
- `read()` of a deleted file fails, and so does `released.read()` of an added one.
  `released.read(path)` reads another file, and `released.files(glob)` lists them, as
  `read` and `files` do for the working tree.
- `released` gives files, and runs none of the released code. What a rule needs to
  compare has to be in git: a committed `openapi.json`, and not the program that
  writes it.
- `released.revision` is the commit, for messages.
- An aggregate or a grouping runs whether or not something changed, so it compares
  `matches` with `released.matches` itself. Each is empty where that side has none.

The rules are those of the working tree, applied to both sides: which files exist for
espalier, which rule each belongs to and what its captures are. The released rules are
not read, so a new check judges what was released before it existed. A rule that is
removed takes its check with it, so ask [approval](APPROVAL.MD) for the rule.

`beforeRelease` is part of a rule. A [base's](CONFIG.MD#building-on-a-base) reaches the
projects on it, an instance has its pattern's and may add one, and nothing takes one
away. The [typed helpers](TYPES.MD#typed-linter-helpers) and
[`runRule`](API.MD#testing-a-beforerelease) know it.

### A directory that is finished once it is released

A file may join a new directory and not a released one. Which it is, the release says:

```js
// espalier/releases/v[release=0+]/[...path]/finished.mjs
export const targets = ["**"];

export async function beforeRelease({ change, captures, released, emit }) {
  const old = await released.files(`releases/v${captures.release}/**`);
  if (change === "added" && old.length === 0) return;
  emit({ code: "release_changed", message: "This release is out. Its files stay as they are." });
}
```

It is a constraint because an `ESPALIER.mjs` owns no file, and so runs no check. A
grouping says the same of a group, by comparing its two sides.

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

The tag is found as `git describe --tags` finds it: a tag with a message or without
one, on `HEAD` itself or behind it. A tag that is only on another branch is not in this
history. Once a commit is tagged, it is itself the last release.

A module is for what git cannot tell, such as a deployment recorded in a file. The
revision it returns is compared as it is, also where `HEAD` does not contain it:

```js
// tools/released.mjs
import { readFileSync } from "node:fs";
import path from "node:path";

export default ({ root }) =>
  JSON.parse(readFileSync(path.join(root, "deployments/production.json"), "utf8")).commit ?? null;
```

Each project says it for itself: tags and branches belong to one repository, so a
base's value is not inherited, and neither is a parent's by a nested project.

**With no release yet, nothing is promised.** Where no tag matches, or the module
returns `null`, no `beforeRelease` runs, and `lint --base` says so in one line, so that
a missing tag is seen. In JSON output the line is a `warning` record. The checks begin
with the first release.

**What cannot be answered stops the run**, with `released_unavailable`: no
`lint.released` where the espalier or its base has a `beforeRelease`, a revision that is
not there, a module that fails, and no matching tag in a shallow clone, which may only
lack it. In CI, check out the full history with its tags, such as `fetch-depth: 0`.

**A change cannot choose what it is compared with.** The setting is read at the
revision `--base` names where that has one, and its module there too, with what it
imports. A setting or a module that the change adds is read from the working tree, so
it works in the commit that brings it. While anything needs approval at the revision, a
change to either is [`config_changed`](APPROVAL.MD#checking-against-a-base-revision).

## When it runs, and approval

`lint --base <rev>` runs it. Plain `lint` never consults git, and says nothing of it.

```bash
espalier lint --base HEAD          # commit hook
espalier lint --base origin/main   # pull request
espalier lint --base v1.4.0        # before a release: everything since the last one
```

A finding can be approved, as a change to a rule that needs approval can: sometimes
version 1 is broken on purpose. **An approval lasts.** What the `--base` revision has
already is not reported again, so the next commit is not refused for the last one's
break.

So each run reports what is new since its base, and a run against the last release
lists every break that the next one will contain, the approved ones included. That
list belongs in the release procedure, before the tag is made.

### What an approval covers

**The change as it was approved.** A finding that `--base` has already is left out while
what the rule judged is the same on both sides: the content of the file, or, for an
aggregate or a grouping, the paths and contents of its `matches`. A released migration
that is edited with approval, and then edited again, is reported again.

**Or one named break, whatever else changes.** `openapi.json` changes with most
features, and an edit elsewhere in it must not ask again for a field that version 1 has
lost with approval. A finding says which break it is with `key`:

```js
emit({ code: "breaks_v1", key: problem, message: `${problem}. Add it to v2 instead.` });
```

It is then left out wherever `--base` has the same code and key at the same path, from
the same rule, and for a grouping about the same group.

| | Without `key` | With `key` |
|---|---|---|
| Same code, path and rule, and same group | counts | counts |
| Same message and metadata | counts | does not |
| Same content of what was judged | counts | does not |
| Same line and column | does not | does not |

- A `key` names what breaks, such as `GET /users: name`, one string for each break. One
  constant string would approve every later break with the first, so leave `key` out where
  a finding is about the whole file. A line number or a count in it asks again when that moves.
- **What the rule judged is its own file**, also where `path` attaches the finding to
  another, and never what else it read. Say that a rule on `schema.json` also reads the
  files it refers to. Once an edit to `schema.json` is approved, a new break in one of
  those passes if the rule words it like the approved one. So such a rule names what it
  found in a `key`. While `schema.json` is as it was released the rule is not asked at
  all, so to see every change, make it an aggregate over all of the files.
- An aggregate or a grouping without a `key` asks again when any of its matches changes
  or a new one comes, so one over many files names a `key`.
- One run may report a key more than once, and all of it stands or falls together.
  Several files that report the same key in the same words report it once.
- A `lint` that emits a `key` stops the run with `invalid_issue`. Nothing it finds is
  approved, so the key would promise what does not happen.

What was repaired and comes back is new, and asks again.

### How `--base` is asked

- Lint runs the rules that found something once more, on the files of that revision and
  with [addons](CONFIG.MD#addons) prepared from them. A rule that fails there, on a file
  it cannot read, approves nothing, and one line says so.
- A `--base` that the last release came after approves nothing: it differs from the
  release for reasons of its own. Everything since the release is reported.
- An [ignore marker](cli/lint/README.MD#ignoring-a-warning) does not apply, to an error
  or to a warning. Approval is the way past.

### Approval in a commit gate

A finding that a person may approve carries `approvable: true` in JSON output and in
what [`check()`](API.MD) returns: every one of a `beforeRelease`, those of
`needsApproval`, and [`debt_added`](APPROVAL.MD#debt). A gate reads that field and needs no list of
codes, which goes stale in silence when a code is added:

```bash
espalier lint --base HEAD --format jsonl > /tmp/findings.jsonl
jq -e -s 'all(.[]; .kind != "failure" and (.severity != "error" or .approvable or .debt or .ignored))' /tmp/findings.jsonl
```

The second command succeeds where nothing failed and every error is one that a person
may approve, or one that a marker covers: [debt](cli/lint/README.MD#recording-debt) keeps the
severity `error`, and debt that is new is a `debt_added` beside it.

A rule cannot make its `beforeRelease` final. Its author would be deciding for whoever
releases, and what must never pass in any version belongs in `lint`.

### Runs that cover less

- Path arguments select files, those the release has and the working tree lacks
  included. An aggregate or a group runs whole when one of its files is selected, on
  either side.
- A [base checked by its rules alone](APPROVAL.MD#a-change-to-a-base) has no files, so no
  `beforeRelease` runs, and the run says so. It needs no `lint.released`.
- Under a [guard](cli/guard/README.MD), nothing is different: the guard commit is a
  `--base` like any other, and holds what was approved before the work began.

## Known limits

- **A release that is not marked is not seen.** A project that deploys by hand and
  makes no tag has nothing to compare with, and its migrations stay free to change.
  The line `lint --base` prints is the only sign.
- **One project has one release.** Where parts of a repository are released
  separately, each is an espalier of its own, with its own setting.
- **A project moved to another folder** has no files at its path in the last release,
  so everything in it is added until the next.
- **A link that leaves the repository's tree** is not followed on the released side, so
  what it leads to seems added.
- **A duplicate number**, where two branches each add migration `0005`, is no
  matter of releases. It is a `lint` of both files, once both are in one tree.
- **Whoever may change the rule may remove the check.** Ask approval for the rule.
