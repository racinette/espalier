# `espalier migrate`

Rewrites an older repository's configuration and espalier into the shape the
running CLI reads.

```bash
espalier migrate
```

Other commands reject settings that have been removed. `migrate` is the
exception: it removes obsolete settings, converts what replaced them, and
inserts missing required keys, and lists in warnings what a person has to
decide, each with its module and what to do. It reads the files themselves, so it works the
same whether the previous upgrade was migrated or edited by hand, and running
it on a current repository changes nothing.

Migration preserves an explicit `lint.jobs` setting and validates it before
writing that project's migration files. It removes `build.guidanceMode`: a
`fixed` mode becomes `export const protection = "locked";` on the espalier root's
`ESPALIER.mjs`, created when there is none, and `evolving`, the unlocked
default, needs nothing. See [LOCKS.MD](../../LOCKS.MD). Computed guidance that
read `config.build.guidanceMode` now reads nothing, without an error, so
migration names each rule module whose code reads it in a warning. It parses
the module without running it: a read inside a template literal counts, and
prose or a comment that names the setting does not.

## Usage

```text
espalier migrate [--dry-run]

  --dry-run        print what would be written, write nothing
  --config <path>  use this config file instead of discovering one
  --format <fmt>   human or jsonl (default: human)
  --out <dest>     stdout, stderr, or a file path (default: stdout)
```

A successful `--dry-run` simulates the normal file records and summary, including
`written` and `skipped`, and adds one notice:
“Dry run: no migration files will be changed.”
Human output places the notice after the summary; JSONL emits it as a `warning`
record. The notice appears once per invocation, including when child espaliers
are visited or no changes are needed. It follows `--out` like the other output.

## What it rewrites

Removing a version record edits the file as text. Removing `build.inline` or extending
an existing `skip` list uses a YAML document editor so block and flow forms are
both supported; comments and key order are retained, though YAML formatting
may be normalized.

**`pin` and `version`.** Removed, with the blank line after each. Neither
means anything now, and other commands reject them as unknown keys. A `pin`
below 0.7.0, or a `version` key, is read once first: such a config predates
dot-prefixed paths becoming eligible, so `migrate` also excludes `.git` and
reviews the rule tree's hidden entries.

**`A` and `X` masks.** In a config that still records a `pin` or `version`,
a mask's `A` becomes `l` and its `X` becomes `w`: since 0.11.0 `A` and `X`
are capitals only, and `l` and `w` match what they did. Every module whose
path holds one is renamed, a directory that empties is removed, and an
`instanceOf` written as a literal path is rewritten to the new name. A list
such as `[kind={A,X}]` and a name declared `literalName` keep their letters. The version
record is removed in the same run, so a later `migrate` leaves an `A` written
since alone. A run that renames any mask says so in a warning, since a mask
that meant capitals should be tightened back to `A` or `X` by hand.

**`literalName` to quotes.** A module that declares `literalName = true` moves
to its quoted name and loses the export: `pages/[id].tsx.mjs` becomes
`pages/'[id]'.tsx.mjs`, and a directory whose `ESPALIER.mjs` declares it, such
as `app/[slug]/`, becomes `app/'[slug]'/` with everything in it. The name is
quoted from its start to the end of the dotted part holding its last bracket or
brace. A directory module left holding nothing is deleted when the directory
has other modules to keep it, and a directory a move empties is removed. An
`instanceOf` written as a plain string that names a renamed module or directory
is rewritten to the new name. A `literalName = false` export is dropped, since
it says nothing. See [Literal names](../../MATCHING.MD#literal-names).

**Apostrophes in rule-tree names.** A quote in a rule-tree name now opens
quoted text. A name whose apostrophes cannot be quotes, because one has no
partner, stands empty, or sits inside a placeholder, is renamed with each
apostrophe quoted as text: `notes/it's.md.mjs` becomes
`notes/'it''s'.md.mjs`, and a placeholder beside it keeps its meaning. A name
whose apostrophes do read as quotes, such as `rock'n'roll.md.mjs`, is left as
it is, since it may already be written in quotes, and a warning names it when
its quotes hold nothing that needed quoting. A constraint's leaf takes no
quotes and is not renamed; lint reports one that holds an apostrophe.

**`rule` to `guidance`.** A rule module's `rule` export, string or function,
is renamed `guidance`, and so is `rule` inside each entry of `groups`. Only a
direct declaration is rewritten; a destructured or re-exported `rule` is
reported, since its source has no single line to change. Prose that happens
to contain the words is untouched.

**Directory guidance.** Converts each `ESPALIER.MD` to `ESPALIER.mjs`, then
removes the Markdown source. The prose becomes a string export; `description`
and non-default `fold` become exports. Guidance uses an editable template literal
with real line breaks; backticks, interpolation markers, backslashes, and carriage
returns are escaped to preserve the original text. Converted metadata is not
duplicated in comments. Authored comments and unrecognized frontmatter fields
are retained as comments. Default `fold = false` and an empty guidance body
are omitted. This formatting applies to converted Markdown; migration does
not reformat existing `ESPALIER.mjs` prose. The `build.inline` migration below
can still update an existing module's folding export.
Malformed frontmatter and conflicting destination modules fail before any
planned source or configuration writes within that project. Converting it
imports no authored code.

**Dynamic collection cardinality.** Rewrites direct literal dynamic-leaf
`optional = false` to `minMatches = 1`, and true to zero. Computed or re-exported
values require a manual conversion; migration reports the source and stops
before writing. Named leaves retain their optional semantics. For example:

```js
// Dynamic leaf before migration:
export const optional = false;

// Dynamic leaf after migration:
export const minMatches = 1;
```

For factories or re-exports, remove `optional` from each dynamic leaf's public
exports and export `minMatches` instead. Use zero for a collection allowed to
be empty. Static leaves may continue exporting `optional`; a shared factory
must expose the appropriate fields for each node kind. Migration does not
execute the factory to guess its intent.

**`build.inline`.** Removed. A true value sets the root directory module's
`fold = true`, creating the module when absent. A false value leaves authored
folding unchanged. Unsupported computed folding declarations require a manual
update. `--dry-run` reports writes and removals without changing the files.
Run `build` afterwards to update generated output.

### `protection`

`locked`, `frozen` and `sealed` became
[`protection`](../../LOCKS.MD), and a name beside a pattern that
admits it now follows that pattern unless it says it is an exception.

| Module says | Becomes |
|---|---|
| `locked = true` | `protection = "locked"`, or `"frozen"` where a freeze covers it |
| `locked = false` | `protection = "open"` |
| `frozen = true`, with or without `sealed` or `locked` | `protection = "frozen"` |
| `frozen = false` | `"locked"` where a lock covers the module, otherwise `"open"` |
| nothing, at a static name beside a pattern that admits it | the same, with `instanceOf = null`; a directory held only by its rules gets an `ESPALIER.mjs` that says so |

Which names those are, and what a lock or a freeze covers, are questions about
the whole espalier, so this part compiles it as it was written, which imports
its modules. A project with none of these exports, no pattern beside a name
and no base imports nothing. It compiles a temporary copy, so a dry run asks
the same, and compiles the result as well: a warning says when that fails.
Where the espalier cannot be read as it was written, such as one that imports a
package that is not installed, `migrate` stops with `espalier_unreadable` and
writes nothing.

An export is rewritten where it stands, so its comments stay. A name the
module uses elsewhere is kept as a constant, and a computed value is written as
the value it has now, with a warning. Export lists and re-exports lose the
name, and gain a declaration beside them.

A warning names a module, and says what to do, when:

- a frozen directory or declared group was not sealed. Files could join it, and
  `"frozen"` admits none;
- `locked = false` stood under a freeze, which now fixes the rule too. The
  export is removed;
- `frozen = false` or `locked = false` stood under a base's own setting, which
  nothing in a project loosens now. The export is removed;
- a file pattern was both frozen and sealed. A frozen pattern admits new files;
- `sealed` stands without `frozen`, or on a grouping. It has no translation and
  is left, and lint refuses it until a person decides;
- a name had a rule of its own in place of a base's rule, which it now follows;
- the export is destructured, or comes through `export *`.

A project whose base still has the old exports is refused as
`base_not_migrated`, with nothing written: what the project may say depends on
the base. Install the base's version for this release, or migrate it where it
is developed, the lowest first, naming its configuration with `--config`. The
ignore files it names need not be there. An espalier with a guard in place is
refused as `already_guarded`, since `unguard` would bring the old exports back;
run `espalier unguard --no-build` first.

A second run changes nothing.

#### Which espaliers are old

No file records when a rule was written, so `migrate` looks for something that
shows it before it writes `instanceOf = null`:

| It finds | A name beside a pattern that says nothing |
|---|---|
| the old exports and no `protection`; or neither, and a shipped guide without a [rules map](../../LOCKS.MD#the-rules-map), or a configuration key that this command removes | was a rule of its own, and now says so; a warning lists those that nothing but the guide or the configuration dates |
| old exports, or such a guide, beside `protection` | is listed in a warning, one line each, with what to write if it is an exception and if it is a member |
| none of these | is listed in the same way |
| `protection` or `instanceOf = null`, and nothing old | follows its pattern, and one line counts and names them |

So a name is never read differently without a word. A module that says
`instanceOf`, whichever it is, is not listed again.
[`build`](../build/README.MD#before-a-migration) refuses to replace an old guide
while such names wait, so a build run before `migrate` hides nothing.

### Configuration keys

**`ignoreFiles`.** Inserted as `[]` when the key is absent. That is what omit used to mean: do not read a sitting `.gitignore`. The list is not filled with `.gitignore` — a repository that was not reading one must not start reading one because it upgraded. A key that is already present, empty list included, is left alone. A project that `extends` a base takes both this key and `skip` from it, and neither is inserted there.

**`skip`.** When absent, inserted with the defaults from `init`: `AGENTS.MD`,
`AGENTS.md`, `CLAUDE.md`, `.git`, and `.gitkeep`. Upgrading from before 0.7.0
also appends `.git` and `.gitkeep` to existing lists, including `[]`, unless
already excluded. This preserves their formerly implicit exclusion. Current
configs retain their explicit choices.

**Dot-prefixed paths (0.7.0).** For upgrades from older versions, `.git` is added
to `.espalierignore` unless already excluded, preserving metadata exclusion for
both files and directories. Other previously hidden rule-tree entries are
reported for review without importing modules or adding blanket dot exclusions.
Keep them as rules or exclude tooling directories explicitly with `skip`.
`--dry-run` reports the same changes and review warnings without writing files.
Nested discovery uses the planned exclusions even during a dry run.

**All or nothing.** Every project, child espaliers included, is planned before
anything is written. When one cannot be migrated, each problem is reported, no
file of any project changes, and the command exits `2`. A write that fails puts
back what the run wrote.

**Root `espalier/AGENTS.MD`.** When `skip` would skip `AGENTS.MD` — the shipped list, or a list that already names it — and the espalier root exists, `migrate` writes the compact authoring contract there if the file is absent or still starts with the shipped sentinel. It keeps the [rules map](../../LOCKS.MD#the-rules-map) that is in it, or writes a line saying that `espalier build` writes one. A customized copy (sentinel removed) is left alone. Nested `AGENTS.MD` files are the project's; migrate never creates or overwrites those. `skip: []` is an explicit decline, and no authoring file is written. See [AUTHORING.MD](../../AUTHORING.MD).

Nothing else is inserted. Optional keys with defaults — `root`, `build.filename` — stay omitted if they were omitted. Dumping those defaults into every file would fight the rule that they are optional.

A config that is already current is reported `skipped` and not written. The authoring file is considered separately: a current config whose root `AGENTS.MD` is still missing can still be written.

## What it will not do

**It will not compile the espalier.** An older config may already hold an `AGENTS.MD` the current compiler would reject until `skip` is present. The rewrite is the whole of the command; `lint` and `build` run afterwards.

**Rule changes are limited to those above:** the `rule` to `guidance` rename, the literal cardinality conversion, `locked = true` for a fixed guidance mode, the `A` and `X` mask renames, the `literalName` and apostrophe renames, and the `instanceOf` paths that name a renamed module. A new CLI version may change how rule
filenames or selectors are interpreted, and the config alone cannot reveal the
author's intended match set. Review the rules against [MATCHING.MD](../../MATCHING.MD)
and [TYPES.MD](../../TYPES.MD) before relying on the new version. `--dry-run`
reports configuration, exclusion-list, rule-module, directory-module, and
authoring-file writes and legacy-source removals; it does not validate rule
behavior.

Unknown keys other than `pin`, `version` and the removed `build` settings still fail. Migration only
removes recognized obsolete settings; it does not guess at typos.

## Nested espaliers

A migrate at the root visits each child the way `lint` and `build` do: its own config, its own `.espalierignore`, and its own children beneath it. A child whose config is already current is skipped. A child that cannot be rewritten is reported and the walk continues, so one broken package does not hide another.

`--config` names the espalier to start from. Discovery below that file is unchanged.

`--dry-run` reports every path that would be written and writes none of them.

## After `migrate`

1. Run [`espalier lint`](../lint/README.MD) and [`espalier build`](../build/README.MD), as any version change requires.
2. Review the generated documents before committing the upgrade.

Every operational failure code is listed in [ERRORS.MD](../../ERRORS.MD).
