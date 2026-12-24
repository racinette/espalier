# Espalier 0.18.0

A rule now applies to everything it matches, and one export, `protection`, says
what is finished. It takes the place of `locked`, `frozen` and `sealed`, and
every espalier needs `espalier migrate` once. Adding a member to a locked
architecture no longer needs approval. See [Upgrading from
0.17.0](#upgrading-from-0170).

## Breaking changes

- **`locked`, `frozen` and `sealed` are refused.** A module that exports one
  fails to load, with a message naming `espalier migrate`.
- **A name beside a pattern follows that pattern.** `billing/` beside
  `[feature]/` is an instance of it without `instanceOf`. A rule that is meant to
  be separate says `export const instanceOf = null`.
- **`"frozen"` is stricter than `frozen = true`.** It fixes the rule as well as
  the files, and a frozen directory or declared group admits no new file.
- **A base's rule is never replaced**, whether the base is locked or not. A
  project adds to it and declares members of its patterns. An exception to a
  base's rule and a pattern that overlaps one are refused.
- **`lock_changed` and `sealed_collection_changed` are gone.** The first is now
  `locked_module_changed`, the second `frozen_file_changed` with `added: true`.
- **`espalier guard` has three flags**: `--close`, `--lock` and `--open`.
  `--edit`, `--add`, `--freeze` and `--seal` are gone.
- **JSON output and computed guidance** carry `protection`. `locked`, `lockedBy`,
  `frozen`, `frozenBy` and `sealedBy` are gone from `explain` answers, and
  `locked` from the context of `guidance` and `description` functions. A function
  that reads it fails, in `lint` and in `build`, with a message naming
  `protection`.
- **`conflicting_frozen` is now `conflicting_protection`.**

## One setting

```js
export const protection = "locked"; // "open", "locked" or "frozen"
```

| | Change a rule | Change a merged file | Add a member and its first note |
|---|---|---|---|
| `"open"`, the default | free | free | free |
| `"locked"` | approval | free | free |
| `"frozen"` | approval | approval | free under a frozen pattern; in a frozen directory or group the new file needs approval |

A new pattern, a new constraint, a name no pattern admits, an exception and a
looser setting still need approval in a locked place, because each lets something
escape its rules. `espalier help locks` is rewritten around this.

## Which rules may change

`espalier build` writes a map of the locked and open rules into
`espalier/AGENTS.MD`, above the guide on writing rules, and `build --check` fails
when it is out of date. In a copy of the guide you keep as your own, it writes
only the map. Declaring a member leaves the map as it is. Where espaliers are
nested, each has its own map and the one around them names them.

The maps in the generated documents no longer mark locks, only freezes, ❄️ and
☀️. A document with four or more declared members that say nothing but that they
are frozen counts them in place of a row and a section for each.

## With `extends`

- A project declares members of a base's patterns, and describes them, without
  approval and without `instanceOf`.
- Each layer keeps its own protection. `lint --base` in a project covers the
  project's own files and never reports an edit to a base, however `extends`
  reaches it.
- One change can upgrade a base and mend the project's rules: the revision before
  it is still read.
- A change to a base that is rules alone, with no project beside it, can be
  checked: `espalier lint --base main rules espalier.config.yaml`. See `espalier
  help locks`.

## Smaller changes

- `guard --open` takes a file that does not exist yet, and a guard with nothing to
  write says so.
- An instance may declare rules for paths its contract is silent on.
- `migrate` plans every project before it writes, so a failure leaves every file
  as it was. It accepts a configuration with `extends`.

## Upgrading from 0.17.0

**Install the new version everywhere at once.** That is every `package.json` of a
workspace that names espalier, and every version pinned elsewhere: a commit hook,
a CI step, an `npx espalier@...`. Releases before this one skip `protection`
as an export they do not know, so one left behind reports no issues when a locked
rule or a frozen file changes. `migrate` refuses to write while a project, or one
nested in it, still installs or asks for an older version, but it cannot see a hook
or a CI step.

Install the packages your rules import too, since `migrate` compiles the espalier
to find the names that were exceptions.

```bash
npm install --save-exact espalier@0.18.0
npx espalier migrate --dry-run
npx espalier migrate
npx espalier lint
npx espalier build
```

Run `migrate` before `build`. It rewrites the three exports in place, keeping
comments, and writes `instanceOf = null` where a name was a rule of its own,
listing each. It follows the quotes a file uses and nothing else of its style, so
run your formatter over the rule modules afterwards.

After it, `lint` without `--base` reports what it reported before, apart from what
`migrate` lists. `lint --base` asks approval for other things than it did, by the
new rules above: members of a pattern no longer need it, and the next two points
say where a lock now covers more or less. `migrate` lists:

- **Stricter.** A frozen directory that was not sealed admits no new files now. If
  they should still come, say `"locked"` on the directory and `"frozen"` on the
  pattern or on each finished file. A `locked = false` under a freeze is removed.
  A member answers to its pattern first, so one that was free under an open
  directory is locked where its pattern is.
- **Looser.** A file pattern that was frozen and sealed admits new files now. A
  base's lock no longer asks approval for what a project adds or for its notes on
  the base's rules: say `protection = "locked"` in the project's own
  `espalier/ESPALIER.mjs` to keep asking. `migrate` gives the line where it
  applies and does not write it.
- **Closed again.** Each layer's setting holds by itself, so a `locked = false` in
  one base no longer opens a place that a base above it locks. The base that locks
  says `"open"` there. A project's own rules in such a place are refused, and
  `migrate` lists them.
- **Yours to decide.** `sealed` without `frozen` has no translation. Files that do
  not change either take `"frozen"`; a fixed set of files that do is written as
  one rule for each name, with no pattern. `lint` refuses the module until then.
- **Names of unknown age.** Where nothing shows that an espalier is older than
  this release, `migrate` lists each name that follows a pattern without saying so
  and changes none.

**Bases come first.** A project whose base has the old exports is refused, with
the base named. If you publish a base, migrate it, lowest layer first with
`--config`, and publish that version for this release; its users then upgrade the
base and espalier in one change. A name of a project that replaced a base's rule
follows that rule now, and `migrate` reports it. `migrate --dry-run` works at every
layer before any of them is written. A thaw over a base's freeze is
removed: to change such a file, make the edit and approve the finding.

**The upgrade needs approval once.** In a locked espalier it changes locked
modules, so `lint --base` against a revision before it reports each as
`locked_module_changed`. A later change is checked as usual. A project that only
its base locked has nothing of its own to approve: its rule modules may change in
the same commit, and stay free afterwards unless it adds a lock of its own.

**Commit the gate with it.** A hook or a CI step that decides by reading
`locked = true` finds none once the espalier is migrated, and lets everything
through. Change it in the commit that holds the migration, not after it.

**Change these by hand.** `migrate` rewrites the exports of rule modules only.

- `guidance` and `description` functions that read `locked` from their context
  read `protection`. `migrate` names them; `protection !== "open"` is what `locked`
  was.
- Tests and other code that import rule modules and read their exports.
- A gate that protects all of `espalier/` by path. `build` now writes
  `espalier/AGENTS.MD` there, so let that file through, or let the gate ask
  `build --check` instead. Declaring a member does not change it, and a changed
  setting does.

A script, a commit
hook or a CI step of your own that reads `locked`, `frozen` or `sealed` exports,
passes `--freeze`, `--seal`, `--edit` or `--add` to `guard`, or matches
`lock_changed` or a `sealed_` code, needs the new names. Look at one that lists
the codes a person must approve with care: a code that no longer exists never
matches.

**Tidy up if you like.** A `protection = "open"` that only left room for members
under a lock is no longer needed. Removing it also stops that place from admitting
rules that escape the pattern.

Full changes: https://github.com/racinette/espalier/compare/v0.17.0...v0.18.0
