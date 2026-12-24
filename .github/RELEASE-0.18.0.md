# Espalier 0.18.0

A base is now the shape of the projects that extend it: a project fills it in, and
nothing outside it can exist there. What a person approves is said in one export,
`needsApproval`, in place of `locked`, `frozen` and `sealed`, and it stays in the
repository that wrote it. A new one, `beforeRelease`, lets a rule compare a change with
the last release: a migration that ran does not change, and version 1 of an API may grow
and not shrink. Every espalier needs `espalier migrate` once. See
[Upgrading from 0.17.0](#upgrading-from-0170).

The whole model of who may change what is three sentences:

1. A rule applies to everything it matches, unless a narrower pattern takes it or an
   exception says that it is one.
2. A project that extends a base follows the base's tree, and nothing outside that
   tree exists in it.
3. `needsApproval` says what does not change in this repository without a person's
   approval: rules, files, or both.

## Breaking changes

- **A project adds no rules of its own to a base**, whatever the base says about
  approval. It creates files, declares members of the base's patterns, and adds guidance
  and checks to its rules. A new pattern, constraint or path fails with `outside_base`,
  and belongs in a [layer](#projects-and-layers).
- **A base's `locked` and `frozen` no longer reach the projects that extend it.** What a base
  asks approval for is its own source. **In a project that relied on its base's lock the
  rules are free to change after the upgrade** until it asks for approval itself. The
  last warning of `migrate` has the lines to add.
- **`locked`, `frozen` and `sealed` are refused.** A module that exports one
  fails to load, with a message naming `espalier migrate`.
- **A pattern cannot be frozen.** `files: true` is for one file, directory or declared
  group you can name. For files that a pattern matches, such as migrations, what matters is
  usually whether they have been released: a new one may be added and edited, and a
  released one may not change. Say that with
  [`beforeRelease`](#checks-against-the-last-release) in the pattern's rule, and name your
  releases with `lint.released`.
- **`lint.bases` is removed.** The key is refused. What needs approval is compared
  with the one revision `--base` names, and what has to be compared with the last release
  says so in a rule. `lint.released` names the release, and may name a module too.
  `invalid_bases` is gone with it.
- **A name beside a pattern follows that pattern.** `billing/` beside
  `[feature]/` is an instance of it without `instanceOf`. A rule that is meant to
  be separate says `export const instanceOf = null`.
- **A base's rule is never replaced.** An exception to one, and a pattern that
  overlaps one, are refused.
- **Leaving a base needs approval.** `lint --base` reports a change to `extends` or
  `root` in a project on a base, even where nothing else needs approval.
- **Codes.** `approval_removed`, `released_unavailable`, `not_migrated`,
  `base_not_migrated`, `older_espalier`, `espalier_unreadable` and `rules_map_markers` are
  new, and these have new names:

  | 0.17.0 | 0.18.0 |
  |---|---|
  | `locked_module_changed`, `lock_changed` | `rule_changed` |
  | `locked_directory_changed` | `rule_added` |
  | `locked_config_changed` | `config_changed` |
  | `frozen_file_changed` | `file_changed` |
  | `sealed_collection_changed` | `file_changed` with `added: true` |
  | `conflicting_frozen` | `conflicting_approval` |
  | `locked_base_directory` | `outside_base` |
- **`espalier guard` has three flags**: `--close`, `--close-rules` and `--open`.
  `--edit`, `--add`, `--freeze` and `--seal` are gone. `--close` and `--open` take no
  pattern; name the directory that holds it.
- **JSON output and computed guidance** carry `needsApproval`, with `rules` and
  `files`. `explain` and the findings of `lint --base` name the module that decided as
  `decidedBy`, in place of `lockedBy`, `frozenBy` and `sealedBy`. `locked` is gone from
  the context of `guidance` and `description` functions. A function that reads it fails,
  in `lint` and in `build`, with a message naming `needsApproval.rules`.

## What needs approval

```js
export const needsApproval = { rules: true };                // the rules here
export const needsApproval = { files: true };                // the files, and joining them
export const needsApproval = { rules: false, files: true };  // the files, whatever is above says of the rules
```

Two questions, each with its own answer: may a rule change, and may a file. Each key is
taken from the module itself, or from the nearest one above that states it, and is
`false` where none does. A pattern's does not pass to its members. Every combination is
valid, so a file can be held while its guidance and checks go on improving.

- **`rules`** covers what a rule module exports and imports. A new pattern, a new
  constraint, a name no pattern admits and an exception need approval there too, because
  each lets something escape its rules. Adding a member, with its first note, does not.
- **`files`** covers one file, or everything in one directory or declared group, a new
  file included.

**Taking a `true` away always needs approval**, for each key and whatever the other says.
`lint --base` compares what needed approval with what needs it now, so it also sees a
module that was deleted or moved, a nearer one that says `false`, an exception or a
narrower pattern that takes files from a group, a changed grouping, an ignore file that
hides a file, a nested espalier that takes files over or goes away, and a change of
`root`. It reports them as `approval_removed`, or with the finding the module has already.

## Checks against the last release

```js
// espalier/migrations/[number=00000]_[name].sql.mjs
export function beforeRelease({ change, emit }) {
  if (change === "added") return;
  emit({ code: "migration_changed", message: "This migration is released. Add a new one instead." });
}
```

```yaml
# espalier.config.yaml
lint:
  released: v* # the nearest tag of this form, or a branch, or a module that says
```

A rule may export `beforeRelease` beside `lint`, and so may a constraint, a grouping
and a declared group. `lint --base` asks it about each file that was added, modified or
deleted since the last release, with `released.read()` for the file as it was, so a rule
for an `openapi.json` can let version 1 grow and report what it loses. Before the first
release nothing is compared, and one line says so.

What it finds can be approved, and an approval lasts: what the `--base` revision has
already is not reported again. It covers the change as it was approved, so a second edit
of the same migration asks again. A rule for a file that goes on changing names each
break with `key`, as in `emit({ code, key: "GET /users: name", message })`, and an
approval then covers that break, whatever else changes in the file. A run against the last release lists every
break the next one contains. It is part of the rule, so a base's reaches its projects,
and each names its own release. `espalier help releases` has the details.

## Projects and layers

An espalier beneath a project, reached through `extends`, is a layer, and a layer may
add to the shape where the layers beneath it are silent. A project that needs a path
its base does not have writes one, in a package of its own or beside the project in
the same repository. The project's `lint` checks such a layer with it. `espalier help
config` has a complete example under "A layer beside a project".

## Which rules may change

`espalier build` writes a map of the rules that need approval into
`espalier/AGENTS.MD`, above the guide on writing rules, and `build --check` fails
when it is out of date. In a copy of the guide you keep as your own, it writes
only the map. Declaring a member leaves the map as it is.

**Under a base the map is a tree of the places that are open.** The base's rules have no
file in the project, so the tree shows the patterns a project may add members to, from
every layer, with the marks for approval in it. It says what else a project may add, what
belongs in a layer, and that `espalier explain .` prints the full layout.

**`description` in `espalier.config.yaml` says what an espalier represents**, in general
terms and in as many lines as it needs. It is optional. The guide shows it above the map,
and in a project on a base it shows that of every layer, the base first. If you publish a
base, write one: it is what tells people working on the rules of a project what they build on.

**The guide itself is short now**, about 110 lines in place of 670, since agents load it whenever
they touch a rule. It holds what is needed before a change and names the page of the
manual for the rest. The advice on writing rules well is in `espalier help authoring`.
`build` and `migrate` replace a copy that still has its first line. A copy you keep as
your own stays as it is.

**"Working with Espalier" is short too**: about 25 lines in the root document in place of 90. It
holds the working loop and what to do when no place fits, and names the guide for changes to
rules.

The maps in the generated documents mark files, and no longer rules: 🔒 where files need
approval, and 🔓 where some beneath them do not. The rules map uses the same marks for
rules, and each map says below it which of the two it is about. A document with four or
more declared members that say nothing but that they need approval counts them in place
of a row and a section for each.

## Smaller changes

- `lint --base` in a project covers the project's own files and never reports an edit
  to a base, however `extends` reaches it.
- Where a project asks approval for its rules, the first module on a rule its base wrote
  needs approval, since it changes that rule there. A member's first note does not.
- One change can upgrade a base and mend the project's rules: the revision before
  it is still read.
- JSON output and `check()` mark every finding that a person may approve with
  `approvable: true`: those of `needsApproval` and those of a `beforeRelease`. A commit gate
  reads that field and needs no list of codes.
- `createReleaseCheck`, `createAggregateReleaseCheck` and `createGroupReleaseCheck` type
  a `beforeRelease`, and `runRule`, `runAggregate` and `runGroup` test one with two sides
  of plain data.
- A layer is checked by its rules alone: `espalier lint espalier
  espalier.config.yaml`, with `--base main` for what changed.
- `lint --base` in a commit hook works in a linked worktree. For a project in a folder of
  the repository it found nothing to compare with there, and reported nothing.
- A project that sets only `lint.released` keeps the `lint.jobs` of its base. Any `lint` of
  its own replaced the base's whole.
- `espalier help` prints a long page whole into a pipe. The pages on matching and on
  `build` were cut off at 64 KB.
- Where each member or group must be declared, "Adding new instances" and "Adding new groups"
  name the module to write and what goes in it. What `lint` and `create` say of an undeclared
  group, or of an instance in a recursive directory, gives the `instanceOf` it needs: without it the
  module declares nothing.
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
workspace that names espalier, and every version pinned elsewhere: a commit hook, a CI
step, an `npx espalier@...`. Releases before this one skip `needsApproval` as an export
they do not know, so one left behind reports no issues when a rule or a file that needs
approval changes. `migrate` refuses to write while a project, or one nested in it, still
installs or asks for an older version, but it cannot see a hook or a CI step. Install
the packages your rules import too, since `migrate` compiles the espalier.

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

Run it before `build`. It rewrites the exports in place, keeping comments:

| 0.17.0 | 0.18.0 |
|---|---|
| `locked = true`, `locked = false` | `needsApproval = { rules: true }`, `{ rules: false }` |
| `frozen = true`, `frozen = false` on a file, a directory or a group | `needsApproval = { files: true }`, `{ files: false }` |
| both in one module | one object with both keys |
| `frozen` or `sealed` on a pattern | a `beforeRelease` |

So the rule of a frozen file is as free to change as it was. `migrate` also writes
`instanceOf = null` where a name was a rule of its own, and lists each. Its warnings
end with what it leaves to you:

- **`lint.released`**, where a rule or a base has a `beforeRelease`. It suggests the
  form of the tags it finds and does not write it. Plain `lint` and `build` work without
  it, and `lint --base` does not. Where every merge to the main branch goes live, write
  `origin/main`. CI needs the full history and the tags: `fetch-depth: 0` for
  `actions/checkout`.
- **`lint.bases`**, which lint refuses until you write `lint.released` in its place or
  delete it.
- **A pattern directory that was frozen or sealed.** Its files are held by a constraint
  that `migrate` writes, `[...path]/released.mjs`. Where it cannot, in a project on a
  base or on a recursive directory, it names the module and leaves it to you.
- **`sealed` without `frozen`** has no translation, and `lint` refuses the module until
  you decide. On one directory or group it let no file join and let the files change.
  Files that do not change either take `files: true`. A fixed set of files that do change
  is written as one rule for each name, with no pattern.
- **Stricter.** A frozen directory that was not sealed admits no new files without
  approval now. If they should still come, leave `files` out there and give the pattern
  a `beforeRelease`, or say `files: true` on each finished file. `frozen = false` on one
  member of a frozen pattern is removed: the pattern's `beforeRelease` checks them all,
  and a change to one can be approved. So is `frozen = false` on a pattern in a frozen
  directory, since a pattern says nothing of files now.
- **Looser.** Files that a pattern froze or sealed were compared with the revision
  `--base` names, and are compared with the last release now, so one may change until it
  is released.
- **Names of unknown age.** Where nothing shows that an espalier is older than
  this release, it lists each name that follows a pattern without saying so
  and changes none.

**4. In a project on a base**, it also names what the base used to do there:

- **Rules of your own outside the base.** Move them to a layer; the warning gives the
  steps.
- **The base's lock. Without this step the project's rules are free to change.** It
  asked approval for changes to your notes on its rules. To keep that, add
  `needsApproval = { rules: true }` to your own `espalier/ESPALIER.mjs`. The warning
  also names the folders the base left open, and the rules it locked inside them, each
  with the module to write. It is the last warning `migrate` prints.
- **Files the base froze.** Add `needsApproval = { files: true }` to a module of your
  own for each that should stay as it is. If you publish the base, a check that says
  what must hold in the file serves every project better.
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
  `migrate` names them; `needsApproval.rules` is what `locked` was. In a base they
  now see the setting of the project that is built, so text about approval
  appears only where the project itself asks for it.
- Tests and other code that import rule modules and read `locked`, `frozen` or
  `sealed`.
- Tests that run `lint --base` in a temporary repository of their own. Where a rule has a
  `beforeRelease`, that repository needs a release to compare with, such as a tag, or
  the check does not run.
- A hook, script or CI step that decides by reading those exports, passes `--freeze`,
  `--seal`, `--edit` or `--add` to `guard`, or lists the codes a person must approve.
  One that looks for `locked = true` or for a code that no longer exists finds nothing
  and lets everything through. An edit to a released migration has the code its rule
  gives, so no list of codes can hold it. Let it read `approvable` instead.
- A commit hook that runs its gate from the last commit, so that a change cannot weaken
  it. That gate knows the old codes alone, and refuses the upgrade even once a person has
  approved it. Teach it first, in a commit of its own before you install this release:
  let it accept a finding with `approvable: true` beside the codes it knows.
- A gate that ships with a base and asks whether the base is locked. The project's own
  `espalier/ESPALIER.mjs` is what counts.
- A gate that asks approval for all of `espalier/` by path. `build` now writes
  `espalier/AGENTS.MD` there, so let that file through, or let the gate ask
  `build --check` instead.

**The upgrade needs approval once.** Where rules were locked it changes them, so
`lint --base` against a revision before it reports each as `rule_changed`. A later
change is checked as usual.

## Known limits

- A release that has no tag, and that no module names, is not seen, so what it holds
  stays free to change. `lint --base` prints one line while it finds none.
- A project has one release. Moving it to another folder of its repository makes every
  file in it look added until the next.
- What a project lists in `.espalierignore` is outside its base's shape.

Full changes: https://github.com/racinette/espalier/compare/v0.17.0...v0.18.0
