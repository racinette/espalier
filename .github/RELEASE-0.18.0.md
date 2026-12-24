# Espalier 0.18.0

A base is now the shape of the projects that extend it: a project fills it in, and
nothing outside it can exist there. Protection stays in the repository that wrote
it. One export, `protection`, takes the place of `locked`, `frozen` and `sealed`,
and a pattern whose old files never change says `appendOnly`. Every espalier needs
`espalier migrate` once. See [Upgrading from 0.17.0](#upgrading-from-0170).

The whole model is four sentences:

1. A rule applies to everything it matches, unless a narrower pattern takes it or an
   exception says that it is one.
2. A project that extends a base follows the base's tree, and nothing outside that
   tree exists in it.
3. `protection` says what does not change in this repository without approval:
   nothing, the rules, or the rules and their files.
4. `appendOnly` says that a collection grows: new members may come, and old ones do
   not change.

## Breaking changes

- **A project adds no rules of its own to a base**, whether the base is locked or
  not. It creates files, declares members of the base's patterns, and adds guidance
  and checks to its rules. A new pattern, constraint or path fails with
  `outside_base`, and belongs in a [layer](#projects-and-layers).
- **A base's `locked` and `frozen` no longer reach the projects that extend it.** They
  protect the base's own source. **A project that relied on its base's lock is
  unlocked after the upgrade** until it adds a lock of its own. The last warning of
  `migrate` has the lines to add.
- **`locked`, `frozen` and `sealed` are refused.** A module that exports one
  fails to load, with a message naming `espalier migrate`.
- **A pattern cannot be frozen.** `"frozen"` is for one file, directory or declared
  group, and fixes its rule as well. A frozen directory or group admits no new file.
  A pattern says `appendOnly = true` instead.
- **`appendOnly` holds what is on the main branch.** `lint --base` reports an old member
  that changed since the revision it is given, so it needs `lint.main` in the
  configuration and stops with `main_unavailable` without it.
- **A name beside a pattern follows that pattern.** `billing/` beside
  `[feature]/` is an instance of it without `instanceOf`. A rule that is meant to
  be separate says `export const instanceOf = null`.
- **A base's rule is never replaced.** An exception to one, and a pattern that
  overlaps one, are refused.
- **Leaving a base needs approval.** `lint --base` reports a change to `extends` or
  `root` in a project on a base, even where nothing is locked.
- **Codes.** `lock_changed` is now `locked_module_changed`, `sealed_collection_changed`
  is `frozen_file_changed` with `added: true`, `locked_base_directory` is
  `outside_base`, and `conflicting_frozen` is `conflicting_protection`.
  `append_only_changed` and `main_unavailable` are new.
- **`espalier guard` has three flags**: `--close`, `--lock` and `--open`.
  `--edit`, `--add`, `--freeze` and `--seal` are gone. `--close` and `--open` take no
  pattern; name the directory that holds it.
- **JSON output and computed guidance** carry `protection`. `locked`, `lockedBy`,
  `frozen`, `frozenBy` and `sealedBy` are gone from `explain` answers, and
  `locked` from the context of `guidance` and `description` functions. A function
  that reads it fails, in `lint` and in `build`, with a message naming
  `protection`.

## Protection

```js
export const protection = "locked"; // "open", "locked" or "frozen"
```

| | Change a rule | Change a file | Add a member and its first note |
|---|---|---|---|
| `"open"`, the default | free | free | free |
| `"locked"` | approval | free | free |
| `"frozen"` | approval | approval | approval |

A module takes its own setting, or that of the nearest directory above it. A pattern's
does not pass to its members. A new pattern, a new constraint, a name no pattern
admits, an exception and a looser setting still need approval in a locked place,
because each lets something escape its rules. Adding a member does not.

## Append-only collections

```js
// espalier/migrations/[number=00000]_[name].sql.mjs
export const appendOnly = true;
```

```yaml
# espalier.config.yaml
lint:
  main: origin/main
```

A migration is written, committed and corrected as often as its branch needs, and is
fixed once it is on the main branch. An approved edit to a merged one is reported on
its pull request, and not again by a commit hook that runs `lint --base HEAD`. The
same export on a pattern directory holds each
directory fixed with all that is in it, and on a grouping, `appendOnly: true`, each
group. It is part of the rule, so a base's reaches its projects, and each names its
own `lint.main`. The generated documents and `espalier explain` say what may be added.

## Projects and layers

An espalier beneath a project, reached through `extends`, is a layer, and a layer may
add to the shape where the layers beneath it are silent. A project that needs a path
its base does not have writes one, in a package of its own or beside the project in
the same repository. The project's `lint` checks such a layer with it. `espalier help
config` has a complete example under "A layer beside a project".

## Which rules may change

`espalier build` writes a map of the locked and open rules into
`espalier/AGENTS.MD`, above the guide on writing rules, and `build --check` fails
when it is out of date. In a copy of the guide you keep as your own, it writes
only the map. Declaring a member leaves the map as it is. Under a base it says what
the project may add and what belongs in a layer.

The maps in the generated documents no longer mark locks, only freezes, ❄️ and
☀️, and `(append-only)` patterns. A document with four or more declared members that
say nothing but that they are frozen counts them in place of a row and a section for
each.

## Smaller changes

- `lint --base` in a project covers the project's own files and never reports an edit
  to a base, however `extends` reaches it.
- In a locked project, the first module on a rule its base wrote needs approval, since
  it changes that rule there. A member's first note does not.
- One change can upgrade a base and mend the project's rules: the revision before
  it is still read.
- A layer is checked by its rules alone: `espalier lint espalier
  espalier.config.yaml`, with `--base main` for what changed.
- `guard --open` takes a file that does not exist yet, and a guard with nothing to
  write says so.
- An ignored directory that holds nothing git would keep adds no row to the generated
  documents, so `build --check` gives the same answer in a fresh clone.
- A `lint` that stops on an error also prints, as text, the issues it had found by then.
  Only `--format jsonl` did.
- `migrate` plans every project before it writes, so a failure leaves every file
  as it was. It accepts a configuration with `extends`.

## Upgrading from 0.17.0

**1. Install the new version everywhere at once.** That is every `package.json` of a
workspace that names espalier, and every version pinned elsewhere: a commit hook,
a CI step, an `npx espalier@...`. Releases before this one skip `protection`
as an export they do not know, so one left behind reports no issues when a locked
rule or a frozen file changes. `migrate` refuses to write while a project, or one
nested in it, still installs or asks for an older version, but it cannot see a hook
or a CI step. Install the packages your rules import too, since `migrate` compiles the
espalier.

```bash
npm install --save-exact espalier@0.18.0
```

**2. Bases come first.** If you publish a base, upgrade it before the projects on it,
the lowest layer first, naming each configuration:

```bash
npx espalier migrate --config base/espalier.config.yaml
npx espalier migrate --config http/espalier.config.yaml
```

Check each by its rules alone, from its own folder: `npx espalier lint <rules>
espalier.config.yaml`. Then publish. If you use a base, install its version for this
release in the same change as espalier. `migrate` refuses a project whose base still
has the old exports and names the base. `migrate --dry-run` previews every layer
before any of them is written.

**3. Migrate each project.**

```bash
npx espalier migrate --dry-run
npx espalier migrate
```

Run it before `build`. It rewrites the exports in place, keeping comments: `frozen` on
a pattern becomes `appendOnly`, elsewhere `"frozen"`. It writes `instanceOf = null`
where a name was a rule of its own, and lists each. Its warnings end with what it
leaves to you:

- **`lint.main`**, where a collection is append-only. It suggests a branch and does not
  write it. Plain `lint` and `build` work without it, and `lint --base` does not. A
  repository that was not pushed yet has no `origin/main`: push it first. Write
  `origin/main` and not `main` wherever there is a remote, since a pull request's
  checkout in CI has no local `main`. CI
  needs the history of the branch too: `fetch-depth: 0` for `actions/checkout`.
- **`sealed` without `frozen`** has no translation, and `lint` refuses the module until
  you decide. `sealed` let no file join and let the files change; `appendOnly` is the
  other way round. Files that do not change either take `"frozen"`, on a directory or
  a declared group. A fixed set of files that do change is written as one rule for
  each name, with no pattern.
- **Stricter.** A frozen directory that was not sealed admits no new files now. If
  they should still come, say `"locked"` there and `appendOnly` on the pattern, or
  `"frozen"` on each finished file. `frozen = false` on one member of a frozen pattern
  is removed: an append-only one holds them all, and a change to one is approved.
  `locked = false` under a freeze is removed.
- **Looser.** A file pattern that was frozen and sealed admits new files now.
- **Names of unknown age.** Where nothing shows that an espalier is older than
  this release, it lists each name that follows a pattern without saying so
  and changes none.

**4. In a project on a base**, it also names what the base used to do there:

- **Rules of your own outside the base.** Move them to a layer; the warning gives the
  steps.
- **The base's lock. Without this step the project is not locked any more.** It asked
  approval for changes to your notes on its rules. To keep that, add
  `protection = "locked"` to your own `espalier/ESPALIER.mjs`. The warning also names
  the folders the base left open, and the rules it locked inside them, each with the
  module to write. It is the last warning `migrate` prints.
- **Files the base froze.** Add `protection = "frozen"` to a module of your own for each
  that should stay as it is. If you publish the base, a check that says what must hold
  in the file serves every project better.
- **Your thaws of the base's freezes and locks.** They do nothing now and can go.

**5. Check, build and format.**

```bash
npx espalier lint
npx espalier build
```

Then run your formatter over the rule modules: `migrate` follows the quotes a file uses
and nothing else of its style.

**6. Change these by hand**, in the same commit:

- `guidance` and `description` functions that read `locked` from their context.
  `migrate` names them; `protection !== "open"` is what `locked` was. In a base they
  now see the setting of the project that is built, so text that says "this espalier is
  locked" says so only where the project has a lock of its own.
- Tests and other code that import rule modules and read `locked`, `frozen` or
  `sealed`.
- Tests that run `lint --base` in a temporary repository of their own. Where a
  collection is append-only, that repository needs the revision `lint.main` names, or
  the run stops with `main_unavailable`: `git update-ref refs/remotes/origin/main HEAD`
  gives it an `origin/main`.
- A hook, script or CI step that decides by reading those exports, passes `--freeze`,
  `--seal`, `--edit` or `--add` to `guard`, or lists the codes a person must approve.
  One that looks for `locked = true` or for a code that no longer exists finds nothing
  and lets everything through. An edit to a merged migration is `append_only_changed`
  now, not `frozen_file_changed`, so a gate that picks out codes by `locked_`, `frozen_`
  and `sealed_` misses it.
- A gate that ships with a base and asks whether the base is locked. The project's own
  `espalier/ESPALIER.mjs` is what counts.
- A gate that protects all of `espalier/` by path. `build` now writes
  `espalier/AGENTS.MD` there, so let that file through, or let the gate ask
  `build --check` instead.

**The upgrade needs approval once.** In a locked espalier it changes locked
modules, so `lint --base` against a revision before it reports each as
`locked_module_changed`. A later change is checked as usual.

## Known limits

- An edit to an old member that is pushed straight to the main branch is not seen by a
  later check, since the branch is then compared with itself. A commit hook that runs
  `lint --base HEAD`, or a check on the pull request, sees it before.
- Moving a project to another folder of its repository makes every append-only member
  look new until the move is merged. Merge the move by itself.
- What a project lists in `.espalierignore` is outside its base's shape.

Full changes: https://github.com/racinette/espalier/compare/v0.17.0...v0.18.0
